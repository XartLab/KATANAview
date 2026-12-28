// SPDX-License-Identifier: AGPL-3.0-only
// Centralized JSON boundary decoder for @katanaview/service.
// Routes persistence, IPC, and wire decoding through a single audited call site
// so callers receive `unknown`, a plain record, or a Zod-validated value instead
// of unchecked `any`.

import type { ZodType } from 'zod'

type JsonParseResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly reason: 'syntax' | 'schema'; readonly error: unknown }

/** Decodes a JSON string as `unknown` (throws SyntaxError on malformed JSON). */
export function parseJsonUnknown(text: string): unknown {
  return JSON.parse(text) as unknown
}

/** Decodes a JSON string into a non-throwing result carrying `unknown`. */
export function tryParseJsonUnknown(text: string): JsonParseResult<unknown> {
  try {
    return { ok: true, data: parseJsonUnknown(text) }
  } catch (error) {
    return { ok: false, reason: 'syntax', error }
  }
}

/** Decodes a JSON string and requires a plain object (non-null, non-array); returns null otherwise. */
export function tryParseJsonRecord(text: string): Record<string, unknown> | null {
  const parsed = tryParseJsonUnknown(text)
  if (!parsed.ok) return null
  const value = parsed.data
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** Decodes a JSON string and validates with a Zod schema (throws SyntaxError or ZodError). */
export function parseJsonWith<T>(text: string, schema: ZodType<T>): T {
  return schema.parse(parseJsonUnknown(text))
}
