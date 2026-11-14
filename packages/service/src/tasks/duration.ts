// SPDX-License-Identifier: AGPL-3.0-only
// 出处：移植自 TraderAlice/OpenAlice master 89f6eed（AGPL-3.0，2026-11-14 读取）的 src/core/duration.ts，逻辑未改。
// 间隔写法 `<H>h<M>m<S>s`，各段可缺（"30m"、"1h"、"5m30s"）；总长为零回 null（零间隔几乎一定是写错了）。

export function parseDuration(s: string): number | null {
  const re = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/
  const m = re.exec(s.trim())
  if (!m) return null
  const h = Number(m[1] ?? 0)
  const min = Number(m[2] ?? 0)
  const sec = Number(m[3] ?? 0)
  if (h === 0 && min === 0 && sec === 0) return null
  return (h * 3600 + min * 60 + sec) * 1000
}
