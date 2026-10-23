// SPDX-License-Identifier: AGPL-3.0-only
// 「设置 › 回放」里历史缓存的数字写法：占用按 KB / MB / GB 写，上限按整 GB 设（服务那边的范围是 256 MB 到 1 TB，界面上取 1 到 1024 GB）。

const KB = 1024
const MB = 1024 ** 2
const GB = 1024 ** 3

export const CAP_MIN_GB = 1
export const CAP_MAX_GB = 1024

/** 1536 → 1.5 KB；0 → 0 B；GB 以上保留一位小数。 */
export function bytesText(bytes: number): string {
  if (bytes < KB) return `${bytes} B`
  if (bytes < MB) return `${(bytes / KB).toFixed(1)} KB`
  if (bytes < GB) return `${(bytes / MB).toFixed(1)} MB`
  return `${(bytes / GB).toFixed(1)} GB`
}

/** 上限字节 → 界面上的 GB（四舍五入到整数，落在 1..1024）。 */
export const capToGb = (bytes: number): number => Math.min(CAP_MAX_GB, Math.max(CAP_MIN_GB, Math.round(bytes / GB)))

export const gbToCap = (gb: number): number => Math.min(CAP_MAX_GB, Math.max(CAP_MIN_GB, Math.round(gb))) * GB
