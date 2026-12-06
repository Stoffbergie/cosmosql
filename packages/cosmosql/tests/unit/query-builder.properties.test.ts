import fc from "fast-check";
import { afterEach, describe, expect, test } from "vitest";
import { container, createClient, field } from "../../src/index";
import { installFakeCosmos, type RecordedRequest, testKey } from "./support/fake-cosmos";

const realFetch = globalThis.fetch;

const items = container("items", {
	id: field.string(),
	tenant: field.string(),
	name: field.string(),
	score: field.number(),
	active: field.boolean(),
	tags: field.array(field.string()),
	address: field.object({ city: field.string(), floor: field.number() }),
}).partitionKey("tenant");

async function connect() {
	return createClient({
		endpoint: "https://account.documents.azure.com",
		key: testKey,
		database: "shop",
		mode: "skip",
	}).withContainers({ items });
}

const stringFilter = fc.oneof(
	fc.string(),
	fc.record(
		{
			equals: fc.string(),
			contains: fc.string(),
			startsWith: fc.string(),
			endsWith: fc.string(),
		},
		{ requiredKeys: [] },
	),
);

const numberFilter = fc.oneof(
	fc.integer(),
	fc.record(
		{
			equals: fc.integer(),
			gt: fc.integer(),
			gte: fc.integer(),
			lt: fc.integer(),
			lte: fc.integer(),
		},
		{ requiredKeys: [] },
	),
);

const arrayFilter = fc.record(
	{
		contains: fc.option(fc.string(), { nil: undefined }),
		containsAny: fc.option(fc.array(fc.string(), { maxLength: 3 }), { nil: undefined }),
		containsAll: fc.option(fc.array(fc.string(), { maxLength: 3 }), { nil: undefined }),
	},
	{ requiredKeys: [] },
);

const booleanFilter = fc.oneof(fc.boolean(), fc.record({ equals: fc.boolean() }));

const where = fc.record(
	{
		name: stringFilter,
		score: numberFilter,
		active: booleanFilter,
		tags: arrayFilter,
		address: fc.record({ city: stringFilter, floor: numberFilter }, { requiredKeys: [] }),
	},
	{ requiredKeys: [] },
);

const filterOperators = [
	"equals",
	"gt",
	"gte",
	"lt",
	"lte",
	"contains",
	"startsWith",
	"endsWith",
	"containsAny",
	"containsAll",
];

function isOperatorObject(value: object): boolean {
	return Object.keys(value).every((key) => filterOperators.includes(key));
}

function leafValues(filter: Record<string, unknown>): unknown[] {
	const values: unknown[] = [];
	for (const value of Object.values(filter)) {
		if (typeof value !== "object" || value === null) {
			values.push(value);
		} else if (!isOperatorObject(value)) {
			values.push(...leafValues(value as Record<string, unknown>));
		} else {
			for (const [operator, operand] of Object.entries(value)) {
				if (operand === undefined) {
					continue;
				}
				if (operator === "containsAny" || operator === "containsAll") {
					values.push(...(operand as unknown[]));
				} else {
					values.push(operand);
				}
			}
		}
	}
	return values;
}

function constrainedPaths(filter: Record<string, unknown>, parent: string): string[] {
	const paths: string[] = [];
	for (const [key, value] of Object.entries(filter)) {
		const path = `${parent}[${JSON.stringify(key)}]`;
		if (typeof value !== "object" || value === null) {
			paths.push(path);
		} else if (!isOperatorObject(value)) {
			paths.push(...constrainedPaths(value as Record<string, unknown>, path));
		} else {
			if (leafValues({ [key]: value }).length > 0) {
				paths.push(path);
			}
			if ((value as { containsAny?: unknown[] }).containsAny?.length === 0) {
				paths.push("false");
			}
		}
	}
	return paths;
}

function referencedParameters(query: string): string[] {
	return query.match(/@[A-Za-z0-9_]+/g) ?? [];
}

function expectBoundParameters(request: RecordedRequest, filter: Record<string, unknown>) {
	const { query, parameters } = request.body as {
		query: string;
		parameters: Array<{ name: string; value: unknown }>;
	};
	const names = parameters.map((parameter) => parameter.name);

	expect(new Set(names).size).toBe(names.length);
	expect([...new Set(referencedParameters(query))].sort()).toEqual([...names].sort());
	expect(parameters.map((parameter) => parameter.value)).toEqual(leafValues(filter));
}

describe("query builder invariants", () => {
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	test("every filter value is bound as a parameter that the query references", async () => {
		await fc.assert(
			fc.asyncProperty(where, async (filter) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [0] } }));
				const db = await connect();

				await db.items.findMany({ partitionKey: "t", where: filter });
				await db.items.count({ partitionKey: "t", where: filter });

				expect(requests).toHaveLength(2);
				for (const request of requests) {
					expectBoundParameters(request, filter);
				}
			}),
		);
	});

	test("every field with something to match is constrained in the query", async () => {
		await fc.assert(
			fc.asyncProperty(where, async (filter) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [0] } }));
				const db = await connect();

				await db.items.findMany({ partitionKey: "t", where: filter });
				await db.items.count({ partitionKey: "t", where: filter });

				expect(requests).toHaveLength(2);
				for (const request of requests) {
					for (const path of constrainedPaths(filter, "c")) {
						expect(request.body.query).toContain(path);
					}
				}
			}),
		);
	});

	test("any field name is quoted so it reads back as itself and nothing else", async () => {
		await fc.assert(
			fc.asyncProperty(fc.string({ unit: "grapheme" }), fc.string(), async (fieldName, value) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [0] } }));
				const db = await connect();
				const untypedItems = db.items as any;

				await untypedItems.findMany({
					partitionKey: "t",
					select: { [fieldName]: true },
					where: { [fieldName]: value },
					orderBy: { [fieldName]: "asc" },
				});
				await untypedItems.count({ partitionKey: "t", where: { [fieldName]: value } });

				for (const request of requests) {
					const { query } = request.body as { query: string };
					const references = query.match(/c\[("(?:[^"\\]|\\.)*")\]/g) ?? [];
					const queryWithoutReferences = references.reduce(
						(remaining, reference) => remaining.replace(reference, "c.field"),
						query,
					);

					expect(references.length).toBeGreaterThan(0);
					for (const reference of references) {
						expect(JSON.parse(reference.slice(2, -1))).toBe(fieldName);
					}
					expect(queryWithoutReferences).not.toMatch(/["\\]/);
				}
			}),
		);
	});

	test("a projection selects exactly the fields marked true", async () => {
		const projection = fc
			.record(
				{
					name: fc.boolean(),
					score: fc.boolean(),
					active: fc.boolean(),
				},
				{ requiredKeys: [] },
			)
			.filter((select) => Object.values(select).includes(true));

		await fc.assert(
			fc.asyncProperty(projection, async (select) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [] } }));
				const db = await connect();

				await db.items.findMany({ partitionKey: "t", select });

				const selected = Object.keys(select).filter(
					(field) => select[field as keyof typeof select],
				);
				const projected = requests[0].body.query.match(/^SELECT (.*) FROM c$/)[1];
				expect(projected).toBe(selected.map((field) => `c["${field}"]`).join(", "));
			}),
		);
	});

	test("aggregates on any field name use plain aliases and come back under that name", async () => {
		const fieldNameOtherThanPrototype = fc
			.string({ unit: "grapheme" })
			.filter((name) => name !== "__proto__");

		await fc.assert(
			fc.asyncProperty(fieldNameOtherThanPrototype, async (fieldName) => {
				installFakeCosmos((request) => {
					const queryWithoutStrings = request.body.query.replace(/"(?:[^"\\]|\\.)*"/g, '""');
					const aliases = [...queryWithoutStrings.matchAll(/ as (\S+?)(?:,| FROM)/g)].map(
						(match) => match[1],
					);
					const row = Object.fromEntries(aliases.map((alias, index) => [alias, index]));
					for (const alias of aliases) {
						expect(alias).toMatch(/^a\d+$/);
					}
					return { body: { Documents: [row] } };
				});
				const db = await connect();
				const untypedItems = db.items as any;

				const totals = await untypedItems.aggregate({
					partitionKey: "t",
					_sum: { [fieldName]: true },
					_max: { [fieldName]: true },
				});
				const groups = await untypedItems.groupBy({
					partitionKey: "t",
					by: fieldName,
					_count: true,
				});

				expect(totals._sum[fieldName]).toBe(0);
				expect(totals._max[fieldName]).toBe(1);
				expect(groups[0][fieldName]).toBe(0);
				expect(groups[0]._count).toBe(1);
			}),
		);
	});

	test("each group decodes its aggregations the same way a whole-partition aggregate does", async () => {
		const fieldSelection = fc.constantFrom(
			{ score: true as const },
			{ name: true as const, score: true as const },
		);
		const aggregations = fc.record(
			{
				_count: fc.oneof(fc.constant(true as const), fc.record({ select: fieldSelection })),
				_sum: fc.constant({ score: true as const }),
				_avg: fc.constant({ score: true as const }),
				_min: fieldSelection,
				_max: fieldSelection,
			},
			{ requiredKeys: ["_count"] },
		);

		await fc.assert(
			fc.asyncProperty(aggregations, async (options) => {
				installFakeCosmos((request) => {
					const aliases = [...request.body.query.matchAll(/ as (a\d+)/g)].map((match) => match[1]);
					const row = Object.fromEntries(aliases.map((alias, index) => [alias, index + 1]));
					return { body: { Documents: [row] } };
				});
				const db = await connect();
				const untypedItems = db.items as any;

				const totals = await untypedItems.aggregate({ partitionKey: "t", ...options });
				const groups = await untypedItems.groupBy({ partitionKey: "t", by: "active", ...options });

				const { active, ...groupAggregations } = groups[0];
				const shiftedTotals = JSON.parse(
					JSON.stringify(totals, (_key, value) => (typeof value === "number" ? value + 1 : value)),
				);
				expect(active).toBe(1);
				expect(groupAggregations).toEqual(shiftedTotals);
			}),
		);
	});

	test("take and skip return the same page as slicing the full result", async () => {
		const pageBound = fc.option(fc.nat({ max: 12 }), { nil: undefined });

		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.record({ id: fc.uuid() }), { maxLength: 10 }),
				pageBound,
				pageBound,
				async (documents, take, skip) => {
					installFakeCosmos((request) => {
						const paging =
							/^SELECT (?:TOP (\d+) \* FROM c|\* FROM c(?: OFFSET (\d+) LIMIT (\d+))?)$/.exec(
								request.body.query,
							);
						if (paging === null) {
							return { status: 400, body: { code: "BadRequest", message: "Syntax error" } };
						}
						const [, top, offset, limit] = paging;
						let page = documents;
						if (top !== undefined) {
							page = page.slice(0, Number(top));
						}
						if (offset !== undefined) {
							page = page.slice(Number(offset), Number(offset) + Number(limit));
						}
						return { body: { Documents: page } };
					});
					const db = await connect();

					const result = await db.items.findMany({ partitionKey: "t", take, skip });

					const start = skip ?? 0;
					let end: number | undefined;
					if (take !== undefined) {
						end = start + take;
					}
					expect(result).toEqual(documents.slice(start, end));
				},
			),
		);
	});
});
