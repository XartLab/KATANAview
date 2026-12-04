// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from './wire/dataset'

// 板块分析的纯函数（#2645，标准定义在 wire/cn/sectors.ts）：真实源与模拟源跑同一份。
// 功能与算法照 tick-stock-panel（shy3130/tick-stock-panel，MIT）：
// - 轮动矩阵：backend/app/services/rps_rotation.py 的 build_rps_rotation（每天各自把板块按涨幅从高到低排，最新一天在右），2026-12-04 读；
// - 龙头分：frontend/src/custom/concept-analysis/Page.tsx 的 leaderScore（6 因子，权重与归一的上限照抄，单位换成我们的：涨跌幅、换手是 %），2026-12-04 读。
// 代码是照算法自己写的，不是搬的源码。

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const clamp01 = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0)
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** 一天的板块行情（cn.fundFlow 的行），或那天没有数据的原因。 */
export type RotationDay = { date: string; rows: readonly DatasetRow[] } | { date: string; missing: string }

/**
 * cn.boardRotation 的行：days 从旧到新，每天各自按涨跌幅从高到低排（同涨跌幅按板块名），rank 从 1 起；涨跌幅缺的板块那天不排。
 * 没有数据的那天只留一行，板块列空着、missing 写原因。
 */
export function cnBoardRotationRows(days: readonly RotationDay[]): DatasetRow[] {
  const out: DatasetRow[] = []
  for (const day of days) {
    const empty = { date: day.date, rank: null, count: 0, code: null, name: null, changePercent: null, netInflow: null }
    if ('missing' in day) {
      out.push({ ...empty, missing: day.missing })
      continue
    }
    const ranked = day.rows
      .filter((row) => num(row.changePercent) !== null && typeof row.name === 'string')
      .toSorted(
        (a, b) =>
          (b.changePercent as number) - (a.changePercent as number) ||
          String(a.name).localeCompare(String(b.name), 'zh-CN'),
      )
    if (ranked.length === 0) {
      out.push({ ...empty, missing: 'no boards with a change that day' })
      continue
    }
    for (const [index, row] of ranked.entries())
      out.push({
        date: day.date,
        rank: index + 1,
        count: ranked.length,
        code: row.code ?? null,
        name: row.name,
        changePercent: row.changePercent,
        netInflow: num(row.netInflow),
        missing: null,
      })
  }
  return out
}

/** 龙头分的 6 项（0–1）与总分（0–100）。 */
export type LeaderScore = {
  score: number
  parts: { momentum: number; turnover: number; amount: number; cap: number; volume: number; streak: number }
}

/** 龙头分的输入：涨跌幅、换手是 %（5 = 5%），成交额、市值是元。缺的写 null，按 TSP 的默认补（量比缺是 1，其余缺是 0）。 */
export type LeaderInput = {
  changePercent: number | null
  turnoverRate: number | null
  amount: number | null
  floatMarketCap: number | null
  volumeRatio: number | null
  streak: number | null
}

/**
 * 6 因子龙头分（TSP leaderScore）：
 * 动能 = (涨幅 + 2%) ÷ 12%，换手 = ln(1+换手%) ÷ ln(31)，成交 = ln(1+成交额) ÷ ln(1+200 亿)，市值 = ln(1+流通市值) ÷ ln(1+3000 亿)，
 * 量比 = (量比 − 1) ÷ 4，连板 = 连板数 ÷ 5，每项截到 0–1；总分 = (0.35 动能 + 0.22 换手 + 0.18 成交 + 0.15 市值 + 0.07 量比 + 0.03 连板) × 100。
 * 上限与权重是 TSP 的原值（出处见文件头），我们没有另调。
 */
export function leaderScore(input: LeaderInput): LeaderScore {
  const pct = (input.changePercent ?? 0) / 100
  const turnover = input.turnoverRate ?? 0
  const amount = input.amount ?? 0
  const cap = input.floatMarketCap ?? 0
  const volumeRatio = input.volumeRatio ?? 1
  const streak = input.streak ?? 0
  const parts = {
    momentum: clamp01((pct + 0.02) / 0.12),
    turnover: clamp01(Math.log1p(Math.max(turnover, 0)) / Math.log1p(30)),
    amount: clamp01(Math.log1p(Math.max(amount, 0)) / Math.log1p(20_000_000_000)),
    cap: clamp01(Math.log1p(Math.max(cap, 0)) / Math.log1p(300_000_000_000)),
    volume: clamp01((volumeRatio - 1) / 4),
    streak: clamp01(streak / 5),
  }
  const score =
    (parts.momentum * 0.35 +
      parts.turnover * 0.22 +
      parts.amount * 0.18 +
      parts.cap * 0.15 +
      parts.volume * 0.07 +
      parts.streak * 0.03) *
    100
  return { score, parts }
}

/**
 * cn.boardLeaders 的行：板块成分（cn.boardMembers 的行）配上全市场快照的量比与涨停梯队里封住的连板数，算龙头分，按分从高到低（同分按代码），rank 从 1 起。
 * 流通市值缺时用总市值（TSP 同样这么退）。分与各项写到 0.1（0–100 的刻度）。
 */
export function cnBoardLeaderRows(
  members: readonly DatasetRow[],
  volumeRatioOf: (symbol: string) => number | null,
  streakOf: (symbol: string) => number | null,
): DatasetRow[] {
  const scored = members.map((member) => {
    const symbol = String(member.symbol)
    const input: LeaderInput = {
      changePercent: num(member.changePercent),
      turnoverRate: num(member.turnoverRate),
      amount: num(member.amount),
      floatMarketCap: num(member.floatMarketCap) ?? num(member.marketCap),
      volumeRatio: volumeRatioOf(symbol),
      streak: streakOf(symbol),
    }
    const missing = (Object.keys(input) as (keyof LeaderInput)[]).filter((key) => input[key] === null)
    const { score, parts } = leaderScore(input)
    return {
      rank: 0,
      symbol,
      name: member.name ?? null,
      last: num(member.last),
      changePercent: input.changePercent,
      turnoverRate: input.turnoverRate,
      amount: input.amount,
      floatMarketCap: input.floatMarketCap,
      volumeRatio: input.volumeRatio,
      streak: input.streak ?? 0,
      leaderScore: round(score, 1),
      momentumPart: round(parts.momentum * 100, 1),
      turnoverPart: round(parts.turnover * 100, 1),
      amountPart: round(parts.amount * 100, 1),
      capPart: round(parts.cap * 100, 1),
      volumePart: round(parts.volume * 100, 1),
      streakPart: round(parts.streak * 100, 1),
      missing: missing.length > 0 ? missing.join(',') : null,
      sort: score,
    }
  })
  scored.sort((a, b) => b.sort - a.sort || a.symbol.localeCompare(b.symbol))
  return scored.map(({ sort: _sort, ...row }, index) => ({ ...row, rank: index + 1 }))
}
