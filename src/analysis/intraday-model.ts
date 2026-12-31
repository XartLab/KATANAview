// SPDX-License-Identifier: AGPL-3.0-only
import { CN_SIGNALS, type CnSignal } from '@katanaview/market/cn-intraday-signals'
import type { TableRow } from './table-rows'

// 盘中异动聚合、5 分钟涨速、行情明细三件（#2689）的纯函数：筛、计数、排、样本时长。界面在 adapters/ 的三个 View，取数在定义里。

/** 这一行的信号编号（按优先级）。 */
export const signalsOfRow = (row: TableRow): CnSignal[] =>
  (typeof row.signals === 'string' ? row.signals : '')
    .split(',')
    .map((id) => id.trim())
    .filter((id): id is CnSignal => (CN_SIGNALS as readonly string[]).includes(id))

/** 选了的信号（多选，按逗号存在数据模型里）→ 编号；认不出的丢掉。 */
export const parsePicks = (value: unknown): CnSignal[] =>
  typeof value === 'string'
    ? value.split(',').filter((id): id is CnSignal => (CN_SIGNALS as readonly string[]).includes(id))
    : []

/** 按选了的信号筛：命中其中任何一种就留（多选是「或」，同 TSP 盘中 tab 的筛选 chips）；没选是全部。行的次序不变。 */
export function filterSignalRows(rows: readonly TableRow[], picks: readonly CnSignal[]): TableRow[] {
  if (picks.length === 0) return [...rows]
  return rows.filter((row) => signalsOfRow(row).some((signal) => picks.includes(signal)))
}

/** 各信号命中几只（整张表，不受筛选影响：芯片上的数一直是全市场的）。 */
export function signalCounts(rows: readonly TableRow[]): Record<CnSignal, number> {
  const counts = Object.fromEntries(CN_SIGNALS.map((signal) => [signal, 0])) as Record<CnSignal, number>
  for (const row of rows) for (const signal of signalsOfRow(row)) counts[signal] += 1
  return counts
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * 涨速榜：只留有涨速的行，涨速榜从高到低、跌速榜从低到高（同数按代码）。另给样本时长：有涨速的行比的那两份快照相隔几分钟（最少、最多），
 * 和整张表都没有涨速时缓冲里攒了几分钟（取最多的那只）。
 */
export function speedBoard(
  rows: readonly TableRow[],
  direction: 'up' | 'down',
): { rows: TableRow[]; span: { min: number; max: number } | null; pending: number | null } {
  const ranked = rows
    .filter((row) => finite(row.speed))
    .sort(
      (a, b) =>
        (direction === 'up' ? (b.speed as number) - (a.speed as number) : (a.speed as number) - (b.speed as number)) ||
        String(a.symbol).localeCompare(String(b.symbol)),
    )
  const minutes = ranked.map((row) => row.sampleMinutes).filter(finite)
  const waiting = rows.map((row) => row.sampleMinutes).filter(finite)
  return {
    rows: ranked,
    span: minutes.length > 0 ? { min: Math.min(...minutes), max: Math.max(...minutes) } : null,
    pending: ranked.length === 0 && waiting.length > 0 ? Math.max(...waiting) : null,
  }
}

/** 行情明细的排序列；不认识的回到涨跌幅从高到低。 */
export const QUOTE_COLUMNS = [
  'name',
  'last',
  'changePercent',
  'amount',
  'turnoverRate',
  'volumeRatio',
  'amplitude',
  'volume',
  'open',
  'high',
  'low',
  'prevClose',
  'marketCap',
  'floatMarketCap',
  'symbol',
] as const
export function quoteSort(sort: unknown, order: unknown): { id: string; desc: boolean } {
  const id = (QUOTE_COLUMNS as readonly string[]).includes(String(sort)) ? String(sort) : 'changePercent'
  return { id, desc: order !== 'asc' }
}

/** 只数写千分位（5,200），同表里成交量、市值的写法。 */
export const countText = (count: number): string => count.toLocaleString('en-US')

/** 振幅 = (最高 − 最低) ÷ 昨收（小数）；缺一个是 null。 */
export const withAmplitude = (rows: readonly TableRow[]): TableRow[] =>
  rows.map((row) => ({
    ...row,
    amplitude:
      finite(row.high) && finite(row.low) && finite(row.prevClose) && row.prevClose > 0
        ? (row.high - row.low) / row.prevClose
        : null,
  }))

/** 盘口异动的四组：涨跌停、拉升与新高、跳水与新低、大单。 */
export const MOVE_KINDS = ['limit', 'up', 'down', 'volume'] as const
export type MoveKind = (typeof MOVE_KINDS)[number]
type MoveTone = 'up' | 'down' | 'volume' | 'board'
/** 四组 → KatanaUI MoveFeed 的色调；封板跟方向走，开板（炸板、翘板）用警示色。 */
const MOVE_TONES: Readonly<Record<MoveKind, MoveTone>> = { limit: 'board', up: 'up', down: 'down', volume: 'volume' }
const SEAL_TONES: Readonly<Record<string, MoveTone>> = { limit_up_seal: 'up', limit_down_seal: 'down' }

const isKind = (value: unknown): value is MoveKind => (MOVE_KINDS as readonly unknown[]).includes(value)

/** 选了的几组（逗号存在数据模型里）；认不出的丢掉。 */
export const parseKinds = (value: unknown): MoveKind[] =>
  typeof value === 'string' ? value.split(',').filter(isKind) : []

/** 「只看某一类」还作不作数：那类一只都没有了就回到全部。 */
export const keptOnly = <K extends string>(only: K | null, counts: Readonly<Record<K, number>>): K | null =>
  only !== null && counts[only] > 0 ? only : null

/** 毫秒时刻 → 北京时间「HH:MM:SS」（1991 年以后没有夏令时，固定 UTC+8）。 */
export const beijingClock = (time: number): string => new Date(time + 8 * 3_600_000).toISOString().slice(11, 19)
/** 北京时间的月-日。 */
export const beijingDay = (time: number): string => new Date(time + 8 * 3_600_000).toISOString().slice(5, 10)
export const clockMinute = (time: number): string => beijingClock(time).slice(0, 5)

type MoveItem = {
  id: string
  time: string
  name: string
  code?: string
  symbol?: string
  type: string
  value: number | null
}
type MoveType = { key: string; label: string; tone: MoveTone }

/**
 * 时间流的行（cn.changes 加 kind、typeName 两列，涨跌幅已是小数）→ MoveFeed 的条目（只留选中的几组，空是全部）、类型表、各组条数。
 * 时刻按北京时间写，不跟显示时区走：transform 出来的表没有数据集名，MoveFeed 也只认钟点字。涨跌幅换回百分数。
 */
export function moveFeedOf(
  rows: readonly TableRow[],
  kinds: readonly MoveKind[],
): { items: MoveItem[]; types: MoveType[]; counts: Record<MoveKind, number>; total: number } {
  const items: MoveItem[] = []
  const types = new Map<string, MoveType>()
  const seen = new Map<string, number>()
  const counts: Record<MoveKind, number> = { limit: 0, up: 0, down: 0, volume: 0 }
  let total = 0
  rows.forEach((row, index) => {
    if (!finite(row.time) || typeof row.type !== 'string') return
    const kind = isKind(row.kind) ? row.kind : 'volume'
    counts[kind] += 1
    total += 1
    if (kinds.length > 0 && !kinds.includes(kind)) return
    const symbol = typeof row.symbol === 'string' ? row.symbol : undefined
    // 上游偶尔给同一时刻、同一只、同一类的两条：编号要分得开，列表才认得清。
    const base = `${row.time}|${symbol ?? index}|${row.type}`
    const again = seen.get(base) ?? 0
    seen.set(base, again + 1)
    items.push({
      id: again === 0 ? base : `${base}|${again}`,
      time: beijingClock(row.time),
      name: typeof row.name === 'string' ? row.name : (symbol ?? ''),
      ...(symbol ? { code: symbol.slice(0, 6), symbol } : {}),
      type: row.type,
      value: finite(row.changePercent) ? row.changePercent * 100 : null,
    })
    if (!types.has(row.type))
      types.set(row.type, {
        key: row.type,
        label: typeof row.typeName === 'string' ? row.typeName : row.type,
        tone: SEAL_TONES[row.type] ?? MOVE_TONES[kind],
      })
  })
  return { items, types: [...types.values()], counts, total }
}
