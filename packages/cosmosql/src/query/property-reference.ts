export function propertyReference(parent: string, name: string): string {
	return `${parent}[${JSON.stringify(name)}]`;
}
