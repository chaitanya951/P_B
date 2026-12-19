export async function api<T>(path: string, method = 'GET', input?: unknown): Promise<T> {
  const res = await fetch(path, {
    method, cache: 'no-store',
    ...(input !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {})
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || 'Please try again shortly.');
  }
  return data as T;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Please try again.';
}
