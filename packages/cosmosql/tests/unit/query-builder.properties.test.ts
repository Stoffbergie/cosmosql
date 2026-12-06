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

const booleanFilter = fc.oneof(fc.boolean(), fc.record({ equals: fc.boolean() }));

const where = fc.record(
	{ name: stringFilter, score: numberFilter, active: booleanFilter },
	{ requiredKeys: [] },
);

function leafValues(filter: Record<string, unknown>): unknown[] {
	const values: unknown[] = [];
	for (const value of Object.values(filter)) {
		if (typeof value === "object" && value !== null) {
			values.push(...Object.values(value));
		} else {
			values.push(value);
		}
	}
	return values;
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
	expect(referencedParameters(query).sort()).toEqual([...names].sort());
	expect(parameters.map((parameter) => parameter.value)).toEqual(leafValues(filter));
}

describe("query builder invariants", () => {
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	test("every filter value is bound as a parameter that the query references exactly once", async () => {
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

	test("a filter adds one condition per value and nothing else to the query", async () => {
		await fc.assert(
			fc.asyncProperty(where, async (filter) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [] } }));
				const db = await connect();

				await db.items.findMany({ partitionKey: "t", where: filter });

				const conditionCount = leafValues(filter).length;
				const { query } = requests[0].body;
				if (conditionCount === 0) {
					expect(query).toBe("SELECT * FROM c");
				} else {
					expect(query.startsWith("SELECT * FROM c WHERE ")).toBe(true);
					expect(query.split(" AND ")).toHaveLength(conditionCount);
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
