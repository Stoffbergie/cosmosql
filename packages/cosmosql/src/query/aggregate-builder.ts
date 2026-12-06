import type { OrderByInput, WhereInput } from "../types";
import { propertyReference } from "./property-reference";
import { buildWhereConditions, type QueryParameter } from "./where-clause";

export interface AggregateQuery {
	sql: string;
	parameters: Array<{ name: string; value: any }>;
	resultKeys: Record<string, string>;
}

type AggregationOptions = {
	_count?: true | { select?: Partial<Record<string, true>> };
	_sum?: Partial<Record<string, true>>;
	_avg?: Partial<Record<string, true>>;
	_min?: Partial<Record<string, true>>;
	_max?: Partial<Record<string, true>>;
};

class OutputAliases {
	readonly resultKeys: Record<string, string> = {};

	add(resultKey: string): string {
		const alias = `a${Object.keys(this.resultKeys).length}`;
		this.resultKeys[alias] = resultKey;
		return alias;
	}
}

export function renameResultKeys(
	row: Record<string, unknown>,
	resultKeys: Record<string, string>,
): Record<string, any> {
	const renamed: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(row)) {
		renamed[resultKeys[key] ?? key] = value;
	}
	return renamed;
}

function aggregationSelections(options: AggregationOptions, aliases: OutputAliases): string[] {
	const selections: string[] = [];

	if (options._count === true) {
		selections.push(`COUNT(1) as ${aliases.add("_count")}`);
	} else if (options._count?.select) {
		for (const field of Object.keys(options._count.select)) {
			selections.push(
				`COUNT(${propertyReference("c", field)}) as ${aliases.add(`_count_${field}`)}`,
			);
		}
	}

	const functions = [
		["_sum", "SUM", options._sum],
		["_avg", "AVG", options._avg],
		["_min", "MIN", options._min],
		["_max", "MAX", options._max],
	] as const;
	for (const [prefix, sqlFunction, fields] of functions) {
		for (const field of Object.keys(fields ?? {})) {
			selections.push(
				`${sqlFunction}(${propertyReference("c", field)}) as ${aliases.add(`${prefix}_${field}`)}`,
			);
		}
	}

	return selections;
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

		return { sql, parameters, resultKeys: {} };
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
		const aliases = new OutputAliases();
		const selections = aggregationSelections(options, aliases);

		if (selections.length === 0) {
			throw new Error(
				"At least one aggregation operation (_count, _sum, _avg, _min, _max) must be specified",
			);
		}

		// Build WHERE clause
		const whereClause = this.buildWhereClause(options.where, parameters);

		// Combine into SQL
		const sql = `SELECT ${selections.join(", ")} FROM c${whereClause}`;

		return { sql, parameters, resultKeys: aliases.resultKeys };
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
		const aliases = new OutputAliases();
		const selections: string[] = [];

		const byFields = Array.isArray(options.by) ? options.by : [options.by];
		for (const field of byFields) {
			const fieldName = String(field);
			selections.push(`${propertyReference("c", fieldName)} as ${aliases.add(fieldName)}`);
		}
		selections.push(...aggregationSelections(options, aliases));

		// WHERE clause
		const whereClause = this.buildWhereClause(options.where, parameters);

		// GROUP BY clause
		const groupByClause = ` GROUP BY ${byFields.map((f) => propertyReference("c", String(f))).join(", ")}`;

		const sql = `SELECT ${selections.join(", ")} FROM c${whereClause}${groupByClause}`;

		return { sql, parameters, resultKeys: aliases.resultKeys };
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
