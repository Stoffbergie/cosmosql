import { createHmac } from "node:crypto";
import fc from "fast-check";
import { afterEach, describe, expect, test } from "vitest";
import { CosmosAuth } from "../../src/client/auth";
import { CosmosError, container, createClient, field } from "../../src/index";
import { installFakeCosmos, testKey } from "./support/fake-cosmos";

const realFetch = globalThis.fetch;

const orders = container("orders", {
	id: field.string(),
	tenant: field.string(),
	status: field.string(),
	total: field.number(),
}).partitionKey("tenant");

function connect(endpoint = "https://account.documents.azure.com") {
	return createClient({ endpoint, key: testKey, database: "shop", mode: "skip" }).withContainers({
		orders,
	});
}

const partitionKeyValue = fc.oneof(
	fc.string(),
	fc.constant(""),
	fc.integer(),
	fc.constant(0),
	fc.boolean(),
);

const documentId = fc.string({ minLength: 1 }).filter((id) => !/[/\\?#%]/.test(id));

describe("properties of previously fixed bugs", () => {
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	test("an endpoint with a trailing slash or default port never produces a double slash", async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.domain(),
				fc.boolean(),
				fc.boolean(),
				async (host, withDefaultPort, withTrailingSlash) => {
					const requests = installFakeCosmos(() => ({ body: { Documents: [] } }));
					let endpoint = `https://${host}`;
					if (withDefaultPort) {
						endpoint += ":443";
					}
					if (withTrailingSlash) {
						endpoint += "/";
					}

					const db = await connect(endpoint);
					await db.orders.findMany({ partitionKey: "t" });

					expect(requests[0].url).toBe(`https://${host}/dbs/shop/colls/orders/docs`);
				},
			),
		);
	});

	test("the cross-partition header is the string true exactly when it is enabled", async () => {
		await fc.assert(
			fc.asyncProperty(fc.boolean(), async (enableCrossPartitionQuery) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [] } }));
				const db = await connect();
				await db.orders.findMany({ partitionKey: "t", enableCrossPartitionQuery });

				const header = requests[0].headers["x-ms-documentdb-query-enablecrosspartition"];
				if (enableCrossPartitionQuery) {
					expect(header).toBe("true");
				} else {
					expect(header).toBeUndefined();
				}
			}),
		);
	});

	test("the master-key signature covers the lowercased verb, type, UTC date and exact resource id", () => {
		fc.assert(
			fc.property(
				fc.constantFrom("GET", "POST", "PUT", "DELETE", "get", "Post"),
				fc.constantFrom("dbs", "colls", "docs", "DOCS"),
				fc.string(),
				fc.date({ min: new Date("2000-01-01"), max: new Date("2100-01-01"), noInvalidDate: true }),
				(method, resourceType, resourceId, date) => {
					const token = new CosmosAuth(testKey).generateAuthToken(
						method,
						resourceType,
						resourceId,
						date,
					);

					const payload = `${method.toLowerCase()}\n${resourceType.toLowerCase()}\n${resourceId}\n${date.toUTCString().toLowerCase()}\n\n`;
					const expectedSignature = createHmac("sha256", Buffer.from(testKey, "base64"))
						.update(payload)
						.digest("base64");

					expect(decodeURIComponent(token)).toBe(`type=master&ver=1.0&sig=${expectedSignature}`);
				},
			),
		);
	});

	test("a query reads every continuation page, in order, forwarding each token", async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.array(fc.record({ id: fc.uuid() }), { maxLength: 5 }), {
					minLength: 1,
					maxLength: 6,
				}),
				async (pages) => {
					let requestCount = 0;
					const requests = installFakeCosmos((request) => {
						const pageIndex = requestCount;
						requestCount += 1;
						let expectedToken: string | undefined;
						if (pageIndex > 0) {
							expectedToken = `page-${pageIndex}`;
						}
						if (
							pageIndex >= pages.length ||
							request.headers["x-ms-continuation"] !== expectedToken
						) {
							return {
								status: 400,
								body: { code: "BadRequest", message: "unexpected page request" },
							};
						}
						const headers: Record<string, string> = {};
						if (pageIndex < pages.length - 1) {
							headers["x-ms-continuation"] = `page-${pageIndex + 1}`;
						}
						return { body: { Documents: pages[pageIndex] }, headers };
					});

					const db = await connect();
					const result = await db.orders.findMany({ partitionKey: "t" });

					expect(result).toEqual(pages.flat());
					expect(requests).toHaveLength(pages.length);
					requests.slice(1).forEach((request, index) => {
						expect(request.headers["x-ms-continuation"]).toBe(`page-${index + 1}`);
					});
				},
			),
		);
	});

	test("any partition key value, including zero, false and the empty string, scopes the query", async () => {
		await fc.assert(
			fc.asyncProperty(partitionKeyValue, async (partitionKey) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [0] } }));
				const db = await connect();

				await db.orders.findMany({ partitionKey: partitionKey as string });
				await db.orders.count({ partitionKey: partitionKey as string });

				expect(requests).toHaveLength(2);
				for (const request of requests) {
					expect(JSON.parse(request.headers["x-ms-documentdb-partitionkey"])).toEqual([
						partitionKey,
					]);
				}
			}),
		);
	});

	test("a query with no partition key and no cross-partition opt-in is refused before any request", async () => {
		await fc.assert(
			fc.asyncProperty(fc.constantFrom(undefined, null), async (partitionKey) => {
				const requests = installFakeCosmos(() => ({ body: { Documents: [] } }));
				const db = await connect();

				await expect(
					db.orders.findMany({ partitionKey: partitionKey as unknown as string }),
				).rejects.toThrow("Either partitionKey or enableCrossPartitionQuery must be provided");
				await expect(
					db.orders.count({ partitionKey: partitionKey as unknown as string }),
				).rejects.toThrow();
				expect(requests).toHaveLength(0);
			}),
		);
	});

	test("a unique lookup reads exactly one document by id within its partition", async () => {
		await fc.assert(
			fc.asyncProperty(documentId, partitionKeyValue, async (id, tenant) => {
				const requests = installFakeCosmos(() => ({ body: { id, tenant } }));
				const db = await connect();

				await db.orders.findUnique({ where: { id, tenant: tenant as string } });

				expect(requests).toHaveLength(1);
				expect(requests[0].method).toBe("GET");
				expect(requests[0].url).toBe(
					`https://account.documents.azure.com/dbs/shop/colls/orders/docs/${id}`,
				);
				expect(JSON.parse(requests[0].headers["x-ms-documentdb-partitionkey"])).toEqual([tenant]);
			}),
		);
	});

	test("a failed request keeps the gateway's status, code and message", async () => {
		const gatewayMessage = fc.oneof(
			fc.string({ minLength: 1 }),
			fc.constantFrom(
				"The provided cross partition query can not be directly served by the gateway.",
				"Cross partition query with TOP/ORDER BY or aggregate functions is not supported.",
			),
		);
		const errorBody = fc.oneof(
			fc.record({ code: fc.constantFrom("BadRequest"), message: gatewayMessage }),
			fc.record({ code: fc.string({ minLength: 1 }), message: fc.string({ minLength: 1 }) }),
			fc.record({
				errors: fc.tuple(
					fc.record({ code: fc.string({ minLength: 1 }), message: fc.string({ minLength: 1 }) }),
				),
			}),
		);

		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 400, max: 599 }).filter((status) => status !== 429),
				errorBody,
				async (status, body) => {
					installFakeCosmos(() => ({ status, body }));
					const db = await connect();

					const error = await db.orders.findMany({ partitionKey: "t" }).catch((caught) => caught);

					const expected = "errors" in body ? body.errors[0] : body;
					expect(error).toBeInstanceOf(CosmosError);
					expect(error.statusCode).toBe(status);
					expect(error.code).toBe(expected.code);
					expect(error.message).toBe(expected.message);
				},
			),
		);
	});

	test("grouped results are sorted and paged after grouping", async () => {
		const groupRow = fc.record({
			status: fc.oneof(fc.string(), fc.constant(null)),
			_count: fc.nat(),
		});

		await fc.assert(
			fc.asyncProperty(
				fc.uniqueArray(groupRow, { selector: (row) => row.status }),
				fc.constantFrom("asc" as const, "desc" as const),
				fc.option(fc.nat({ max: 10 }), { nil: undefined }),
				fc.option(fc.nat({ max: 10 }), { nil: undefined }),
				async (rows, direction, skip, take) => {
					const requests = installFakeCosmos(() => ({ body: { Documents: rows } }));
					const db = await connect();

					const groups = await db.orders.groupBy({
						by: "status",
						_count: true,
						orderBy: { status: direction },
						skip,
						take,
						partitionKey: "t",
					});

					const expected = [...rows].sort((left, right) => {
						if (left.status === right.status) {
							return 0;
						}
						let comparison = 1;
						if (left.status === null || (right.status !== null && left.status < right.status)) {
							comparison = -1;
						}
						if (direction === "desc") {
							return -comparison;
						}
						return comparison;
					});
					const start = skip ?? 0;
					let end: number | undefined;
					if (take !== undefined) {
						end = start + take;
					}

					expect(requests).toHaveLength(1);
					expect(requests[0].body.query).not.toMatch(/ORDER BY|OFFSET|LIMIT|TOP/);
					expect(groups.map((group: any) => group.status)).toEqual(
						expected.slice(start, end).map((row) => row.status),
					);
				},
			),
		);
	});

	test("skipping verification never reports a configured container as orphaned", async () => {
		const containerName = fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/);

		await fc.assert(
			fc.asyncProperty(
				fc.uniqueArray(containerName, { minLength: 1, maxLength: 5 }),
				fc.uniqueArray(containerName, { maxLength: 5 }),
				async (configured, others) => {
					const unconfigured = others.filter((name) => !configured.includes(name));
					const existing = [...configured, ...unconfigured];
					const requests = installFakeCosmos(() => ({
						body: { DocumentCollections: existing.map((id) => ({ id })) },
					}));
					const containers = Object.fromEntries(configured.map((name) => [name, orders]));

					const db = await createClient({
						endpoint: "https://account.documents.azure.com",
						key: testKey,
						database: "shop",
						mode: "skip",
					}).withContainers(containers);

					expect(requests).toHaveLength(0);
					expect(await db.listOrphanedContainers()).toEqual(unconfigured);
				},
			),
		);
	});
});
