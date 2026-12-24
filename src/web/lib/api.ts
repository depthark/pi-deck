// fetch wrapper: same-origin, the CSRF header on every change, readable errors.

export class ApiError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

async function request<T>(method: string, url: string, body?: unknown, raw?: { data: Blob; type: string }): Promise<T> {
	let res: Response;
	try {
		res = await fetch(url, {
			method,
			credentials: "same-origin",
			headers: {
				...(method !== "GET" ? { "X-Pi-Deck": "1" } : {}),
				...(raw ? { "Content-Type": raw.type } : body !== undefined ? { "Content-Type": "application/json" } : {}),
			},
			body: raw ? raw.data : body !== undefined ? JSON.stringify(body) : undefined,
		});
	} catch {
		throw new ApiError(0, "pi-deck is not reachable. Check that it runs on the PC and that this device is online.");
	}
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status}).`);
	return data as T;
}

export const api = {
	get: <T>(url: string) => request<T>("GET", url),
	post: <T>(url: string, body: unknown = {}) => request<T>("POST", url, body),
	del: <T>(url: string, body: unknown = {}) => request<T>("DELETE", url, body),
	/** A POST answered with sound instead of JSON. */
	audio: async (url: string, body: unknown): Promise<ArrayBuffer> => {
		const res = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "X-Pi-Deck": "1", "Content-Type": "application/json" }, body: JSON.stringify(body) });
		if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Request failed (${res.status}).`);
		return res.arrayBuffer();
	},
	upload: <T>(url: string, data: Blob, type: string) => request<T>("POST", url, undefined, { data, type }),
};
