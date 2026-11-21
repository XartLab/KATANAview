// SPDX-License-Identifier: AGPL-3.0-only
// 路由的参数。下面每个数都是起步值，没有实测，依据靠 0057 第 4 步的影子日志；定下来以后记回 0057「待定的数」一表。
import type { AttentionParams } from './types.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const DEFAULT_PARAMS: AttentionParams = {
  // 起步值，待定（#2209）：盘中 6 次 / 小时，其余 2 次 / 小时（0057「待定的数」）。
  budgetPerHour: { pre: 2, open: 2, intraday: 6, close: 2, closed: 2 },
  windowMs: HOUR,
  // 起步值，待定（#2209）。
  eta: 0.1,
  // 起步值，待定（#2209）。
  fatigue: 0.2,
  // 起步值，待定（#2209）。
  initialLambda: 0,
  // 起步值，待定（#2209）：价值的尺度是「一次打断的成本 = 1」；没有持仓关联的事，一次打断不值得。
  baseValue: { action: 6, notice: 1.5, record: 0.3 },
  // 起步值，待定（#2209）：敞口占权益 5% 的事加 10。
  exposureValue: 200,
  // 起步值，待定（#2209）：行情异常 15 分钟、新闻 4 小时、研究线索 3 天（0057「待定的数」）；安全类不走这条。
  halfLifeMs: { 'market.anomaly': 15 * MINUTE, news: 4 * HOUR, 'research.lead': 3 * DAY },
  // 起步值，待定（#2209）：没登记的事件码按 1 小时。
  defaultHalfLifeMs: HOUR,
  // 起步值，待定（#2209）：汇总等下一个汇总时刻，起步按平均等 1 小时；角标要等人看到，按 5 分钟。
  delayMs: { interrupt: 0, badge: 5 * MINUTE, digest: HOUR, log: 0 },
  // 起步值，待定（#2209）：可见率要从日志里实测（0057 第 1 节 g），这里只让模型能跑；只记录不推，可见率是 0。
  // away 一列：离开时手机推送是主要渠道；起步值，待定（#2209）。
  visibility: {
    interrupt: { ordering: 0.95, active: 0.95, idle: 0.95, background: 0.9, away: 0.9 },
    badge: { ordering: 0.3, active: 0.5, idle: 0.4, background: 0.05, away: 0 },
    digest: { ordering: 0.5, active: 0.5, idle: 0.5, background: 0.5, away: 0.5 },
    log: { ordering: 0, active: 0, idle: 0, background: 0, away: 0 },
  },
  // 起步值，待定（#2209）：只记录与汇总几乎不花注意力。
  baseCost: { interrupt: 1, badge: 0.1, digest: 0.02, log: 0 },
  // 起步值，待定（#2209）；away 一档：离开时手机推送是主要渠道，不加价（跟 idle 一样）。
  activityCost: { ordering: 3, active: 1.2, idle: 1, background: 1.3, away: 1 },
  // 起步值，待定（#2209）：先验取事件默认三级（action 高、notice 中、record 低），强度 4 个伪计数，几天以后让数据说话。
  prior: {
    action: { mean: 0.7, strength: 4 },
    notice: { mean: 0.4, strength: 4 },
    record: { mean: 0.15, strength: 4 },
  },
}

/** 一键「少推 / 多推」加的伪计数。起步值，待定（#2209）。 */
export const NUDGE_PSEUDO_COUNT = 2
