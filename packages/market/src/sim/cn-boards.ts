// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { simPoolRows } from './cn-pool-rows'
import { SIM_INSTRUMENTS } from './sim-market'
import { isTradingDay } from '../rules'
import { CN_BOARDS, CN_BREADTH, type CnBoardType } from '../wire/cn/boards'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的板块行情与涨跌分布（#629）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/boards.ts），前端的 A 股看板与浏览器测试拿它当夹具：
// 概念、行业各三个模拟板块，涨跌幅随交易日变（同一天取两次逐项相等），领涨股是模拟 A 股的名字；涨跌分布是一个固定形状的整个市场（4760 只）。
// 涨跌分布只算一次、所有数从它派生（#2204）：涨停、跌停两档取模拟涨停池、跌停池的只数（cn-pool-rows.ts，也就是状态条里涨停池的只数），
// 上涨、平盘、下跌家数就是分布各档加起来，所以十一档合计等于三个家数合计、柱里的涨停跌停等于池子里的。真实源这两处是两个上游（三个综指的成分家数、
// 涨跌分布接口），口径本来就不同，界面上写了（市场宽度底部的说明）；模拟源给的是一个自洽的市场，口径差由真实源的测试管。模拟快照（cn.snapshot）只有几只
// 能点开的模拟品种，装不下 4760 只，分布按整个市场写，不从快照数。
// 取不到的情形照真实源：板块随时能取；涨跌分布只有今天，过去的日子回 source_unsupported，没到的和 09:25 之前回 not_ready，
// 今天不是交易日回 non_trading_day。

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'
const DEFINITIONS = [CN_BOARDS, CN_BREADTH]

/** 能力声明里的两项。 */
export const simCnBoardSpecs = (): DatasetSpec[] =>
  DEFINITIONS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 60 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnBoards = (dataset: string): boolean => DEFINITIONS.some((definition) => definition.id === dataset)

// 行业板块名与模拟涨停池里的「行业」列用同一批名字（机器人、半导体），点板块筛涨停梯队才对得上。
/* oxlint-disable katana-i18n/no-cjk-literal -- 板块、行业、题材名是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
const BOARDS: Record<CnBoardType, readonly { code: string; name: string; base: number }[]> = {
  concept: [
    { code: 'BK9001', name: '模拟概念 A', base: 1.5 },
    { code: 'BK9002', name: '模拟概念 B', base: -0.6 },
    { code: 'BK9003', name: '模拟概念 C', base: 0.4 },
  ],
  industry: [
    { code: 'BK9101', name: '机器人', base: 0.9 },
    { code: 'BK9102', name: '半导体', base: -1.1 },
    { code: 'BK9103', name: '模拟行业 C', base: 2.3 },
  ],
}
/* oxlint-enable katana-i18n/no-cjk-literal */

// 领涨股用涨停池里的那几只模拟 A 股（cn-pools.ts），不用加密永续的模拟品种。
const LEADERS = ['605990', '689990', '309790']
const byCode = (code: string) => SIM_INSTRUMENTS.find((instrument) => instrument.code === code)

/** 某一天的模拟板块行情（cn.boards 的行；资金流向取同一批板块，名字与涨跌幅跟板块排行对得上）。 */
export function simBoardRows(type: CnBoardType, date: string): DatasetRow[] {
  // 交易日序号的余数让排名每天转一下，同一天不变。
  const shift = Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY) % 3
  const rows = BOARDS[type].map((board, index) => {
    const changePercent = Math.round((board.base + ((index + shift) % 3) - 1) * 100) / 100
    const leader = byCode(LEADERS[index % LEADERS.length])
    return {
      rank: 0,
      code: board.code,
      name: board.name,
      price: Math.round(1000 * (1 + changePercent / 100) * 100) / 100,
      change: Math.round(10 * changePercent * 100) / 100,
      changePercent,
      marketCap: 1e12 * (index + 1),
      turnoverRate: 2.5,
      rising: 20 + index * 5,
      falling: 10 + index,
      leader: leader?.name ?? LEADERS[index % LEADERS.length],
      leaderChangePercent: 10,
    }
  })
  rows.sort((a, b) => b.changePercent - a.changePercent)
  return rows.map((row, index) => ({ ...row, rank: index + 1 }))
}

/**
 * 模拟新浪板块（cn.fundFlow、cn.boardMembers 用，#2692）：故意跟上面的模拟东方财富板块不完全同名，几种对法各有一个——
 * 「机器人」原样相同；「半导体行业」「模拟行业C」「模拟概念A」归一后相同（去后缀、去空格）；「模拟题材丙」名字对不上、成分跟「模拟概念 C」一样，
 * 靠成分重合对上；「模拟题材丁」只有新浪有；东方财富的「模拟概念 B」新浪没有对应板块。em 是对应的模拟东方财富板块代码（只给模拟成分用，真实源没有这一列）。
 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 板块名是行情数据（模拟源写中文名），不是界面文案 */
export const SIM_SINA_BOARDS: Record<CnBoardType, readonly { code: string; name: string; em: string | null }[]> = {
  industry: [
    { code: 'new_sim_jqr', name: '机器人', em: 'BK9101' },
    { code: 'new_sim_bdt', name: '半导体行业', em: 'BK9102' },
    { code: 'new_sim_mnc', name: '模拟行业C', em: 'BK9103' },
  ],
  concept: [
    { code: 'gn_sim_mna', name: '模拟概念A', em: 'BK9001' },
    { code: 'gn_sim_tcb', name: '模拟题材丙', em: 'BK9003' },
    { code: 'gn_sim_tcd', name: '模拟题材丁', em: null },
  ],
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 某一天的模拟新浪板块行情：有对应东方财富板块的，涨跌幅与领涨股跟它一样；只有新浪有的，取同类第一个板块的涨跌幅减 0.3。 */
export function simSinaBoardRows(type: CnBoardType, date: string): DatasetRow[] {
  const em = simBoardRows(type, date)
  return SIM_SINA_BOARDS[type].map((board) => {
    const twin = em.find((row) => row.code === board.em)
    const changePercent = twin
      ? (twin.changePercent as number)
      : Math.round(((em[0].changePercent as number) - 0.3) * 100) / 100
    return { ...(twin ?? em[0]), code: board.code, name: board.name, changePercent }
  })
}

/**
 * 涨跌分布的固定形状：除了涨停、跌停两档（取池子的只数）和两侧「0–3%」两档（补到上涨 1950、下跌 2650），其余各档是写死的家数，
 * 左右不对称，看得出是哪一侧。平盘 160。合计 4760 = 1950 + 160 + 2650。
 */
const SHAPE = {
  upOver7: 60,
  up5To7: 90,
  up3To5: 210,
  flat: 160,
  down3To5: 520,
  down5To7: 200,
  downOver7: 130,
}
const BASE_RISING = 1950
const BASE_FALLING = 2650

/**
 * 每个交易日在「0–3%」两档之间挪几只（同一天不变）：按日存档的测试才分得出是哪一天的。基准形状是 2026-09-30（测试车道固定的那天，
 * 距 1970 年的天数除以 7 余 6）的，那天挪 0 只，数跟形状一致；别的日子上涨多或少 3 的倍数、下跌反着来，合计不变。
 */
const daySwing = (date: string): number => ((Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY) % 7) - 6) * 3

/** 某一天的涨跌分布一行：各档家数与它们加出来的上涨 / 平盘 / 下跌。涨停、跌停取这一天模拟池子的只数。 */
export function simBreadthRow(date: string): DatasetRow {
  const limitUp = simPoolRows('cn.limitUp', date).length
  const limitDown = simPoolRows('cn.limitDown', date).length
  const swing = daySwing(date)
  const up0To3 = BASE_RISING - limitUp - SHAPE.upOver7 - SHAPE.up5To7 - SHAPE.up3To5 + swing
  const down0To3 = BASE_FALLING - limitDown - SHAPE.downOver7 - SHAPE.down5To7 - SHAPE.down3To5 - swing
  return {
    date,
    limitUp,
    upOver7: SHAPE.upOver7,
    up5To7: SHAPE.up5To7,
    up3To5: SHAPE.up3To5,
    up0To3,
    flat: SHAPE.flat,
    down0To3,
    down3To5: SHAPE.down3To5,
    down5To7: SHAPE.down5To7,
    downOver7: SHAPE.downOver7,
    limitDown,
    rising: limitUp + SHAPE.upOver7 + SHAPE.up5To7 + SHAPE.up3To5 + up0To3,
    unchanged: SHAPE.flat,
    falling: limitDown + SHAPE.downOver7 + SHAPE.down5To7 + SHAPE.down3To5 + down0To3,
    amount: 1_100_000_000_000,
  }
}

/** 取不到的原因：文字一份，同时放在消息和原因里（同真实源 pools.ts 的 PoolUnavailableError）。 */
class BreadthUnavailableError extends WireError {
  constructor(code: 'not_ready' | 'non_trading_day' | 'source_unsupported', text: string) {
    super('source_error', text, { code, text })
  }
}

/** 取一张模拟表；参数不对抛 invalid_request。 */
export async function querySimCnBoards(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = DEFINITIONS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const local = new Date(now + BEIJING)
  const today = local.toISOString().slice(0, 10)
  const source = { provider: PROVIDER, fallback: false } as const
  if (definition === CN_BOARDS) {
    const rows = simBoardRows((parsed.data as { type: CnBoardType }).type, today)
    return { dataset, asOf: now, availableAt: now, source, rows }
  }
  const date = (parsed.data as { date?: string }).date ?? today
  if (date < today) throw new BreadthUnavailableError('source_unsupported', `涨跌分布只有当天的，没有 ${date} 的`)
  if (date > today) throw new BreadthUnavailableError('not_ready', `${date} 的数据还没出`)
  if (!isTradingDay(date, 'cn')) throw new BreadthUnavailableError('non_trading_day', `${date} 不是交易日`)
  if (local.getUTCHours() * 60 + local.getUTCMinutes() < 9 * 60 + 25)
    throw new BreadthUnavailableError('not_ready', `${date} 的数据还没出`)
  const asOf = Math.min(now, Date.parse(`${date}T00:00:00Z`) - BEIJING + 15 * 3_600_000)
  return {
    dataset,
    asOf,
    availableAt: asOf,
    source,
    rows: [simBreadthRow(date)],
  }
}
