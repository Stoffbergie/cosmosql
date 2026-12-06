import type { OrderByInput, WhereInput } from "../types";
import { propertyReference } from "./property-reference";
import { buildWhereConditions, type QueryParameter } from "./where-clause";

export interface AggregateQuery {
	sql: string;
	parameters: Array<{ name: string; value: any }>;
}

export class AggregateQueryBuilder<T> {
	/**
	 * Build COUNT query
	 */
	buildCount(options: { where?: WhereInput<T> }): AggregateQuery {
		const parameters: Array<{ name: string; value: any }> = [];

		const whereClause = this.buildWhereClause(options.where, parameters);

		// Use SELECT VALUE for single count result
		const sql = `SELECT VALUE COUNT(1) FROM c${whereClause}`;

		return { sql, parameters };
	}

	/**
	 * Build AGGREGATE query
	 */
	buildAggregate(options: {
		where?: WhereInput<T>;
		_count?: true | { select?: Partial<Record<keyof T, true>> };
		_sum?: Partial<Record<string, true>>;
		_avg?: Partial<Record<string, true>>;
		_min?: Partial<Record<string, true>>;
		_max?: Partial<Record<string, true>>;
	}): AggregateQuery {
		const parameters: Array<{ name: string; value: any }> = [];
		const selections: string[] = [];

		// Build aggregation selections
		if (options._count) {
			if (options._count === true) {
				selections.push("COUNT(1) as _count");
			} else if (options._count.select) {
				// Count specific fields (count non-null values)
				for (const [field] of Object.entries(options._count.select)) {
					selections.push(`COUNT(${propertyReference("c", field)}) as _count_${field}`);
				}
			}
		}

		if (options._sum) {
			for (const [field] of Object.entries(options._sum)) {
				selections.push(`SUM(${propertyReference("c", field)}) as _sum_${field}`);
			}
		}

		if (options._avg) {
			for (const [field] of Object.entries(options._avg)) {
				selections.push(`AVG(${propertyReference("c", field)}) as _avg_${field}`);
			}
		}

		if (options._min) {
			for (const [field] of Object.entries(options._min)) {
				selections.push(`MIN(${propertyReference("c", field)}) as _min_${field}`);
			}
		}

		if (options._max) {
			for (const [field] of Object.entries(options._max)) {
				selections.push(`MAX(${propertyReference("c", field)}) as _max_${field}`);
			}
		}

		if (selections.length === 0) {
			throw new Error(
				"At least one aggregation operation (_count, _sum, _avg, _min, _max) must be specified",
			);
		}

		// Build WHERE clause
		const whereClause = this.buildWhereClause(options.where, parameters);

		// Combine into SQL
		const sql = `SELECT ${selections.join(", ")} FROM c${whereClause}`;

		return { sql, parameters };
	}

	/**
	 * Build GROUP BY query
	 */
	buildGroupBy<By extends keyof T | readonly (keyof T)[]>(options: {
		by: By;
		where?: WhereInput<T>;
		_count?: true | { select?: Partial<Record<keyof T, true>> };
		_sum?: Partial<Record<string, true>>;
		_avg?: Partial<Record<string, true>>;
		_min?: Partial<Record<string, true>>;
		_max?: Partial<Record<string, true>>;
		orderBy?: OrderByInput<T> | Record<string, "asc" | "desc">;
		take?: number;
		skip?: number;
	}): AggregateQuery {
		const parameters: Array<{ name: string; value: any }> = [];
		const selections: string[] = [];

		// Group by fields (use dot notation for GROUP BY)
		const byFields = Array.isArray(options.by) ? options.by : [options.by];
		for (const field of byFields) {
			const fieldStr = String(field);
			selections.push(`${propertyReference("c", fieldStr)} as ${fieldStr}`);
		}

		// Aggregations
		if (options._count) {
			if (options._count === true) {
				selections.push("COUNT(1) as _count");
			} else if (options._count.select) {
				// Count specific fields (count non-null values)
				for (const [field] of Object.entries(options._count.select)) {
					selections.push(`COUNT(${propertyReference("c", field)}) as _count_${field}`);
				}
			}
		}

		if (options._sum) {
			for (const [field] of Object.entries(options._sum)) {
				selections.push(`SUM(${propertyReference("c", field)}) as _sum_${field}`);
			}
		}

		if (options._avg) {
			for (const [field] of Object.entries(options._avg)) {
				selections.push(`AVG(${propertyReference("c", field)}) as _avg_${field}`);
			}
		}

		if (options._min) {
			for (const [field] of Object.entries(options._min)) {
				selections.push(`MIN(${propertyReference("c", field)}) as _min_${field}`);
			}
		}

		if (options._max) {
			for (const [field] of Object.entries(options._max)) {
				selections.push(`MAX(${propertyReference("c", field)}) as _max_${field}`);
			}
		}

		// WHERE clause
		const whereClause = this.buildWhereClause(options.where, parameters);

		// GROUP BY clause
		const groupByClause = ` GROUP BY ${byFields.map((f) => propertyReference("c", String(f))).join(", ")}`;

		const sql = `SELECT ${selections.join(", ")} FROM c${whereClause}${groupByClause}`;

		return { sql, parameters };
	}

	private buildWhereClause(where: WhereInput<T> | undefined, parameters: QueryParameter[]): string {
		if (!where) {
			return "";
		}

		const conditions = buildWhereConditions(where, "c", parameters);
		if (conditions.length === 0) {
			return "";
		}
		return ` WHERE ${conditions.join(" AND ")}`;
	}
}
