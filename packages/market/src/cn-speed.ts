// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay } from './rules'
import type { DatasetCell, DatasetRow } from './wire/dataset'
import { WireError } from './wire/protocol'

// A 股 5 分钟涨速 / 跌速（#2689，对齐表复盘吧 Z09）：全市场快照按轮存进环形缓冲，每只票按「此刻价 ÷ 不晚于 5 分钟前的最近一次快照价 − 1」算。
// 口径照复盘吧看盘工作台「短时异动」（按 5 分钟涨跌幅排，84x.cn/t/live-desk，2026-11-12 读；算法没公开，这是我们的差分写法）。
// 不满 5 分钟的不硬算：涨速是空，另给攒了几分钟（sampleMinutes）。缓冲只装同一段连续竞价（上午或下午）的快照，所以不跨午休与隔夜。

/** 涨速看几分钟：5。依据：出处，复盘吧「短时异动」按 5 分钟涨跌幅排（84x.cn/t/live-desk，2026-11-12 读）。 */
export const CN_SPEED_WINDOW_MS = 5 * 60_000
/** 缓冲留多久的快照：10 分钟。依据：推导，窗口 5 分钟 + 一倍余量（快照缓存盘中 60 秒一份，晚到一两轮仍找得到 5 分钟前的那份）。 */
export const CN_SPEED_KEEP_MS = 10 * 60_000
/**
 * 缓冲最多几份快照：20。依据：推导，保留 10 分钟、盘中快照缓存 60 秒一份（服务 ashare/datasets.ts 的 LIVE_TTL）约 10 份，留一倍余量；
 * 内存约 5500 只 × 20 份 = 11 万个价，几 MB 以内。
 */
export const CN_SPEED_MAX_SAMPLES = 20

const BEIJING = 8 * 3_600_000
/** 沪深京的两段连续竞价（下午含 14:57 起的收盘集合竞价），北京时间；出处同 rules-cn.ts 的 sessions。 */
const MORNING = { id: 'am', from: '09:30', to: '11:30' }
const AFTERNOON = { id: 'pm', from: '13:00', to: '15:00' }

/**
 * 这一刻的行情算哪一段的哪个时刻：段里原样；午休算 11:30、收盘后算 15:00（价格停在那一刻，照墙上时钟会比出 0）；
 * 开盘前与非交易日没有，是 null。
 */
export function speedSlot(time: number): { at: number; session: string } | null {
  // 北京 1991 年以后没有夏令时，固定 UTC+8。
  const date = new Date(time + BEIJING).toISOString().slice(0, 10)
  if (!isTradingDay(date, 'cn')) return null
  const at = (clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
  const span = [AFTERNOON, MORNING].find((item) => time >= at(item.from))
  return span ? { at: Math.min(time, at(span.to)), session: `${date}|${span.id}` } : null
}

/**
 * 这时候给不出涨速的原因：今天开市还没到 09:30，或快照本身没有交易时段。缓冲里还是上一个交易日下午的，不能摆在今天的价旁边。
 * 能出涨速是 null。
 */
export function speedNotOpen(asOf: number, now: number): WireError | null {
  const today = new Date(now + BEIJING).toISOString().slice(0, 10)
  if (speedSlot(asOf) && (speedSlot(now) || !isTradingDay(today, 'cn'))) return null
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 取不到的原因原文直接给人看，不进界面的翻译（同 ashare/pools.ts）
  const text = '还没开盘'
  return new WireError('source_error', text, { code: 'not_ready', text })
}

/** 一份快照：时刻（毫秒）、属于哪一段、每只票的价（没有价的是 null）。 */
export type MarketSample = { at: number; session: string; prices: ReadonlyMap<string, number | null> }

/**
 * 往缓冲里加一份：同一时刻的覆盖旧的，早于最新一份 keepMs 的、跟最新一份不在同一段的丢掉，超过 max 份丢最早的。
 * 返回新数组（不改原数组），从早到晚；开盘前的快照（sample 是 null）不进。
 */
export function pushSample(
  ring: readonly MarketSample[],
  sample: MarketSample | null,
  { keepMs = CN_SPEED_KEEP_MS, max = CN_SPEED_MAX_SAMPLES }: { keepMs?: number; max?: number } = {},
): MarketSample[] {
  if (!sample) return [...ring]
  const all = [...ring.filter((item) => item.at !== sample.at), sample].sort((a, b) => a.at - b.at)
  const latest = all[all.length - 1]!
  return all.filter((item) => item.session === latest.session && item.at >= latest.at - keepMs).slice(-max)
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

/** 一张快照（cn.snapshot 的行，time 是它的行情时刻）→ 缓冲里的一份；开盘前、非交易日是 null。 */
export function sampleOf(time: number, rows: readonly DatasetRow[]): MarketSample | null {
  const slot = speedSlot(time)
  if (!slot) return null
  const prices = new Map<string, number | null>()
  for (const row of rows) if (typeof row.symbol === 'string') prices.set(row.symbol, numberCell(row.last))
  return { ...slot, prices }
}

/**
 * 全市场涨速表（cn.speed 的行）：快照的每只票一行，speed 是 5 分钟涨速（%，四位小数），sampleMinutes 是样本分钟。
 * 行的次序同快照，排行（涨速榜从高到低、跌速榜从低到高）由界面按 speed 排，speed 是空的排最后。
 */
export function cnSpeedRows(
  ring: readonly MarketSample[],
  snapshot: readonly DatasetRow[],
  asOf: number,
  windowMs: number = CN_SPEED_WINDOW_MS,
): DatasetRow[] {
  // 只用跟这份快照同一个交易日的样本。
  const day = speedSlot(asOf)?.session.split('|')[0]
  const samples = ring.filter((sample) => sample.session.split('|')[0] === day)
  return snapshot.flatMap((row) => {
    if (typeof row.symbol !== 'string') return []
    const symbol = row.symbol
    const { speed, sampleMinutes } = speedOf(
      samples.map((sample) => ({ at: sample.at, price: sample.prices.get(symbol) ?? null })),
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
