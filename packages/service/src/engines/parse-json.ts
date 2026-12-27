// SPDX-License-Identifier: AGPL-3.0-only

/** 解不开是 undefined（JSON 本身解不出这个值）；解出来的是 unknown，形状由调用方校验。 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
