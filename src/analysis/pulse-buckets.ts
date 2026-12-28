// SPDX-License-Identifier: AGPL-3.0-only

type Bucket = { field: string; count: number | null }

/**
 * 分布柱的涨停、跌停两档写池子里的只数，跟旁边的大数是同一个数。上游的分布按涨跌幅分档，一分钱一跳的低价票跌停时跌幅可能不到 9%，
 * 会数进旁边那一档：差的几只跟旁边一档互换，总家数不变。旁边一档不够换就照原样；两份数不是同一天的（或说不出哪天）也照原样，不把两天的数拼成一张图。
 */
export function poolBuckets<T extends Bucket>(
  buckets: readonly T[],
  pool: { limitUp: number | null; limitDown: number | null },
  days: { buckets: string | null; pool: string | null },
): T[] {
  const out = buckets.map((bucket) => ({ ...bucket }))
  if (days.buckets === null || days.buckets !== days.pool) return out
  for (const [field, step] of [
    ['limitDown', 1],
    ['limitUp', -1],
  ] as const) {
    const at = out.findIndex((bucket) => bucket.field === field)
    const end = out[at]
    const next = out[at + step]
    const want = pool[field]
    if (at < 0 || !next || want === null || end.count === null || next.count === null) continue
    const rest = next.count - (want - end.count)
    if (rest < 0) continue
    end.count = want
    next.count = rest
  }
  return out
}
