// SPDX-License-Identifier: AGPL-3.0-only

// 分数周期（ScoreCycle，#2643）的仪表名：分数落在哪一档。阈值线自上而下，第一条不高于分数的线给出档名；比最低一条还低是 floorBand。
// 只认带了 band 的线；一条都没有、或分数不是有限数时给 null，仪表照旧写读数名。

export type ScoreBandLine = { value: number; band?: string }

export type ScoreBand = { name: string; from: number | null; to: number | null }

/** 分数所在的档：名字、下界（含）与上界（不含，最高一档是 null）；最低一档的下界是 null。 */
export function scoreBand(score: number, lines: readonly ScoreBandLine[], floorBand?: string): ScoreBand | null {
  if (!Number.isFinite(score)) return null
  const named = lines.filter((line) => line.band).sort((a, b) => b.value - a.value)
  if (named.length === 0) return null
  const at = named.findIndex((line) => score >= line.value)
  if (at === -1) return floorBand ? { name: floorBand, from: null, to: named.at(-1)!.value } : null
  return { name: named[at]!.band!, from: named[at]!.value, to: at === 0 ? null : named[at - 1]!.value }
}
