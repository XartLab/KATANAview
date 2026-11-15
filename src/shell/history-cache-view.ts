// SPDX-License-Identifier: AGPL-3.0-only
// 「设置 › 回放」里本地历史占用的写法：按 B / KB / MB / GB 写。

const KB = 1024
const MB = 1024 ** 2
const GB = 1024 ** 3

/** 1536 → 1.5 KB；0 → 0 B；GB 以上保留一位小数。 */
export function bytesText(bytes: number): string {
  if (bytes < KB) return `${bytes} B`
  if (bytes < MB) return `${(bytes / KB).toFixed(1)} KB`
  if (bytes < GB) return `${(bytes / MB).toFixed(1)} MB`
  return `${(bytes / GB).toFixed(1)} GB`
}
