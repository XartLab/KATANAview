// SPDX-License-Identifier: AGPL-3.0-only
import { SNAPSHOT_SLACK_MIN, tradingMinute } from '@katanaview/market/cn-board-intraday'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { dayOf } from './ladder-replay-model'
import type { TableRow } from './table-rows'

// 内置工具「资金轮动」（#3124）的纯计算：框一段时间，每个板块累计净流入（cn.boardFlowTrail）的末减初，就是这一段流进或流出多少。
// 画法搬自 XartLab/design-pipeline 的样例 examples/a-share-board（盘中 · 资金轮动），并进来的能力：
// - 复盘吧 Z103「盘中资金动向」：流入、流出两边的前几名，12 秒重放；Z100「板块联动」：点板块看里面的票。
// - TSP sector_rotation.py（shy3130/tick-stock-panel，MIT，2026-12-25 读）：名次比前一段升了多少叫切入、降了叫退潮（它比的是涨幅名次、隔 1 小时；
//   这里比的是净流入名次、隔一样长的一段）；属性类板块不进榜（_DEFAULT_EXCLUDE_SECTORS，按名字的一部分认）。

export type FlowPoint = {
  /** 交易分钟 0–240（午休不占）。 */
  m: number
  /** 累计净流入（元）。 */
  net: number
  /** 涨跌幅（%）。 */
  /** 缺的写 null，不当成平。 */
  change: number | null
}

export type FlowBoard = { code: string; name: string; trail: readonly FlowPoint[] }

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** cn.boardFlowTrail 的行 → 一个板块一条。读不出的点跳过。 */
export function flowBoards(rows: readonly TableRow[]): FlowBoard[] {
  return rows.flatMap((row): FlowBoard[] => {
    if (typeof row.code !== 'string' || !row.code || typeof row.trail !== 'string') return []
    let trail: unknown
    try {
      trail = JSON.parse(row.trail)
    } catch {
      return []
    }
    if (!Array.isArray(trail)) return []
    return [
      {
        code: row.code,
        name: typeof row.name === 'string' && row.name ? row.name : row.code,
        trail: trail.flatMap((item): FlowPoint[] => {
          const [m, net, change] = Array.isArray(item) ? item.map(num) : []
          return m === null || m === undefined || net === null || net === undefined
            ? []
            : [{ m, net: net * 10_000, change: change ?? null }]
        }),
      },
    ]
  })
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 认行情源给的板块名，不是界面文案 */
/** 不是题材的概念板块：交易属性、指数成分、谁持仓、业绩与解禁这类事件。前两行照 TSP 的名单，后两行是新浪概念里（2026-12-25 实取 181 个）同一类的叫法。 */
const LABELS = [
  '融资融券 转融券 转债 沪股通 深股通 AH股 B股 H股 GDR MSCI 富时罗素 标普道琼斯',
  '上证50 上证180 沪深300 中证 科创50 重仓 预盈 预亏 昨日 次新 ST 破净 壳资源',
  '股权激励 员工持股 重组 整体上市 资产注入 分拆上市 未股改 摘帽 业绩预 本月解禁',
  '专精特新 送转潜力 超大盘 央企50 外资背景 高校背景 参股金融 金融参股 股期 三板精选',
].flatMap((line) => line.split(' '))
/* oxlint-enable katana-i18n/no-cjk-literal */

export const isLabelBoard = (name: string): boolean => LABELS.some((part) => name.includes(part))

/** 看哪一段：多长、尾巴在第几分钟。to 是 null 就跟着最新一份走；拖到别处就停在那儿，数据往后来也不动。 */
export type Span = { len: number; to: number | null }
/** 最短框几分钟：比允许缺的分钟多一分钟，两头才不会落到同一份快照上。 */
export const SPAN_MIN = SNAPSHOT_SLACK_MIN + 1
/** 240 是全天（交易分钟，午休不占）。 */
export const SPAN_PRESETS = [10, 30, 60, 240] as const
/** 起始看近 30 分钟，待定（#3124）。依据：跟「轮到谁」同一个起始值，TSP 看盘中活跃也用 30 分钟。 */
export const SPAN_DEFAULT = 30

export const spanMinutes = (value: unknown): number =>
  SPAN_PRESETS.find((minutes) => String(minutes) === String(value)) ?? SPAN_DEFAULT

/** 这一段是哪几分钟到哪几分钟；数据只到 end。 */
export function spanOf(span: Span, end: number): [from: number, to: number] {
  const to = Math.min(end, Math.max(span.len, span.to ?? end))
  return [Math.max(0, to - span.len), to]
}

/** 拖两头或拖中间：把想要的两头夹进 0–end，留够 SPAN_MIN。 */
export function spanFrom(from: number, to: number, end: number): Span {
  const a = Math.max(0, Math.min(end - SPAN_MIN, Math.round(from)))
  const b = Math.max(a + SPAN_MIN, Math.min(end, Math.round(to)))
  return { len: b - a, to: b >= end ? null : b }
}

/** 哪些分钟有快照（不管哪个板块），从早到晚。 */
export const minutesSeen = (boards: readonly FlowBoard[]): number[] =>
  [...new Set(boards.flatMap((board) => board.trail.map((point) => point.m)))].sort((a, b) => a - b)

/** 中间断了的几段（服务那时没开着）：[最后有数的一分钟, 又有数的一分钟]。开头缺的从 0 算。 */
export function gapsIn(minutes: readonly number[]): [from: number, to: number][] {
  const gaps: [number, number][] = []
  let last = 0
  for (const m of minutes) {
    if (m - last > SNAPSHOT_SLACK_MIN) gaps.push([last, m])
    last = m
  }
  return gaps
}

/**
 * 框的这一段实际从哪一份快照算到哪一份：头往后找、尾往前找，不拿断开之前的数顶。从开盘框起时头是 0（累计净流入本来就从竞价算起，不用等第一份快照）。
 * 这一段里不够两份快照就是 null。
 */
export function measured(
  minutes: readonly number[],
  [from, to]: readonly [number, number],
): [from: number, to: number] | null {
  const last = minutes.filter((m) => m <= to).at(-1)
  const first = from === 0 ? 0 : minutes.find((m) => m >= from)
  if (last === undefined || first === undefined || last < first || (last === first && from > 0)) return null
  return [first, last]
}

/** 这个板块那一分钟的读数；那一分钟没有它，往前最多找 SNAPSHOT_SLACK_MIN 分钟。 */
function pointAt({ trail }: FlowBoard, m: number): FlowPoint | null {
  let index = trail.length - 1
  while (index >= 0 && trail[index]!.m > m) index -= 1
  const point = trail[index]
  return point && m - point.m <= SNAPSHOT_SLACK_MIN ? point : null
}

export type FlowMove = {
  code: string
  name: string
  /** 这一段净流进多少（元），负的是流出。 */
  value: number
  /** 这一段涨跌多少（百分点）；从开盘框起是相对昨收。 */
  change: number | null
  /** 净流入的名次比前面一样长的一段升了几名（切入），负的是降了（退潮）；前面没那么长、或那时没数是 null。 */
  climb: number | null
}

const movedIn = (boards: readonly FlowBoard[], from: number, to: number) =>
  boards.flatMap((board) => {
    const end = pointAt(board, to)
    const start = from === 0 ? { net: 0, change: 0 } : pointAt(board, from)
    return end && start
      ? [
          {
            code: board.code,
            name: board.name,
            value: end.net - start.net,
            change: end.change === null || start.change === null ? null : end.change - start.change,
          },
        ]
      : []
  })

/** 这一段每个板块流进多少，从流进最多到流出最多。from、to 是 measured 给的。 */
export function flowMoves(
  boards: readonly FlowBoard[],
  minutes: readonly number[],
  [from, to]: readonly [number, number],
): FlowMove[] {
  const order = (rows: ReturnType<typeof movedIn>) =>
    rows.sort((a, b) => b.value - a.value || (a.code < b.code ? -1 : 1))
  const now = order(movedIn(boards, from, to))
  const earlier = from - (to - from) >= 0 && from > 0 ? measured(minutes, [from - (to - from), from]) : null
  const before = new Map(
    earlier ? order(movedIn(boards, earlier[0], earlier[1])).map((row, index) => [row.code, index]) : [],
  )
  return now.map((row, index) => {
    const was = before.get(row.code)
    return { ...row, climb: was === undefined ? null : was - index }
  })
}

export type FlowNode = {
  id: string
  /** board 是一个板块；rest 是这一边放不下的合在一起；outside 是两边对不上的那部分：从这些板块外面来的，或去了外面的（新浪的行业没收全，外面不只是场外）。 */
  kind: 'board' | 'rest' | 'outside'
  name: string
  /** 多少钱（元），正数。 */
  value: number
  change: number | null
  climb: number | null
  /** rest 合了几个板块。 */
  count: number
}

export type FlowSides = { out: FlowNode[]; into: FlowNode[] }

/**
 * 左边流出、右边流进，各自从多到少，一边最多 room 行。
 * whole：板块互不重叠（行业）时，放不下的合成一行、对不上的差额也写一行，两边一样多，连线才说得通；
 * 概念是一只票算进好几个，合计没意义，只给前几名。
 */
export function flowSides(moves: readonly FlowMove[], room: number, whole: boolean): FlowSides {
  const side = (rows: readonly FlowMove[], gap: number): FlowNode[] => {
    const nodes = rows.map((row): FlowNode => ({
      id: row.code,
      kind: 'board',
      name: row.name,
      value: Math.abs(row.value),
      change: row.change,
      climb: row.climb,
      count: 1,
    }))
    if (!whole) return nodes.slice(0, room)
    const seats = Math.max(1, room - (gap > 0 ? 1 : 0))
    const keep = nodes.length > seats ? nodes.slice(0, seats - 1) : nodes
    const rest = nodes.slice(keep.length)
    const none = { name: '', change: null, climb: null }
    return [
      ...keep,
      ...(rest.length > 0
        ? [{ ...none, id: 'rest', kind: 'rest' as const, value: sum(rest), count: rest.length }]
        : []),
      ...(gap > 0 ? [{ ...none, id: 'outside', kind: 'outside' as const, value: gap, count: 0 }] : []),
    ]
  }
  const net = moves.reduce((total, row) => total + row.value, 0)
  return {
    out: side(moves.filter((row) => row.value < 0).reverse(), Math.max(0, net)),
    into: side(
      moves.filter((row) => row.value > 0),
      Math.max(0, -net),
    ),
  }
}

const sum = (nodes: readonly { value: number }[]) => nodes.reduce((total, node) => total + node.value, 0)

export type Slot = { top: number; height: number; mid: number; thick: number }

/** 一边每行占多高：先每行给够写字的 least，剩下的按钱多少分；带子的粗细两边同一个比例，真按钱数来。 */
export function flowSlots(sides: FlowSides, height: number, least: number): { out: Slot[]; into: Slot[] } {
  const heights = (nodes: readonly FlowNode[]) => {
    const total = sum(nodes)
    const free = Math.max(0, height - nodes.length * least)
    return nodes.map((node) => least + (total > 0 ? (free * node.value) / total : 0))
  }
  const out = heights(sides.out)
  const into = heights(sides.into)
  const scale = Math.min(
    ...sides.out.map((node, index) => (out[index]! - 4) / Math.max(1, node.value)),
    ...sides.into.map((node, index) => (into[index]! - 4) / Math.max(1, node.value)),
  )
  const place = (nodes: readonly FlowNode[], sizes: readonly number[]) => {
    let top = 0
    return nodes.map((node, index): Slot => {
      const size = sizes[index]!
      const slot = { top, height: size, mid: top + size / 2, thick: Math.max(1, node.value * scale) }
      top += size
      return slot
    })
  }
  return { out: place(sides.out, out), into: place(sides.into, into) }
}

export type FlowLink = { id: string; from: string; to: string; y0: number; y1: number; h0: number; h1: number }

/** 连线：每一笔流出按右边各家流进的比例拆开。是推算，不是真看见钱从哪儿去了哪儿，图上写明。 */
export function flowLinks(sides: FlowSides, slots: { out: readonly Slot[]; into: readonly Slot[] }): FlowLink[] {
  const totalOut = sum(sides.out)
  const totalIn = sum(sides.into)
  if (totalOut <= 0 || totalIn <= 0) return []
  const usedIn = sides.into.map(() => 0)
  return sides.out.flatMap((from, i) => {
    const left = slots.out[i]!
    let usedOut = 0
    return sides.into.map((to, j) => {
      const right = slots.into[j]!
      const h0 = (left.thick * to.value) / totalIn
      const h1 = (right.thick * from.value) / totalOut
      const link = {
        id: `${from.id}>${to.id}`,
        from: from.id,
        to: to.id,
        y0: left.mid - left.thick / 2 + usedOut,
        y1: right.mid - right.thick / 2 + usedIn[j]!,
        h0,
        h1,
      }
      usedOut += h0
      usedIn[j]! += h1
      return link
    })
  })
}

/** 一个板块当天的累计净流入画成线；断开的地方不连。y 是把元换成图上的高。 */
export function flowPath(trail: readonly FlowPoint[], y: (net: number) => number): string {
  let last: number | null = null
  return trail
    .map((point) => {
      const command = last === null || point.m - last > SNAPSHOT_SLACK_MIN ? 'M' : 'L'
      last = point.m
      return `${command}${point.m} ${y(point.net).toFixed(1)}`
    })
    .join('')
}

export type FlowStock = {
  symbol: string
  name: string
  /** 看的那一天的涨跌（小数，查询已经把 % 换过了）；没有那天的就是 null。 */
  change: number | null
  /** 今天主力净流入（元）；不在榜上是 null。 */
  main: number | null
  sealed: boolean
}

/** 只有此刻的那些表（成分、个股资金榜）说的是哪个交易日：休市日和 09:15 之前，上游给的还是上一个交易日收盘的数。 */
export function quoteDay(time: number): string {
  const day = dayOf(time)
  return isTradingDay(day, 'cn') && tradingMinute(time) >= -15 ? day : previousTradingDay(day, 'cn')
}

/**
 * 点中的板块里谁在吸钱（放钱）：成分里在个股资金榜（cn.stockFlow）上的，按主力净额从大到小；没上榜的涨停票跟在后面。
 * 成分表（cn.boardMembers）只有此刻的涨跌，看往日（sameDay 是 false）时不用它，只有涨停的写那天涨停池里的涨幅。
 */
export function flowStocks(
  members: readonly TableRow[],
  flows: readonly TableRow[],
  limitUp: readonly TableRow[],
  sameDay: boolean,
): FlowStock[] {
  const sealed = new Map(limitUp.map((row) => [row.symbol, num(row.changePercent)]))
  const main = new Map(flows.map((row) => [row.symbol, num(row.mainNetInflow)]))
  return members
    .flatMap((row): FlowStock[] =>
      typeof row.symbol === 'string' && (main.has(row.symbol) || sealed.has(row.symbol))
        ? [
            {
              symbol: row.symbol,
              name: typeof row.name === 'string' && row.name ? row.name : row.symbol,
              change: sameDay ? num(row.changePercent) : (sealed.get(row.symbol) ?? null),
              main: main.get(row.symbol) ?? null,
              sealed: sealed.has(row.symbol),
            },
          ]
        : [],
    )
    .sort((a, b) => Math.abs(b.main ?? 0) - Math.abs(a.main ?? 0) || (a.symbol < b.symbol ? -1 : 1))
}
