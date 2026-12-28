// SPDX-License-Identifier: AGPL-3.0-only

/** 不是合法 JSON 就是 undefined（合法 JSON 解析不出 undefined，不会混淆）。内容对不对由调用方校验。 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
