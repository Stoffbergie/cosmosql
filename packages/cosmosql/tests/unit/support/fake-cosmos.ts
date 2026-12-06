import { vi } from "vitest";

export type RecordedRequest = {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: any;
};

export type FakeResponse = {
	status?: number;
	body?: unknown;
	headers?: Record<string, string>;
};

export function installFakeCosmos(respond: (request: RecordedRequest) => FakeResponse) {
	const requests: RecordedRequest[] = [];

	const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
		const request: RecordedRequest = {
			url,
			method: String(init.method),
			headers: { ...(init.headers as Record<string, string>) },
			body: init.body ? JSON.parse(String(init.body)) : undefined,
		};
		requests.push(request);

		const reply = respond(request);
		const status = reply.status ?? 200;
		return new Response(JSON.stringify(reply.body ?? {}), {
			status,
			headers: reply.headers,
		});
	});

	globalThis.fetch = fakeFetch as unknown as typeof fetch;
	return requests;
}

export const testKey = "dGVzdC1rZXk=";
