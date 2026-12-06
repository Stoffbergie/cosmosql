import type { OrderByInput, WhereInput } from "../types";
import { propertyReference } from "./property-reference";
import { buildWhereConditions, type QueryParameter } from "./where-clause";

const largestCosmosLimit = 2147483647;

export class QueryBuilder<T> {
	private selectFields: string[] = [];
	private whereConditions: string[] = [];
	private parameters: QueryParameter[] = [];
	private orderByFields: Array<{ field: string; direction: "ASC" | "DESC" }> = [];
	private limitValue?: number;
	private offsetValue?: number;

	select(fields: string[]): this {
		this.selectFields = fields;
		return this;
	}

	where(conditions: WhereInput<T>): this {
		this.whereConditions.push(...buildWhereConditions(conditions, "c", this.parameters));
		return this;
	}

	orderBy(fields: OrderByInput<T>): this {
		for (const [field, direction] of Object.entries(fields)) {
			this.orderByFields.push({
				field: field as string,
				direction: direction === "desc" ? "DESC" : "ASC",
			});
		}
		return this;
	}

	take(limit: number): this {
		this.limitValue = limit;
		return this;
	}

	skip(offset: number): this {
		this.offsetValue = offset;
		return this;
	}

	build(): { query: string; parameters: Array<{ name: string; value: any }> } {
		let query = "SELECT ";

		// Add TOP if we have a limit but no offset
		if (this.limitValue !== undefined && this.offsetValue === undefined) {
			query += `TOP ${this.limitValue} `;
		}

		if (this.selectFields.length > 0) {
			query += this.selectFields.map((f) => propertyReference("c", f)).join(", ");
		} else {
			query += "*";
		}

		query += " FROM c";

		if (this.whereConditions.length > 0) {
			query += ` WHERE ${this.whereConditions.join(" AND ")}`;
		}

		if (this.orderByFields.length > 0) {
			query += ` ORDER BY ${this.orderByFields.map((f) => `${propertyReference("c", f.field)} ${f.direction}`).join(", ")}`;
		}

		// Use OFFSET/LIMIT together when both are present
		if (this.offsetValue !== undefined) {
			query += ` OFFSET ${this.offsetValue}`;
			if (this.limitValue !== undefined) {
				query += ` LIMIT ${this.limitValue}`;
			} else {
				query += ` LIMIT ${largestCosmosLimit}`;
			}
		}

		return {
			query,
			parameters: this.parameters,
		};
	}
}
