// SPDX-License-Identifier: AGPL-3.0-only
// Centralized JSON boundary decoder for @katanaview/execution.
// Routes persistence decoding through a single audited call site returning `unknown`.

/** Decodes a JSON string as `unknown` (throws SyntaxError on malformed JSON). */
export function parseJsonUnknown(text: string): unknown {
  return JSON.parse(text) as unknown
}
