import type { z } from 'zod';
import { errorSchema } from '@starter/contracts';

/** Validates every server projection; cookies are first-party and proof material never enters this client. */
export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  options: {
    body?: unknown;
    csrf?: string;
    key?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: options.body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: {
      ...(options.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(options.csrf ? { 'X-CSRF-Token': options.csrf } : {}),
      ...(options.key ? { 'Idempotency-Key': options.key } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal ?? AbortSignal.timeout(10_000),
  });
  const json: unknown = await response.json();
  if (!response.ok) {
    const safe = errorSchema.safeParse(json);
    throw new Error(
      safe.success
        ? `${safe.data.message} (${safe.data.requestId})`
        : 'Request failed; refresh and try again',
    );
  }
  return schema.parse(json);
}
