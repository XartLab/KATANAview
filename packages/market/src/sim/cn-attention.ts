// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simBoardRows } from './cn-boards'
import { simPoolRows } from './cn-pool-rows'
import { simTradeDate } from './cn-pools'
import { isTradingDay, previousTradingDay } from '../rules'
import { CN_HOT_STOCKS, CN_NEWS, type CnHotList } from '../wire/cn/attention'
import { CN_FUND_FLOW, CN_STOCK_FLOW, type CnStockFlowSide } from '../wire/cn/flows'
import type { CnBoardType } from '../wire/cn/boards'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import type { SimAshareRows } from './ashare-rows'

// 模拟 A 股的资金流向、人气榜与财经快讯（#2204）：板块资金流向 cn.fundFlow、个股资金流向 cn.stockFlow、人气榜与飙升榜 cn.hotStocks、
// 财经快讯 cn.news。只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/flows.ts、attention.ts）：数全是写死的，或由时钟与板块、涨停池的模拟行算出来的，同一时刻取两次逐项相等。
// 跟别的模拟数据集对得上，免得同一屏上各说各的（#2204）：板块资金流向取 cn.boards 的同一批板块（名字、涨跌幅、领涨股），
// 个股资金流向与人气榜取涨停四池里的那几只（价格、涨跌幅、几天几板），资金方向照那一只今天的样子写（涨停封住的净流入、炸板的净流出）。
// 真实源的板块是新浪的分法、跟 cn.boards 的名字对不上（见 wire/cn/flows.ts），模拟源给一个自洽的小市场，这一点由真实源的测试管。
// 板块与个股的资金流向、人气榜是「此刻的榜单」，随时能取；往日的只有本机存过档的，模拟没有，问往日回 source_unsupported。
// 名字写中文（模拟源写中文名，同模拟品种与模拟题材；这个文件的中文是行情数据，不是界面文案）。

const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const DEFINITIONS = [CN_FUND_FLOW, CN_STOCK_FLOW, CN_HOT_STOCKS, CN_NEWS]

export const simCnAttentionSpecs = (): DatasetSpec[] =>
  DEFINITIONS.map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  )

export const isSimCnAttention = (dataset: string): boolean =>
  DEFINITIONS.some((definition) => definition.id === dataset)

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/** 板块资金流向：一个板块一行，净流入从多到少。净流入 = 涨跌幅（%）× 20 亿，流入流出各在 500 亿上下分，占比 = 涨跌幅 × 0.8（%）。 */
function fundFlow(type: CnBoardType, date: string, source?: SimAshareRows): DatasetRow[] {
  const rows = (source ? source.boardRows(type, date) : simBoardRows(type, date)).map((board) => {
    const changePercent = board.changePercent as number
    const net = Math.round(changePercent * 2e9)
    const leader =
      typeof board.leaderSymbol === 'string'
        ? { ref: board.leaderSymbol }
        : SIM_INSTRUMENTS.find((item) => item.name === board.leader)
    return {
      code: board.code,
      name: board.name,
      changePercent,
      inflow: 5e10 + Math.max(net, 0),
      outflow: 5e10 - Math.min(net, 0),
      netInflow: net,
      netRatio: round(changePercent * 0.8),
      leader: board.leader,
      leaderSymbol: leader?.ref ?? null,
      leaderChangePercent: board.leaderChangePercent,
    }
  })
  rows.sort((a, b) => b.netInflow - a.netInflow)
  return rows.map((row, index) => ({ rank: index + 1, ...row }))
}

/**
 * 涨停池里那几只的主力净占比（%，正是净流入）：封住涨停的净流入，炸板、跌停的净流出，昨日涨停今日接力不足的小幅净流入。
 * 键是代码，模拟涨停池（cn-pool-rows.ts）里的那几只。
 */
const MAIN_RATIO: Readonly<Record<string, number>> = {
  '309790': 12,
  '605990': 8.5,
  '920999': 2,
  '689990': -6.5,
  '004997': -9,
}

/** 涨停池、炸板池、跌停池与昨日涨停池里的票，按代码去重：同一只在几个池里只算一行，取最先出现的（涨停 > 炸板 > 跌停 > 昨日涨停）。 */
function poolStocks(date: string, now: number, source?: SimAshareRows): DatasetRow[] {
  const seen = new Map<string, DatasetRow>()
  for (const dataset of ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'])
    for (const row of source ? source.poolRows(dataset, date, now) : simPoolRows(dataset, date, now))
      if (!seen.has(String(row.symbol))) seen.set(String(row.symbol), row)
  return [...seen.values()]
}

const codeOf = (symbol: unknown) => String(symbol).split('.')[0]!

/** 个股资金流向：净流入一侧是主力净流入为正的、从多到少；净流出一侧是为负的、从多到少（最负的在最前）。 */
function stockFlow(side: CnStockFlowSide, date: string, now: number, source?: SimAshareRows): DatasetRow[] {
  const rows = poolStocks(date, now, source).flatMap((row) => {
    // 模拟全市场里的票：主力净占比跟着涨跌走，再按代码错开一点（−6% 到 +6%）。

    const ratio = source
      ? round((row.changePercent as number) * 0.8 + ((Number(codeOf(row.symbol)) % 13) - 6))
      : MAIN_RATIO[codeOf(row.symbol)]
    if (ratio === undefined) return []
    const amount = row.amount as number
    const main = Math.round((amount * ratio) / 100)
    return [
      {
        symbol: row.symbol,
        name: row.name,
        price: row.price,
        changePercent: row.changePercent,
        amount,
        netInflow: Math.round(main * 1.3),
        mainNetInflow: main,
        mainNetRatio: ratio,
      },
    ]
  })
  const picked = rows.filter((row) => (side === 'inflow' ? row.mainNetInflow > 0 : row.mainNetInflow < 0))
  picked.sort((a, b) => (side === 'inflow' ? b.mainNetInflow - a.mainNetInflow : a.mainNetInflow - b.mainNetInflow))
  return picked.map((row, index) => ({ rank: index + 1, ...row }))
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 人气标签、概念、快讯是行情数据（模拟源写中文，同模拟品种名与模拟题材），不是界面文案 */
/** 几天几板的标签：照同花顺热榜的写法（首板涨停、3天2板），不在涨停池里的是「持续上榜」。 */
function tagOf(row: DatasetRow, limitUp: ReadonlyMap<string, DatasetRow>): string {
  const sealed = limitUp.get(String(row.symbol))
  if (!sealed) return '持续上榜'
  const count = sealed.statCount as number
  return count <= 1 ? '首板涨停' : `${sealed.statDays}天${count}板`
}

/** 概念标签：涨停原因里的题材（A+B 拆成「A、B」）；不在涨停原因里的取行业，都没有是空。 */
function conceptsOf(row: DatasetRow, reasons: ReadonlyMap<string, DatasetRow>): string {
  const reason = reasons.get(String(row.symbol))
  if (reason) return String(reason.reasons).replaceAll('+', '、')
  return typeof row.industry === 'string' ? row.industry : ''
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/**
 * 人气榜（热度从高到低）与飙升榜（热度升幅从高到低）：涨停四池里的那几只，热度、升幅由代码的种子写死，
 * 名次变化是比上一期升了几名（降是负数）。
 */
function hotStocks(list: CnHotList, date: string, now: number, source?: SimAshareRows): DatasetRow[] {
  const rowsOf = source ? source.poolRows : simPoolRows
  const limitUp = new Map(rowsOf('cn.limitUp', date, now).map((row) => [String(row.symbol), row]))
  const reasons = new Map(rowsOf('cn.limitUpReasons', date, now).map((row) => [String(row.symbol), row]))
  const rows = poolStocks(date, now, source).map((row) => {
    const seed = Number(codeOf(row.symbol)) % 97
    // 人气：热度 = 基数 + 涨幅越大越热；飙升：升幅与种子有关，跟涨幅没有直接关系（飙升榜上的不一定是涨得最多的）。
    const popularity = Math.round(50_000 + Math.abs(row.changePercent as number) * 8_000 + seed * 300)
    const soaring = Math.round(1_000 + ((seed * 37) % 60) * 90)
    return {
      symbol: row.symbol,
      name: row.name,
      changePercent: row.changePercent,
      heat: list === 'popularity' ? popularity : soaring,
      rankChange: list === 'popularity' ? (seed % 7) - 3 : 10 + (seed % 25),
      tag: tagOf(row, limitUp),
      concepts: conceptsOf(row, reasons),
    }
  })
  rows.sort((a, b) => b.heat - a.heat)
  return rows.map((row, index) => ({ rank: index + 1, ...row }))
}

/** 一天的快讯：北京时间几点几分、标题、正文、是不是重点、关联的模拟 A 股代码。取的时候只留已经到了时刻的，按时刻新的在前排好。 */
const NEWS: readonly {
  at: [number, number]
  title: string
  summary: string
  important: boolean
  codes: readonly string[]
  subjects?: string
}[] = [
  /* oxlint-disable katana-i18n/no-cjk-literal -- 快讯是行情数据（模拟源写中文），不是界面文案 */
  { at: [7, 30], title: '模拟快讯：隔夜外盘收盘，三大指数涨跌不一', summary: '', important: false, codes: [] },
  {
    at: [8, 45],
    title: '模拟快讯：央行开展公开市场逆回购操作，净投放',
    summary: '模拟数据，不是真实的快讯正文。',
    important: true,
    codes: [],
  },
  { at: [9, 20], title: '模拟快讯：集合竞价，沪深两市高开家数多于低开', summary: '', important: false, codes: [] },
  {
    at: [9, 32],
    title: '模拟快讯：模拟沪主板盘中封涨停',
    summary: '模拟数据，不是真实的快讯正文。',
    important: false,
    codes: ['605990'],
  },
  {
    at: [10, 5],
    title: '模拟快讯：机器人板块走强，多只个股涨超 5%',
    summary: '模拟数据，不是真实的快讯正文。',
    important: true,
    codes: ['605990', '689990'],
    subjects: '机器人',
  },
  // 重点资讯（#2712）的夹具：同一事件重发（只差标点）、换个说法再报一次、只靠关键字判重点的、涉及模拟深主板（e2e 加进自选）的。
  {
    at: [10, 20],
    title: '模拟快讯：证监会就上市公司监管新规公开征求意见',
    summary: '模拟数据，不是真实的快讯正文。',
    important: false,
    codes: [],
  },
  {
    at: [10, 22],
    title: '模拟快讯：证监会就上市公司监管新规公开征求意见！',
    summary: '模拟数据，同一条消息重发了一次。',
    important: false,
    codes: [],
  },
  {
    at: [10, 31],
    title: '模拟快讯：机器人板块走强 多只个股涨超5%',
    summary: '模拟数据，同一事件换了写法再报一次。',
    important: false,
    codes: ['605990', '309790'],
  },
  {
    at: [11, 10],
    title: '模拟快讯：半导体板块回落，板块内个股多数下跌',
    summary: '',
    important: false,
    codes: ['309790'],
    subjects: '半导体',
  },
  {
    at: [13, 40],
    title: '模拟快讯：ST 模拟主板跌停',
    summary: '模拟数据，不是真实的快讯正文。',
    important: false,
    codes: ['004997'],
  },
  {
    at: [11, 20],
    title: '模拟快讯：模拟深主板公告拟回购股份',
    summary: '模拟数据，不是真实的快讯正文。',
    important: false,
    codes: ['004998'],
  },
  // 最坏情况：超长标题、一条关联五只票。
  {
    at: [13, 10],
    title:
      '模拟快讯：多部门联合发布关于进一步推动资本市场高质量发展、加强上市公司分红回购与信息披露监管、完善退市制度并保护中小投资者合法权益的若干意见，涉及主板、创业板、科创板与风险警示板的多项配套细则同步落地',
    summary:
      '模拟数据，不是真实的快讯正文。这一条故意写得很长，用来检查卡片与列表在超长标题、超长正文下会不会撑破格子：正文也要截断，不能把下面的条目挤出去。',
    important: true,
    codes: ['605990', '004998', '309790', '689990', '004997'],
  },
  {
    at: [14, 40],
    title: '模拟快讯：人民银行宣布下调存款准备金率 0.25 个百分点',
    summary: '模拟数据，不是真实的快讯正文。',
    important: true,
    codes: [],
  },
  { at: [15, 5], title: '模拟快讯：两市成交额收报 1.1 万亿元', summary: '', important: false, codes: [] },
  /* oxlint-enable katana-i18n/no-cjk-literal */
]

/** 快讯是哪个交易日的：同盘口异动，今天是交易日且到了 09:15 是今天，否则是上一个交易日。 */
function newsDate(now: number): string {
  const local = new Date(now + BEIJING)
  const today = local.toISOString().slice(0, 10)
  if (isTradingDay(today, 'cn') && local.getUTCHours() * 60 + local.getUTCMinutes() >= 9 * 60 + 15) return today
  return previousTradingDay(today, 'cn')
}

function news(now: number): DatasetRow[] {
  const date = newsDate(now)
  const midnight = Date.parse(`${date}T00:00:00Z`) - BEIJING
  const rows: DatasetRow[] = []
  NEWS.forEach((item, index) => {
    const time = midnight + (item.at[0] * 60 + item.at[1]) * 60_000
    if (time > now) return
    const symbols = item.codes.flatMap((code) => SIM_INSTRUMENTS.filter((instrument) => instrument.code === code))
    rows.unshift({
      id: `sim-news-${date}-${index}`,
      time,
      title: item.title,
      summary: item.summary,
      important: item.important,
      symbols: symbols.map((instrument) => instrument.ref).join(','),
      subjects: item.subjects ?? '',
      sources: 'sim',
    })
  })
  return rows.sort((a, b) => (b.time as number) - (a.time as number))
}

/** 往日的资金流向、人气榜只有本机存过档的，模拟没有；还没到的日子是 not_ready。 */
function requireToday(now: number, requested: string | undefined): void {
  if (requested === undefined) return
  const today = new Date(now + BEIJING).toISOString().slice(0, 10)
  if (requested > today)
    throw new WireError('source_error', `${requested} 的数据还没出`, {
      code: 'not_ready',
      text: `${requested} 的数据还没出`,
    })
  if (requested < today)
    throw new WireError('source_error', `模拟行情只有当天的，没有 ${requested} 的`, {
      code: 'source_unsupported',
      text: `模拟行情只有当天的，没有 ${requested} 的`,
    })
}

/** 取一张模拟的资金流向 / 人气榜 / 快讯；参数不对抛 invalid_request。 */
export async function querySimCnAttention(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
  source?: SimAshareRows,
): Promise<DatasetTable> {
  const definition = DEFINITIONS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  // 榜单是此刻的：日子取最近一个有数据的交易日（今天是交易日且过了 09:25 是今天，否则是上一个交易日），同涨停池。
  const date = simTradeDate(now, undefined)
  const args = parsed.data as { type?: CnBoardType; date?: string; side?: CnStockFlowSide; list?: CnHotList }
  let rows: DatasetRow[]
  switch (dataset) {
    case 'cn.fundFlow':
      requireToday(now, args.date)
      rows = fundFlow(args.type!, date, source)
      break
    case 'cn.stockFlow':
      rows = stockFlow(args.side ?? 'inflow', date, now, source)
      break
    case 'cn.hotStocks':
      rows = hotStocks(args.list!, date, now, source)
      break
    default:
      rows = news(now)
  }
  return { dataset, asOf: now, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
