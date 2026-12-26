// SPDX-License-Identifier: AGPL-3.0-only

/** FNV-1a：只用来认两段字是不是同一段，不做安全用途。 */
export function textHash(text: string): string {
  let value = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 0x01000193)
  }
  return (value >>> 0).toString(36)
}
