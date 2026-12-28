// SPDX-License-Identifier: AGPL-3.0-only

// 序列图上的事件旗（#2423）：每个事件落在横轴的一点（行号）上，旗子画在图的上方、用虚线连到那一点的线上。
// 同一点有几条就叠成一面旗（写第一条、带「+N」，悬停展开全部）；相邻两点离得太近，旗子换一条道（lane），道用完了就叠进左边最近的那面旗，
// 叠进去的事件仍在展开的列表里一条不少，列表里每条自己写时刻（旗子位置不再等于它的时刻）。不丢事件、不静默截断。

export type SeriesEvent = {
  /** 落在序列的第几行（横轴第几点）。 */
  index: number
  label: string
  /** 第二行字（如领涨股）。 */
  detail?: string
  /** 偏多（涨色）、偏空（跌色）或多空都有。 */
  tone?: 'up' | 'down' | 'mixed'
  /** 点一下做什么（如联动到板块）；没有就只是读。 */
  onPick?: () => void
  /** 点了做什么的读屏名。 */
  pickLabel?: string
}

export type EventFlag = {
  /** 旗子立在横轴第几点（叠进来的事件可能比它晚）。 */
  index: number
  lane: number
  events: SeriesEvent[]
}

/** 旗子的道数：三道叠在图上方，再多就叠进最近的旗。 */
export const EVENT_LANES = 3
/**
 * 同一道里两面旗至少隔开绘图区宽度的多少。待定（需实测）：按 11px 字号、六个汉字约 70px，窄面板的绘图区约 400px 估成 0.17；
 * 测量票 #2431，定了以后只改这里。
 */
export const EVENT_GAP = 0.17

/** 第 index 点在绘图区横向的位置（0 到 1）：有柱时第 i 根柱的中心是 (i + 0.5) / n，只有线时第 i 个点是 i / (n − 1)。 */
export const pointPosition = (index: number, n: number, centered: boolean): number =>
  centered || n <= 1 ? (index + 0.5) / Math.max(1, n) : index / (n - 1)

/** 锚点过了这个位置的旗向左展开。 */
export const EVENT_FLIP = 0.6

/** 事件 → 旗：按横轴次序、同一点叠成一面、近了换道、道用完叠进左边最近的一面。 */
export function stackEvents(events: readonly SeriesEvent[], n: number, centered: boolean): EventFlag[] {
  const sorted = events
    .map((event, order) => ({ event, order }))
    .sort((a, b) => a.event.index - b.event.index || a.order - b.order)
  const flags: EventFlag[] = []
  const lastRight = Array.from({ length: EVENT_LANES }, () => Number.NEGATIVE_INFINITY)
  for (const { event } of sorted) {
    const last = flags.at(-1)
    if (last && last.index === event.index) {
      last.events.push(event)
      continue
    }
    const at = pointPosition(event.index, n, centered)
    const left = at > EVENT_FLIP ? at - EVENT_GAP : at
    const lane = lastRight.findIndex((edge) => left >= edge)
    if (lane < 0) {
      // 道都占着：叠进最近的一面旗。
      last?.events.push(event)
      if (!last) flags.push({ index: event.index, lane: 0, events: [event] })
      continue
    }
    lastRight[lane] = left + EVENT_GAP
    flags.push({ index: event.index, lane, events: [event] })
  }
  return flags
}
