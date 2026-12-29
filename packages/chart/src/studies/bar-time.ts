// SPDX-License-Identifier: AGPL-3.0-only
import { periodStart } from './profile'

/** 日内时间柱在 UTC 日界截断，例如 7 分钟的最后一根是 23:55–24:00。与市场包 resample 的 bucketEnd 对拍。 */
export const barEndTime = (start: number, intervalMs: number): number =>
  intervalMs >= 86_400_000
    ? start + intervalMs
    : Math.min(start + intervalMs, periodStart(start, 'day', 0) + 86_400_000)
