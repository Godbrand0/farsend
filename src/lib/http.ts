export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "HttpError";
  }
}

export async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(30_000) });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    if (response.status === 451) throw new HttpError("This service isn't available in your region.", 451);
    const detail = (body as { message?: unknown; error?: unknown } | undefined) ?? {};
    throw new HttpError(String(detail.message ?? detail.error ?? `Request failed (${response.status})`), response.status);
  }
  if (body === undefined) throw new HttpError("The server sent an unreadable reply", response.status);
  return body as T;
}

export const postJson = <T>(url: string, body: unknown) =>
  requestJson<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body, (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value)),
  });
