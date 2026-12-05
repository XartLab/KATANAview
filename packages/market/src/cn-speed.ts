// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetCell, DatasetRow } from './wire/dataset'

// A 股 5 分钟涨速 / 跌速（#2689，对齐表复盘吧 Z09）：全市场快照按轮存进一个环形缓冲（只留最近几分钟），每只票按
// 「此刻价 ÷ 不晚于 5 分钟前的最近一次快照价 − 1」算。纯函数，本机服务与模拟源跑同一份。
// 口径照复盘吧看盘工作台「短时异动」的涨速 / 跌速（按 5 分钟涨跌幅排，84x.cn/t/live-desk，2026-11-12 读；算法没公开，这是我们的差分写法）。
// 缓冲里够不上 5 分钟（服务刚起、午休后刚开盘）的不硬算：涨速是空，另写缓冲里实际攒了几分钟（sampleMinutes），界面照写「样本 n 分钟」。
// 时间按墙上时钟算，不扣午休：午休前的快照在 13:00 前就因为超过保留时长被丢掉，所以下午开盘头几分钟也是「样本不足」，不拿 11:30 的价比 13:01 的。

/** 涨速看几分钟：5。依据：出处，复盘吧「短时异动」按 5 分钟涨跌幅排（84x.cn/t/live-desk，2026-11-12 读）。 */
export const CN_SPEED_WINDOW_MS = 5 * 60_000
/** 缓冲留多久的快照：10 分钟。依据：推导，窗口 5 分钟 + 一倍余量（快照缓存盘中 60 秒一份，晚到一两轮仍找得到 5 分钟前的那份）。 */
export const CN_SPEED_KEEP_MS = 10 * 60_000
/**
 * 缓冲最多几份快照：20。依据：推导，保留 10 分钟、盘中快照缓存 60 秒一份（服务 ashare/datasets.ts 的 LIVE_TTL）约 10 份，留一倍余量；
 * 内存约 5500 只 × 20 份 = 11 万个价，几 MB 以内。
 */
export const CN_SPEED_MAX_SAMPLES = 20

/** 一份快照：此刻（毫秒）与每只票的价（没有价的是 null）。 */
export type MarketSample = { at: number; prices: ReadonlyMap<string, number | null> }

/** 往缓冲里加一份：同一时刻的覆盖旧的，早于 at − keepMs 的丢掉，超过 max 份丢最早的。返回新数组（不改原数组），从早到晚。 */
export function pushSample(
  ring: readonly MarketSample[],
  sample: MarketSample,
  { keepMs = CN_SPEED_KEEP_MS, max = CN_SPEED_MAX_SAMPLES }: { keepMs?: number; max?: number } = {},
): MarketSample[] {
  const latest = Math.max(sample.at, ...ring.map((item) => item.at))
  const next = [...ring.filter((item) => item.at !== sample.at), sample]
    .filter((item) => item.at >= latest - keepMs)
    .sort((a, b) => a.at - b.at)
  return next.slice(-max)
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** 一只票的一串时刻—价（从早到晚）。 */
export type PricePoint = { at: number; price: number | null }

/**
 * 一只票的 5 分钟涨速（%）：此刻价 = 最后一个有价的点；基准 = 不晚于「此刻 − 窗口」的最近一个有价的点。
 * 有基准：speed 是差分，sampleMinutes 是两点相隔的分钟（向下取整）。没有基准：speed 是 null，sampleMinutes 是现有的点覆盖了几分钟（够不上窗口）。
 * 一个有价的点都没有：speed 与 sampleMinutes 都是 null。
 */
export function speedOf(
  points: readonly PricePoint[],
  windowMs: number = CN_SPEED_WINDOW_MS,
): { speed: number | null; sampleMinutes: number | null } {
  const valid = points.filter((point): point is { at: number; price: number } => finite(point.price))
  const current = valid.at(-1)
  if (!current) return { speed: null, sampleMinutes: null }
  // 市场包发到 npm、目标是 ES2022，没有 findLast：倒着找。
  let base: { at: number; price: number } | undefined
  for (let index = valid.length - 1; index >= 0 && !base; index--)
    if (valid[index]!.at <= current.at - windowMs) base = valid[index]
  if (!base) return { speed: null, sampleMinutes: Math.floor((current.at - valid[0]!.at) / 60_000) }
  return {
    speed: (current.price / base.price - 1) * 100,
    sampleMinutes: Math.floor((current.at - base.at) / 60_000),
  }
}

const numberCell = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null

/** 一张快照（cn.snapshot 的行）→ 缓冲里的一份。 */
export function sampleOf(at: number, rows: readonly DatasetRow[]): MarketSample {
  const prices = new Map<string, number | null>()
  for (const row of rows) if (typeof row.symbol === 'string') prices.set(row.symbol, numberCell(row.last))
  return { at, prices }
}

/**
 * 全市场涨速表（cn.speed 的行）：快照的每只票一行，speed 是 5 分钟涨速（%，四位小数），sampleMinutes 是样本分钟。
 * 行的次序同快照，排行（涨速榜从高到低、跌速榜从低到高）由界面按 speed 排，speed 是空的排最后。
 */
export function cnSpeedRows(
  ring: readonly MarketSample[],
  snapshot: readonly DatasetRow[],
  windowMs: number = CN_SPEED_WINDOW_MS,
): DatasetRow[] {
  return snapshot.flatMap((row) => {
    if (typeof row.symbol !== 'string') return []
    const symbol = row.symbol
    const { speed, sampleMinutes } = speedOf(
      ring.map((sample) => ({ at: sample.at, price: sample.prices.get(symbol) ?? null })),
      windowMs,
    )
    return [
      {
        symbol,
        name: typeof row.name === 'string' ? row.name : null,
        board: typeof row.board === 'string' ? row.board : null,
        last: numberCell(row.last),
        changePercent: numberCell(row.changePercent),
        speed: speed === null ? null : Math.round(speed * 10_000) / 10_000,
        sampleMinutes,
        amount: numberCell(row.amount),
        turnoverRate: numberCell(row.turnoverRate),
      },
    ]
  })
}
