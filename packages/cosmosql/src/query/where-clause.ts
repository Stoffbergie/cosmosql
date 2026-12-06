import { propertyReference } from "./property-reference";

export type QueryParameter = { name: string; value: any };

const comparisonOperators: Record<string, string> = {
	equals: "=",
	gt: ">",
	gte: ">=",
	lt: "<",
	lte: "<=",
};

const stringFunctions: Record<string, string> = {
	startsWith: "STARTSWITH",
	endsWith: "ENDSWITH",
};

const filterOperators = new Set([
	...Object.keys(comparisonOperators),
	...Object.keys(stringFunctions),
	"contains",
	"containsAny",
	"containsAll",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return (
		typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
	);
}

function isOperatorObject(value: Record<string, unknown>): boolean {
	return Object.keys(value).every((key) => filterOperators.has(key));
}

function bind(parameters: QueryParameter[], value: unknown): string {
	const name = `@param${parameters.length}`;
	parameters.push({ name, value });
	return name;
}

function operatorCondition(
	path: string,
	operator: string,
	operand: any,
	parameters: QueryParameter[],
): string | undefined {
	if (operator in comparisonOperators) {
		return `${path} ${comparisonOperators[operator]} ${bind(parameters, operand)}`;
	}

	if (operator in stringFunctions) {
		return `${stringFunctions[operator]}(${path}, ${bind(parameters, operand)})`;
	}

	if (operator === "contains") {
		const parameter = bind(parameters, operand);
		return `(ARRAY_CONTAINS(${path}, ${parameter}) OR CONTAINS(${path}, ${parameter}))`;
	}

	const elementChecks = (operand as unknown[]).map(
		(element) => `ARRAY_CONTAINS(${path}, ${bind(parameters, element)})`,
	);

	if (operator === "containsAny") {
		if (elementChecks.length === 0) {
			return "false";
		}
		return `(${elementChecks.join(" OR ")})`;
	}

	if (elementChecks.length === 0) {
		return undefined;
	}
	return `(${elementChecks.join(" AND ")})`;
}

export function buildWhereConditions(
	where: Record<string, unknown>,
	parent: string,
	parameters: QueryParameter[],
): string[] {
	const conditions: string[] = [];

	for (const [key, value] of Object.entries(where)) {
		if (value === null || value === undefined) {
			continue;
		}

		const path = propertyReference(parent, key);

		if (!isPlainObject(value)) {
			conditions.push(`${path} = ${bind(parameters, value)}`);
			continue;
		}

		if (!isOperatorObject(value)) {
			conditions.push(...buildWhereConditions(value, path, parameters));
			continue;
		}

		for (const [operator, operand] of Object.entries(value)) {
			if (operand === undefined) {
				continue;
			}
			const condition = operatorCondition(path, operator, operand, parameters);
			if (condition !== undefined) {
				conditions.push(condition);
			}
		}
	}

	return conditions;
}
