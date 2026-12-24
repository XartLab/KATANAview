// SPDX-License-Identifier: AGPL-3.0-only
// 板块盘中的转折（#3117）：由一个板块一天的累计读数（净流入或涨跌幅，一分钟一个）算出高点、低点、最后一次翻红的时刻、
// 从高点回落与从低点回升了多少。口径是我们定的（TSP 与复盘吧的盘中轮动都没有这几项，docs/parity/tsp.md L16、fupanba.md Z103）。
// 不设门槛：不说「回落超过一半才算」这类没有依据的数，只给量，界面按量排前几名。
// 时刻用真实时刻（毫秒），不用交易分钟：交易分钟把 11:30 和 13:00 算成同一分钟，13:00 翻红会分不清是上午还是午后。缺的分钟是没有这一项，不插值。

export type TurnPoint = { time: number; value: number }

export type BoardTurns = {
  /** 最后一份读数与它的时刻。 */
  now: number
  nowAt: number
  /** 全天最高、最低与各自第一次到的时刻。 */
  high: number
  highAt: number
  low: number
  lowAt: number
  /** 最后一次从「不为正」变成正、并一直保持到现在的那一刻；从第一份起就一直为正是第一份的时刻；现在不为正是 null。 */
  redSince: number | null
  /** 冲高回落：高点为正时，高点 − 现在；高点不为正是 null（没冲高过）。 */
  fade: number | null
  /** 探底回升：低点为负时，现在 − 低点；低点不为负是 null（没探底过）。 */
  rebound: number | null
}

/** points 按时刻从早到晚；空的返回 null。 */
export function boardTurns(points: readonly TurnPoint[]): BoardTurns | null {
  const last = points.at(-1)
  if (!last) return null
  let high = points[0]!
  let low = points[0]!
  let redSince: number | null = null
  for (const point of points) {
    if (point.value > high.value) high = point
    if (point.value < low.value) low = point
    if (point.value <= 0) redSince = null
    else redSince ??= point.time
  }
  return {
    now: last.value,
    nowAt: last.time,
    high: high.value,
    highAt: high.time,
    low: low.value,
    lowAt: low.time,
    redSince,
    fade: high.value > 0 ? high.value - last.value : null,
    rebound: low.value < 0 ? last.value - low.value : null,
  }
}
