// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { boardIntradayTable, type BoardReading, type BoardSnapshot } from '../cn-board-intraday'
import { isTradingDay, previousTradingDay } from '../rules'
import type { CnBoardType } from '../wire/cn/boards'
import {
  CN_BOARD_INTRADAY_DATASETS,
  type CnBoardIntradayParams,
  type CnBoardRelayParams,
} from '../wire/cn/board-intraday'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的板块盘中轮动（cn.boardIntraday、cn.boardRotation、cn.boardIntradayRank、cn.boardRelay、cn.boardFlowTrail）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 正式构建碰不到（依赖规则 no-sim-in-product）。真实源由本机服务在盘中每分钟存一份板块资金流向快照再算（service 的 board-intraday.ts）；
// 模拟源直接造出同样形状的「每分钟一份快照」，再走同一份派生算法（cn-board-intraday.ts），所以清理、名次、切换走势这些口径跟真实源是一套。
// 数全是时间的纯函数：同一时刻取两次逐项相等；盘中只给到「现在」那一分钟，收盘后给全天，往日的随时能取（模拟源能算任何一天）。
// 故意放进去的最坏情况（break-ui，给开发与浏览器测试看）：一个超长名字的板块、一个 10:40–11:05 缺了快照的板块（曲线要断开）、
// 一个在 10:00 给了 1700% 脏点的板块（要被清理掉，不把整张图的纵轴拉飞），以及 20 条线挤在一起的密集区（几个板块走势几乎重合）。

const DAY = 86_400_000
const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'

export const simCnBoardIntradaySpecs = (): DatasetSpec[] =>
  CN_BOARD_INTRADAY_DATASETS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 60 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnBoardIntraday = (dataset: string): boolean =>
  CN_BOARD_INTRADAY_DATASETS.some((definition) => definition.id === dataset)

/* oxlint-disable katana-i18n/no-cjk-literal -- 板块名是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
const NAMES: Record<CnBoardType, readonly string[]> = {
  industry: [
    '机器人',
    '半导体',
    '模拟行业 C',
    '光伏设备',
    '电池',
    '汽车零部件',
    '证券',
    '银行',
    '白酒',
    '医疗器械',
    '化学制药',
    '软件开发',
    '通信设备',
    '消费电子',
    '电力',
    '煤炭开采',
    '有色金属',
    '钢铁',
    '工程机械',
    '航运港口',
    '房地产开发',
    '保险',
    '游戏',
    '传媒',
    '农牧饲渔',
    '化肥',
    '家电',
    '旅游酒店',
    '航空机场',
    '军工电子',
  ],
  concept: [
    '模拟概念 A',
    '模拟概念 B',
    '模拟概念 C',
    '人工智能',
    '算力租赁',
    'CPO',
    '固态电池',
    '低空经济',
    '人形机器人',
    '数据要素',
    '华为概念',
    '鸿蒙',
    '信创',
    '国企改革',
    '中特估',
    '高股息',
    '创新药',
    '减肥药',
    '芯片设计',
    '存储芯片',
    '先进封装',
    '光刻机',
    '卫星互联网',
    '量子科技',
    '可控核聚变',
    '氢能源',
    '储能',
    '充电桩',
    '一带一路',
    'ST板块',
    '超长名称模拟板块：人工智能与算力基础设施及其上下游配套服务',
    '跨境支付',
    '短剧游戏',
    '谷子经济',
    '并购重组',
    '智能驾驶',
    '玻璃基板',
    '铜缆高速连接',
    '脑机接口',
    '新型工业化',
  ],
}
/* oxlint-enable katana-i18n/no-cjk-literal */

const codeOf = (type: CnBoardType, index: number) =>
  `${type === 'industry' ? 'sim_hy' : 'sim_gn'}${String(index).padStart(3, '0')}`

/** 盘中轮动里的模拟板块：板块成分（cn-history.ts）也认它们，从轮动点进去看得到成分。 */
export const simIntradayBoards = (): { code: string; name: string }[] =>
  (['industry', 'concept'] as const).flatMap((type) =>
    NAMES[type].map((name, index) => ({ code: codeOf(type, index), name })),
  )

/** 缺快照的那个板块与那一段（北京时间 10:40–11:05，交易分钟 70–95）。 */
const GAP = { type: 'concept' as CnBoardType, index: 11, from: 70, to: 95 }
/** 超长名字的那个板块。 */
const LONG_NAME = 30
/** 给脏点的那个板块与那一分钟（10:00，交易分钟 30）。 */
const DIRTY = { type: 'industry' as CnBoardType, index: 5, at: 30 }

/** 确定性的 0..1 伪随机：由板块序号、日子与一个盐算。 */
const unit = (index: number, day: number, salt: number) => {
  const x = Math.sin(index * 127.1 + day * 311.7 + salt * 74.7) * 43_758.5453
  return x - Math.floor(x)
}

/** 第 m 个交易分钟（0–240）一个板块的读数：涨跌幅 = 全天漂移 + 一次「轮到它」的脉冲 + 小波动；净流入跟着涨跌走；成交额单调累计。 */
function reading(type: CnBoardType, index: number, day: number, m: number): BoardReading {
  const name = NAMES[type][index]!
  const s = m / 240
  const drift = (unit(index, day, 1) - 0.42) * 6
  // 轮动：每个板块在一天里某个时刻（peak）冲一下，冲的高度与宽度由序号定；几个板块的峰挨着，领涨梯队在盘中换血。
  const peak = 20 + unit(index, day, 2) * 200
  const width = 18 + unit(index, day, 3) * 40
  const height = (unit(index, day, 4) - 0.3) * 4
  const pulse = height * Math.exp(-(((m - peak) / width) ** 2))
  const wiggle = Math.sin(m / (6 + unit(index, day, 5) * 9) + index) * 0.18
  // 密集区：序号 20–24 的几个板块共用一条走势，只差一点点（20 条线挤在一起的最坏情况）。
  const crowd = type === 'concept' && index >= 20 && index <= 24
  // 每分钟一点抖动（确定性的伪随机）：真实的分钟数据是一格一格跳的，不是光滑的弧；只有光滑的模拟数据会让人以为图做了样条插值（#2677 评审）。
  const jitter = (unit(index, day, 1000 + m) - 0.5) * 0.14
  const changePercent =
    (crowd ? 0.6 * s + (index - 22) * 0.03 + Math.sin(m / 9) * 0.05 : drift * s + pulse + wiggle) + jitter
  const scale = 4e8 + unit(index, day, 6) * 3e9
  // 最坏情况要落进默认看得到的那 20 条线里：超长名字与缺快照的板块资金一路流入，密集区几个板块的净流入几乎一样（差 1%）。
  const forced = type === 'concept' && (index === LONG_NAME || index === GAP.index)
  const netInflow = crowd
    ? 2.2e9 * Math.min(1, s * 2) * (1 + (index - 22) * 0.01)
    : forced
      ? 3.6e9 * s ** 0.8 * (index === GAP.index ? 1.15 : 1.4)
      : scale * (changePercent / 2 + Math.sin(m / 23 + index) * 0.25) * Math.min(1, s * 3 + 0.1)
  const turnover = (5e9 + unit(index, day, 7) * 6e10) * Math.max(s, 1 / 240) ** 0.85
  const flowJitter = (unit(index, day, 3000 + m) - 0.5) * 1.2e8
  return {
    code: codeOf(type, index),
    name,
    changePercent: Math.round(changePercent * 1e4) / 1e4,
    netInflow: Math.round(netInflow + flowJitter),
    turnover: Math.round(turnover),
  }
}

/** 这一天开盘以来每一个交易分钟的毫秒时刻（09:30–11:30、13:00–15:00，含两头），到 now 为止。 */
function minutesOf(date: string, now: number): number[] {
  const midnight = Date.parse(`${date}T00:00:00Z`) - BEIJING
  const out: number[] = []
  for (const [from, to] of [
    [9 * 60 + 30, 11 * 60 + 30],
    [13 * 60, 15 * 60],
  ] as const)
    for (let minute = from; minute <= to; minute += 1) {
      const time = midnight + minute * MINUTE
      if (time <= now) out.push(time)
    }
  return out
}

/** 某一天到 now 为止的模拟快照（每分钟一份，存下的时刻是那一分钟后 5 秒）。 */
export function simBoardSnapshots(type: CnBoardType, date: string, now: number): BoardSnapshot[] {
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
  return minutesOf(date, now).map((time, position) => {
    // 交易分钟：上午 0–120，下午 13:00 起又从 120 算（11:30 与 13:00 两点同一个交易分钟）。
    const m = position <= 120 ? position : position - 1
    const rows = NAMES[type].flatMap((_, index): BoardReading[] => {
      if (type === GAP.type && index === GAP.index && m >= GAP.from && m <= GAP.to) return []
      const row = reading(type, index, day, m)
      if (type === DIRTY.type && index === DIRTY.index && m === DIRTY.at) return [{ ...row, changePercent: 1700 }]
      return [row]
    })
    return { time, capturedAt: time + 5_000, rows }
  })
}

class BoardIntradayError extends WireError {
  constructor(code: 'not_ready' | 'non_trading_day', text: string) {
    super('source_error', text, { code, text })
  }
}

/** 取一张模拟表；参数不对抛 invalid_request，没开盘、不是交易日照真实源的原因码。 */
export async function querySimCnBoardIntraday(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = CN_BOARD_INTRADAY_DATASETS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const args = parsed.data as CnBoardIntradayParams & Pick<CnBoardRelayParams, 'minutes'>
  const now = clock.now()
  const local = new Date(now + BEIJING)
  const today = local.toISOString().slice(0, 10)
  const opened = local.getUTCHours() * 60 + local.getUTCMinutes() >= 9 * 60 + 30
  const date = args.date ?? (isTradingDay(today, 'cn') && opened ? today : previousTradingDay(today, 'cn'))
  if (date > today || (date === today && !opened))
    throw new BoardIntradayError('not_ready', `${date} 09:30 开盘后才有第一份快照`)
  if (!isTradingDay(date, 'cn')) throw new BoardIntradayError('non_trading_day', `${date} 不是交易日`)
  const close = Date.parse(`${date}T00:00:00Z`) - BEIJING + 15 * 3_600_000
  const until = Math.min(now, close)
  return boardIntradayTable(dataset, args, {
    snapshots: simBoardSnapshots(args.type, date, until),
    provider: PROVIDER,
    until,
  }).table
}
