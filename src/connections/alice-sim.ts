// SPDX-License-Identifier: AGPL-3.0-only
import keywordData from './alice-sim-keywords.json'
import { t } from '@lingui/core/macro'
import type { AliceClient, AliceReport } from './alice'
import {
  ChatMissing,
  withoutBrief,
  type ChatContentPart,
  type ChatMessage,
  type ChatPhase,
  type ChatRequest,
  type ChatSession,
  type ChatSnapshot,
} from './chat-backend'
import { previousTradingDay } from '@katanaview/market/rules'

// 模拟 Agent：在内存里照 OpenAlice 的 Web 对话接口回话，只给开发服务器里用（打包出来的构建里没有，决策记录 0009）。
// 回话按脚本走，用来把对话面板的每种样子走一遍：思考、工具调用与结果、流式写字、要人回答的权限卡、停止。
// 话里提到「报告」时，答完往收件箱放一份报告（#662），来源是这个会话，报告格子点「回复」回到这里。
// 话里写明是模拟的，不编行情数字。话里提到「工具」时交一份分析工具（#182）、提到「散点」时交一个带 Plot 的（#1026）：数都由平台函数现算，定义里没有数字。
// 脚本的文字是函数（#1536）：界面语言切了，下一次回话就是新的语言；模块顶层不取文字。

/** 排一个以后的回调，返回取消函数；测试里换成手动拨的。 */
export type SimSchedule = (ms: number, run: () => void) => () => void

const realSchedule: SimSchedule = (ms, run) => {
  const id = setTimeout(run, ms)
  return () => clearTimeout(id)
}

/** 每一步隔多久（毫秒）：够看出是一段一段出来的，测试也不用等太久。 */
export const SIM_STEP_MS = 120

// 用户话里的关键词：是输入的匹配条件（数据），不是界面文字，放在 alice-sim-keywords.json，中文和英文都认。
// 认的是用户自己写的那部分（withoutBrief 去掉了附在后面的说明）。
const KEYWORDS = keywordData

const saysAny = (text: string, words: readonly string[]): boolean => {
  const lower = text.toLowerCase()
  return words.some((word) => lower.includes(word))
}

const realReply = (): readonly string[] => [
  t`这是**模拟 Agent** 的回复，只在开发与测试里有，用来把对话走一遍：`,
  '',
  t`- 上面那行是它调用的工具，点开能看到参数与结果；`,
  t`- 这段字是一段一段写出来的；`,
  t`- 话里提到「确认」时，它会先停下来要你回答一张权限卡。`,
  '',
  t`真正的分析要连上本机的 OpenAlice。`,
]

const closes = {
  '@call': 'closes',
  args: { symbol: { '@path': '/symbol' }, interval: { '@path': '/interval' }, count: { '@path': '/count' } },
}

/** 按脚本交的分析工具：联动品种的 24 小时涨跌、成交额与收盘价走势。 */
const simTool = () => ({
  title: t`涨跌与成交额`,
  components: [
    { id: 'root', component: 'Column', children: ['readouts', 'spark', 'note'] },
    { id: 'readouts', component: 'Row', children: ['day', 'turnover', 'range'] },
    {
      id: 'day',
      component: 'Readout',
      label: t`24 小时涨跌`,
      size: 'lg',
      format: 'percent',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'change24h' } },
    },
    {
      id: 'turnover',
      component: 'Readout',
      label: t`24 小时成交额`,
      format: 'compact',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'quoteVolume' } },
    },
    {
      id: 'range',
      component: 'Readout',
      label: t`区间涨跌`,
      format: 'percent',
      value: { '@call': 'change', args: { values: closes } },
    },
    { id: 'spark', component: 'Sparkline', label: t`收盘价`, values: closes },
    { id: 'note', component: 'Text', variant: 'note', text: t`模拟 Agent 按脚本交的工具；数都按联动组的品种现算。` },
  ],
})

const toolReply = () => [
  t`这是**模拟 Agent** 按脚本交的一个分析工具，看联动品种的 24 小时涨跌、成交额和收盘价走势。按你的话现做工具要连上本机的 OpenAlice。`,
  '',
  '```a2ui',
  JSON.stringify(simTool(), null, 2),
  '```',
]

// 画图（决策记录 0039，#1026）：问「散点」时交一个 Plot 工具——自选里每个品种的区间涨跌对波动，横轴再按绝对值筛一遍（transform）。
const simPlotTool = () => ({
  title: t`自选涨跌与波动散点`,
  components: [
    { id: 'root', component: 'Column', children: ['plot', 'note'] },
    {
      id: 'plot',
      component: 'Plot',
      label: t`自选涨跌对波动的散点`,
      spec: {
        data: { name: 'rows' },
        mark: 'point',
        encoding: {
          x: { field: 'pct', type: 'quantitative', axis: { title: t`区间涨跌（%）` } },
          y: { field: 'volatility', type: 'quantitative', axis: { title: t`每根波动`, format: '%' } },
          detail: { field: 'symbol', type: 'nominal' },
        },
      },
      data: {
        rows: {
          '@call': 'transform',
          args: {
            input: {
              '@call': 'stats',
              args: {
                symbols: { '@path': '/watchlist' },
                interval: { '@path': '/interval' },
                count: { '@path': '/count' },
              },
            },
            steps: [{ calculate: 'datum.change * 100', as: 'pct' }],
          },
        },
      },
    },
    { id: 'note', component: 'Text', variant: 'note', text: t`模拟 Agent 按脚本交的散点；数都按自选列表现算。` },
  ],
})

const plotReply = () => [
  t`这是**模拟 Agent** 按脚本交的一个散点：自选里每个品种一个点，横轴是区间涨跌（百分数），纵轴是每根收益的波动。按你的话现做图要连上本机的 OpenAlice。`,
  '',
  '```a2ui',
  JSON.stringify(simPlotTool(), null, 2),
  '```',
]

// 指标脚本（决策记录 0036）：问「指标」时交一个画 EMA 的脚本，对话里出脚本卡、点「加到图上」。
const simScript = () => ({
  title: t`模拟 EMA`,
  overlay: true,
  inputs: [{ key: 'length', title: t`长度`, type: 'int', default: 10, min: 1, max: 500 }],
  outputs: [{ title: 'EMA', kind: 'line', color: '#00c8ff' }],
  source: [
    'let ema: f64 = NaN',
    'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {',
    '  const k = 2.0 / (input(0) + 1.0)',
    '  ema = isNaN(ema) ? close : close * k + ema * (1.0 - k)',
    '  out(0, ema)',
    '}',
  ].join('\n'),
})

const scriptReply = () => [
  t`这是**模拟 Agent** 按脚本交的一个指标脚本，在主图上画一条 EMA，长度默认 10 根，在图层设置里能调。按你的话现写脚本要连上本机的 OpenAlice。`,
  '',
  '```katana-script',
  JSON.stringify(simScript()),
  '```',
]

// 运行时间线（#1068）：问「时间线」时走一轮有间隔的：3 次工具调用，第 2 次失败，第 3 次最慢。
// 时间戳照 OpenAlice 的语义打（2026-10-26 读自其 transcript-builder.ts，只照行为）：assistant 消息取这一条最后一次更新的时刻，
// 也就是它发出最后一个 toolCall 的时刻；toolResult 取结果到达的时刻。先提交带 toolCall 的 assistant 消息，隔一段再补 toolResult，
// 让「进行中」看得见。一步 SIM_STEP_MS，下面的等待按步数数。
const timelineReply = () => [
  t`这是**模拟 Agent** 的「时间线」场景：这一轮调了 3 次工具，第 2 次失败，第 3 次最慢。`,
  '',
  t`点对话里这一轮下面的「这一轮」展开时间线，看每一步花了多久。`,
]

type TimelineCall = {
  name: string
  args: unknown
  /** 提交 toolCall 之后等几步再回结果。 */
  wait: number
  result: string
  failed?: boolean
}

const timelineCalls = (): readonly TimelineCall[] => [
  {
    name: 'katana.describe',
    args: { what: 'workspace' },
    wait: 3,
    result: t`模拟的工具结果：工作区里有图表与自选面板。`,
  },
  {
    name: 'market.history',
    args: { symbol: 'SIM-1', interval: '1h', count: 200 },
    wait: 7,
    result: t`模拟的失败：数据源没有这个品种。`,
    failed: true,
  },
  { name: 'analysis.stats', args: { symbols: ['SIM-1', 'SIM-2'], count: 200 }, wait: 20, result: t`模拟的统计结果。` },
]

// 来源脚注（#1069）：问「来源」时回一段带脚注的话——一条模拟数据集、一条不存在的数据集（不画并报原因）、一条外部来源。话里没有行情数字。
const citeReply = () => [
  t`这是**模拟 Agent** 按脚本写的一段带来源脚注的话：涨跌排行取自模拟数据集[^dataset:sim.movers]，[^dataset:cn.notReal]写错了数据集 id（不会画角标），另有一条外部消息[^external:某财经早报]。`,
]

// 问「排行」时交一个取模拟数据集、带来源角标的工具：领涨的品种与价格各带一枚角标，下面是原表（#1069）。数全由平台函数现算。
const SIM_RANK = { '@call': 'query', args: { dataset: 'sim.movers', params: { count: 5 } } }
const simRankTool = () => ({
  title: t`模拟涨跌排行`,
  components: [
    { id: 'root', component: 'Column', children: ['headline', 'lead', 'table'] },
    {
      id: 'headline',
      component: 'Headline',
      parts: [
        t`领涨的是 `,
        { value: { '@call': 'field', args: { table: SIM_RANK, column: 'symbol' } }, format: 'text' },
      ],
      cite: true,
    },
    {
      id: 'lead',
      component: 'Readout',
      label: t`领涨价`,
      format: 'price',
      value: { '@call': 'field', args: { table: SIM_RANK, column: 'last' } },
      cite: true,
    },
    { id: 'table', component: 'Table', rows: SIM_RANK },
  ],
})

const rankReply = () => [
  t`这是**模拟 Agent** 按脚本交的一个涨跌排行工具：数取自模拟数据集，领涨的品种和价格旁边各带一枚来源角标，点开能看到数据时点并打开原表。按你的话现做工具要连上本机的 OpenAlice。`,
  '',
  '```a2ui',
  JSON.stringify(simRankTool(), null, 2),
  '```',
]

// A 股看板的稿（#1802）：请求里有一行机器行「katana-brief module=… tradeDate=… nextDay=…」（panels/analysis/brief-request.ts），
// 按它交 ```katana-brief 代码块。稿里只有句式、槽位与引用，没有一个数（数由 KATANA 按引用从模拟 A 股池里取）；
// 早报与复盘各夹一句没有引用的话，看板上它不显示、列在「没显示」里。引的行是模拟源里固定有的：情绪按交易日一行，605990、309790 两只模拟股。
// 句式里的 {名字} 是槽位：用 slot() 拼进翻译的句子，免得被当成翻译的占位。
const BRIEF_REQUEST =
  /katana-brief module=(morning|recap|nextDay) tradeDate=(\d{4}-\d{2}-\d{2})(?: nextDay=(\d{4}-\d{2}-\d{2}))?/
const slot = (name: string) => `{${name}}`
const sentimentCite = (date: string) => ({ dataset: 'cn.sentiment', params: { date }, key: date })
const MAIN = '605990.XSHG'
const CHINEXT = '309790.XSHE'

const fence = (doc: unknown) => ['```katana-brief', JSON.stringify(doc, null, 2), '```', '']

const unsourced = () => ({ text: t`这份稿是模拟 Agent 按脚本写的，数都由 KATANA 填。` })

function morningDoc(date: string) {
  const data = previousTradingDay(date, 'cn')
  return {
    module: 'morning',
    tradeDate: date,
    cites: { s: sentimentCite(data), l: { dataset: 'cn.ladder', params: { date: data }, key: MAIN } },
    sections: [
      {
        title: t`昨日盘面`,
        sentences: [
          {
            text: t`昨天涨停 ${slot('up')} 家、最高 ${slot('streak')} 板，封板率 ${slot('seal')}。`,
            slots: {
              up: { cite: 's', column: 'limitUp' },
              streak: { cite: 's', column: 'maxStreak' },
              seal: { cite: 's', column: 'sealRate', format: 'percent', digits: 1, signed: false },
            },
          },
          unsourced(),
        ],
      },
      {
        title: t`开盘观察`,
        sentences: [{ text: t`开盘看 ${slot('name')} 能不能晋级。`, slots: { name: { cite: 'l', column: 'name' } } }],
      },
    ],
  }
}

function recapDoc(date: string) {
  return {
    module: 'recap',
    tradeDate: date,
    cites: { s: sentimentCite(date), l: { dataset: 'cn.ladder', params: { date }, key: MAIN } },
    sections: [
      {
        title: t`一句话`,
        sentences: [
          {
            text: t`涨停 ${slot('up')} 家、跌停 ${slot('down')} 家、炸板 ${slot('broken')} 家，封板率 ${slot('seal')}，最高 ${slot('streak')} 板。`,
            slots: {
              up: { cite: 's', column: 'limitUp' },
              down: { cite: 's', column: 'limitDown' },
              broken: { cite: 's', column: 'broken' },
              seal: { cite: 's', column: 'sealRate', format: 'percent', digits: 1, signed: false },
              streak: { cite: 's', column: 'maxStreak' },
            },
          },
          unsourced(),
        ],
      },
      {
        title: t`情绪与接力`,
        sentences: [
          {
            text: t`昨日涨停今天平均 ${slot('prev')}，翻红率 ${slot('red')}；首板晋级率 ${slot('promote')}。`,
            slots: {
              prev: { cite: 's', column: 'prevLimitUpChange', format: 'percent', tone: 'auto' },
              red: { cite: 's', column: 'prevLimitUpRedRate', format: 'percent', digits: 0, signed: false },
              promote: { cite: 's', column: 'promote1to2', format: 'percent', digits: 1, signed: false },
            },
          },
        ],
      },
      {
        title: t`题材与梯队`,
        sentences: [
          {
            text: t`${slot('name')} 封在第 ${slot('tier')} 板。`,
            slots: { name: { cite: 'l', column: 'name' }, tier: { cite: 'l', column: 'tier' } },
          },
        ],
      },
    ],
  }
}

function nextDayDoc(date: string) {
  const limitUp = (key: string) => ({ dataset: 'cn.limitUp', params: { date }, key })
  // 相对今天的判断：阈值取今天那一行的数，脚本里不写数。
  const versus = (text: string, column: string, op: '>' | '<') => ({
    text,
    slots: { n: { threshold: true } },
    subject: { dataset: 'cn.sentiment', column },
    op,
    value: { cite: 's', column },
    basis: ['s'],
  })
  const stays = (text: string, cite: string, key: string) => ({
    text,
    slots: { name: { cite, column: 'name' } },
    subject: { dataset: 'cn.limitUp', key, exists: true },
  })
  return {
    module: 'nextDay',
    tradeDate: date,
    cites: { s: sentimentCite(date), a: limitUp(MAIN), b: limitUp(CHINEXT) },
    checks: [
      versus(t`最高连板高于今天的 ${slot('n')} 板`, 'maxStreak', '>'),
      versus(t`涨停家数多于今天的 ${slot('n')} 家`, 'limitUp', '>'),
      stays(t`${slot('name')} 明天仍涨停`, 'a', MAIN),
      versus(t`炸板家数少于今天的 ${slot('n')} 家`, 'broken', '<'),
      stays(t`${slot('name')} 明天也涨停`, 'b', CHINEXT),
    ],
  }
}

// 个股分析稿（#2770）：请求里的机器行是「katana-brief module=stock tradeDate=… symbol=…」，关注方向另起一行「focus="…"」
// （src/analysis/brief/stock.ts 的 stockRequest）。四节里财务不写（模拟源没有 cn.financials，平台会写缺什么）；
// 带日期的数据集用上一个交易日的定稿数；公告只有 605990 有固定的一条（模拟源的 sim-ann-1），别的票消息面只数快讯条数。
const STOCK_REQUEST = /katana-brief module=stock tradeDate=(\d{4}-\d{2}-\d{2}) symbol=(\d{6}\.(?:XSHG|XSHE|BJSE))/
const FOCUS_LINE = /^focus=(".*")$/m

function stockDoc(date: string, symbol: string, focus: string | null) {
  const data = previousTradingDay(date, 'cn')
  const news =
    symbol === MAIN
      ? {
          cite: { dataset: 'cn.announcements', params: {}, key: 'sim-ann-1' },
          sentence: {
            text: t`最近一则公告：${slot('title')}；属于股东减持类，留意后续披露的进度。`,
            slots: { title: { cite: 'a', column: 'title', format: 'text' } },
          },
        }
      : {
          cite: { dataset: 'cn.news', params: {} },
          sentence: {
            text: t`财经快讯里最近 ${slot('n')} 条没有逐条核对是否关联这只票，消息面先按没有新增看待。`,
            slots: { n: { cite: 'a', count: true } },
          },
        }
  return {
    module: 'stock',
    tradeDate: date,
    symbol,
    ...(focus ? { focus } : {}),
    cites: {
      q: { dataset: 'cn.snapshot', params: {}, key: symbol },
      r: { dataset: 'cn.rps', params: { date: data }, key: symbol },
      z: { dataset: 'cn.limitUpReasons', params: { date: data }, key: symbol },
      a: news.cite,
    },
    sections: [
      {
        title: t`技术面`,
        part: 'technical',
        sentences: [
          {
            text: t`现价 ${slot('last')}，涨跌 ${slot('chg')}，换手 ${slot('turn')}，量比 ${slot('vr')}。`,
            slots: {
              last: { cite: 'q', column: 'last', format: 'price' },
              chg: { cite: 'q', column: 'changePercent', format: 'percent', tone: 'auto' },
              turn: { cite: 'q', column: 'turnoverRate', format: 'percent', signed: false },
              vr: { cite: 'q', column: 'volumeRatio', digits: 2 },
            },
          },
          {
            text: t`强度三条线（短、中、长）是 ${slot('a')}、${slot('b')}、${slot('c')}；收盘价在近半年高点里的位置 ${slot('pos')}。`,
            slots: {
              a: { cite: 'r', column: 'rps50', digits: 1 },
              b: { cite: 'r', column: 'rps120', digits: 1 },
              c: { cite: 'r', column: 'rps250', digits: 1 },
              pos: { cite: 'r', column: 'pricePosition', format: 'percent', signed: false },
            },
          },
          {
            text: t`情景：换手若继续高于 ${slot('turn')}，波动会放大；量比回落到常态以下时，先看能否守住现价 ${slot('last')} 一线。`,
            slots: {
              turn: { cite: 'q', column: 'turnoverRate', format: 'percent', signed: false },
              last: { cite: 'q', column: 'last', format: 'price' },
            },
          },
          unsourced(),
        ],
      },
      {
        title: t`基本面`,
        part: 'fundamental',
        sentences: [
          {
            text: t`总市值 ${slot('cap')}，流通市值 ${slot('float')}；估值（市盈率）这一版没有数据集。`,
            slots: {
              cap: { cite: 'q', column: 'marketCap', format: 'compact' },
              float: { cite: 'q', column: 'floatMarketCap', format: 'compact' },
            },
          },
          {
            text: t`涨停原因（题材）：${slot('why')}。`,
            slots: { why: { cite: 'z', column: 'reasons', format: 'text' } },
          },
        ],
      },
      { title: t`消息面`, part: 'news', sentences: [news.sentence] },
    ],
  }
}

function stockReply(said: string): string[] | null {
  const match = STOCK_REQUEST.exec(said)
  if (!match) return null
  const [, date, symbol] = match
  const quoted = FOCUS_LINE.exec(said)?.[1]
  let focus: string | null = null
  try {
    focus = quoted ? (JSON.parse(quoted) as string) : null
  } catch {
    focus = null
  }
  return [
    t`这是**模拟 Agent** 按脚本写的个股分析稿：句子里没有数，数由 KATANA 按引用填；财务一节模拟源没有数据，不写。`,
    '',
    ...fence(stockDoc(date, symbol, focus)),
  ]
}

/** 写稿请求的回复；不是写稿请求是 null。复盘请求带了 nextDay 就再交一份明日验证。 */
function briefReply(said: string): string[] | null {
  const stock = stockReply(said)
  if (stock) return stock
  const match = BRIEF_REQUEST.exec(said)
  if (!match) return null
  const [, module, date, next] = match
  const docs =
    module === 'morning'
      ? [morningDoc(date)]
      : module === 'recap'
        ? [recapDoc(date), ...(next ? [nextDayDoc(date)] : [])]
        : [nextDayDoc(date)]
  return [t`这是**模拟 Agent** 按脚本写的稿：句子里没有数，数由 KATANA 按引用填。`, '', ...docs.flatMap(fence)]
}

// 报告（#662）：对话里先回一句，答完往模拟收件箱放一份 Markdown 报告。
const reportReply = () => [t`这是**模拟 Agent** 按脚本写的回复：报告已经放进收件箱，在「收件箱」面板里看。`]

const reportBody = () =>
  [
    t`# 模拟复盘报告`,
    '',
    t`这是**模拟 Agent** 按脚本写的报告，只在开发与测试里有，用来把报告格子走一遍；里面没有行情数字。`,
    '',
    t`- 第一条：报告的正文是 Markdown；`,
    t`- 第二条：点「回复」回到写这份报告的会话。`,
  ].join('\n')

const chunks = (text: string, size = 12): string[] => {
  const out: string[] = []
  for (let i = 0; i < text.length; i += size) out.push(text.slice(0, i + size))
  return out
}

type State = {
  phase: ChatPhase
  messages: ChatMessage[]
  streaming: ChatMessage | null
  requests: ChatRequest[]
  revision: number
  /** 当前这一轮还没走的步骤（停下等回答时留着）。 */
  pending: (() => void)[]
  cancel: (() => void) | null
  /** 停在权限卡上时，回答之后接着走的那一步。 */
  resume: ((allowed: boolean) => void) | null
}

export function createSimAlice(schedule: SimSchedule = realSchedule): AliceClient {
  const sessions = new Map<string, State>()
  /** 模拟的收件箱，新的在前。 */
  const reports: AliceReport[] = []
  let nextId = 0

  const snapshot = (state: State): ChatSnapshot => ({
    agent: 'sim',
    phase: state.phase,
    messages: [...state.messages],
    streamingMessage: state.streaming,
    requests: [...state.requests],
    error: null,
    revision: state.revision,
  })
  const get = (session: ChatSession): State => {
    const state = sessions.get(session.sessionId)
    // 错误文字不翻（docs/contributing/i18n.md「日志、Error 不翻」）：ChatMissing 不叫 …Error，lint 认不出来。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 的文字不翻
    if (!state) throw new ChatMissing('模拟 Agent 里没有这个会话')
    return state
  }
  const bump = (state: State) => {
    state.revision++
  }
  const next = (state: State) => {
    const step = state.pending.shift()
    if (!step) {
      state.cancel = null
      return
    }
    state.cancel = schedule(SIM_STEP_MS, () => {
      step()
      bump(state)
      next(state)
    })
  }

  const timelineSteps = (state: State, thinking: ChatContentPart): (() => void)[] => {
    const steps: (() => void)[] = []
    const turnId = state.revision
    timelineCalls().forEach((item, index) => {
      const id = `tl-${turnId}-${index + 1}`
      // 第 1 次调用前模型先想了一会儿；之后每次调用前写一小段。
      steps.push(() => {
        state.streaming = {
          role: 'assistant',
          content: index === 0 ? [thinking] : [{ type: 'text', text: t`接着查。` }],
        }
      })
      steps.push(() => {
        state.streaming = null
        state.messages.push({
          role: 'assistant',
          content: [
            ...(index === 0 ? [thinking] : []),
            { type: 'toolCall', id, name: item.name, arguments: item.args },
          ],
          timestamp: Date.now(),
        })
      })
      for (let i = 1; i < item.wait; i++) steps.push(() => {})
      steps.push(() => {
        state.messages.push({
          role: 'toolResult',
          toolCallId: id,
          toolName: item.name,
          content: item.result,
          isError: item.failed === true,
          timestamp: Date.now(),
        })
      })
    })
    return steps
  }

  const turn = (state: State, session: ChatSession, prompt: string) => {
    const at = Date.now()
    // 按用户自己写的那部分走脚本：第一句话后面附的说明里也有「工具」「指标」这些字。
    const said = withoutBrief(prompt)
    const reply = (
      briefReply(said) ??
      (saysAny(said, KEYWORDS.timeline)
        ? timelineReply()
        : saysAny(said, KEYWORDS.indicator)
          ? scriptReply()
          : saysAny(said, KEYWORDS.scatter)
            ? plotReply()
            : saysAny(said, KEYWORDS.tool)
              ? toolReply()
              : saysAny(said, KEYWORDS.ranking)
                ? rankReply()
                : saysAny(said, KEYWORDS.source)
                  ? citeReply()
                  : saysAny(said, KEYWORDS.report)
                    ? reportReply()
                    : realReply())
    ).join('\n')
    state.messages.push({ role: 'user', content: prompt, timestamp: at })
    state.phase = 'working'
    bump(state)
    const thinking: ChatContentPart = {
      type: 'thinking',
      thinking: t`先看看要什么数据，再决定调哪个工具。`,
    }
    const call: ChatContentPart = {
      type: 'toolCall',
      id: `call-${state.revision}`,
      name: 'katana.describe',
      arguments: { what: 'workspace' },
    }
    const timeline = saysAny(said, KEYWORDS.timeline)
    const steps: (() => void)[] = timeline
      ? timelineSteps(state, thinking)
      : [
          () => {
            state.streaming = { role: 'assistant', content: [thinking] }
          },
          () => {
            state.streaming = null
            state.messages.push({ role: 'assistant', content: [thinking, call], timestamp: at })
            state.messages.push({
              role: 'toolResult',
              toolCallId: (call as { id: string }).id,
              toolName: 'katana.describe',
              content: t`模拟的工具结果：工作区里有图表与自选面板。`,
              isError: false,
              timestamp: at,
            })
          },
        ]
    if (saysAny(said, KEYWORDS.confirm)) {
      steps.push(() => {
        state.phase = 'awaiting-input'
        state.requests = [
          {
            id: `req-${state.revision}`,
            kind: 'permission',
            title: t`读取你的自选列表`,
            description: t`模拟 Agent 想读一下自选列表里有哪些品种。`,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 列表名是数据（自选列表的名字），不是界面文字
            tool: { name: 'katana.watchlist', input: { list: '主力' } },
            options: [
              { id: 'allow', label: t`允许`, tone: 'allow' },
              { id: 'deny', label: t({ message: '拒绝', context: 'permission' }), tone: 'deny' },
            ],
            createdAt: at,
          },
        ]
        // 停在这里：剩下的步骤等回答。
        const rest = state.pending.splice(0)
        state.resume = (allowed) => {
          state.requests = []
          state.phase = 'working'
          if (!allowed)
            state.messages.push({
              role: 'notice',
              text: t`你拒绝了这次读取，模拟 Agent 不读自选列表了。`,
              timestamp: Date.now(),
            })
          state.pending = rest
          state.resume = null
          next(state)
        }
      })
    }
    // 工具那段长：一段多写些，免得写上十几秒。
    for (const text of chunks(reply, reply.length > 400 ? 160 : 12))
      steps.push(() => {
        state.streaming = { role: 'assistant', content: [{ type: 'text', text }] }
      })
    steps.push(() => {
      state.streaming = null
      state.messages.push({
        role: 'assistant',
        content: [{ type: 'text', text: reply }],
        timestamp: Date.now(),
      })
      state.phase = 'idle'
      if (saysAny(said, KEYWORDS.report))
        reports.unshift({
          id: `sim-report-${reports.length + 1}`,
          ts: Date.now(),
          workspaceId: session.wsId,
          workspaceLabel: t`模拟`,
          body: reportBody(),
          origin: { kind: 'interactive', sessionId: session.sessionId, runId: null },
        })
    })
    state.pending = steps
    next(state)
  }

  return {
    kind: 'sim',
    id: 'sim',
    async probe() {
      return { ok: true, version: 'sim' }
    },
    async start(prompt) {
      const sessionId = `sim-${++nextId}`
      const state: State = {
        phase: 'idle',
        messages: [],
        streaming: null,
        requests: [],
        revision: 0,
        pending: [],
        cancel: null,
        resume: null,
      }
      sessions.set(sessionId, state)
      const session = { wsId: 'sim', sessionId }
      turn(state, session, prompt)
      return session
    },
    async read(session, revision) {
      const state = get(session)
      return revision === state.revision ? null : snapshot(state)
    },
    async open(session) {
      return snapshot(get(session))
    },
    async prompt(session, message) {
      const state = get(session)
      if (state.phase !== 'idle') throw new Error('上一轮还没完')
      turn(state, session, message)
      return snapshot(state)
    },
    async abort(session) {
      const state = get(session)
      state.cancel?.()
      state.cancel = null
      state.pending = []
      state.resume = null
      state.requests = []
      state.streaming = null
      if (state.phase !== 'idle')
        state.messages.push({ role: 'notice', text: t`这一轮被你停下了。`, timestamp: Date.now() })
      state.phase = 'idle'
      bump(state)
      return snapshot(state)
    },
    async respond(session, requestId, optionId) {
      const state = get(session)
      const request = state.requests.find((item) => item.id === requestId)
      if (!request || !state.resume) throw new Error('没有这个请求')
      if (!request.options.some((option) => option.id === optionId)) throw new Error('没有这个选项')
      state.resume(optionId === 'allow')
      bump(state)
      return snapshot(state)
    },
    async inbox(options = {}) {
      // 照 OpenAlice：before 那一条找不到时是空的一页。
      const start = options.before ? reports.findIndex((report) => report.id === options.before) + 1 : 0
      if (options.before && start === 0) return { reports: [], hasMore: false }
      const end = start + (options.limit ?? 100)
      return { reports: reports.slice(start, end), hasMore: end < reports.length }
    },
    async reportFiles() {
      return []
    },
  }
}

// 提问场景（#1071）：话里写「提问」时，模拟 Agent 一口气发两个排队的提问（第二个允许自己写），回答完把选择念一遍。
// 单独包在默认脚本外面：「一轮」的主流程不动，别的话照旧交给原来的模拟 Agent。
const questionAsks = (): readonly Omit<ChatRequest, 'id' | 'createdAt'>[] => [
  {
    kind: 'question',
    title: t`先看哪个周期的走势？`,
    description: t`模拟 Agent 的提问，选项由它给，没有「其他」。`,
    options: [
      { id: 'tf-1h', label: t`1 小时`, tone: 'neutral' },
      { id: 'tf-4h', label: t`4 小时`, tone: 'neutral' },
      { id: 'tf-1d', label: t`日线`, tone: 'neutral' },
    ],
  },
  {
    kind: 'question',
    title: t`要不要把成交量也画上？`,
    allowText: true,
    options: [
      { id: 'vol-yes', label: t`画上`, tone: 'neutral' },
      { id: 'vol-no', label: t`不画`, tone: 'neutral' },
    ],
  },
]

type QuestionScene = { messages: ChatMessage[]; requests: ChatRequest[]; answers: string[]; revision: number }

export function withSimQuestions(base: AliceClient): AliceClient {
  const scenes = new Map<string, QuestionScene>()
  let nextId = 0
  const snapshot = (scene: QuestionScene): ChatSnapshot => ({
    agent: 'sim',
    phase: scene.requests.length > 0 ? 'awaiting-input' : 'idle',
    messages: [...scene.messages],
    streamingMessage: null,
    requests: [...scene.requests],
    error: null,
    revision: scene.revision,
  })
  const sceneOf = (session: ChatSession) => scenes.get(session.sessionId)
  return {
    ...base,
    async start(prompt) {
      if (!saysAny(withoutBrief(prompt), KEYWORDS.question)) return base.start(prompt)
      const sessionId = `simq-${++nextId}`
      const at = Date.now()
      scenes.set(sessionId, {
        messages: [{ role: 'user', content: prompt, timestamp: at }],
        requests: questionAsks().map((ask, index) => ({ ...ask, id: `ask-${index + 1}`, createdAt: at })),
        answers: [],
        revision: 0,
      })
      return { wsId: 'sim', sessionId }
    },
    async read(session, revision) {
      const scene = sceneOf(session)
      if (!scene) return base.read(session, revision)
      return revision === scene.revision ? null : snapshot(scene)
    },
    async open(session) {
      const scene = sceneOf(session)
      return scene ? snapshot(scene) : base.open(session)
    },
    async prompt(session, message) {
      const scene = sceneOf(session)
      if (!scene) return base.prompt(session, message)
      if (scene.requests.length > 0) throw new Error('上一轮还没完')
      scene.messages.push({ role: 'user', content: message, timestamp: Date.now() })
      scene.messages.push({
        role: 'notice',
        text: t`提问场景只有这一轮，开新对话再试别的。`,
        timestamp: Date.now(),
      })
      scene.revision++
      return snapshot(scene)
    },
    async abort(session) {
      const scene = sceneOf(session)
      if (!scene) return base.abort(session)
      scene.requests = []
      scene.messages.push({ role: 'notice', text: t`这一轮被你停下了。`, timestamp: Date.now() })
      scene.revision++
      return snapshot(scene)
    },
    async respond(session, requestId, optionId, text) {
      const scene = sceneOf(session)
      if (!scene) return base.respond(session, requestId, optionId, text)
      const request = scene.requests.find((item) => item.id === requestId)
      if (!request) throw new Error('没有这个请求')
      const option = request.options.find((item) => item.id === optionId)
      if (!option && !(optionId === '' && request.allowText && text?.trim())) throw new Error('没有这个选项')
      scene.answers.push(`${request.title} ${option ? option.label : t`（自己写的）${text ?? ''}`}`)
      scene.requests = scene.requests.filter((item) => item.id !== requestId)
      if (scene.requests.length === 0)
        scene.messages.push({
          role: 'assistant',
          content: [
            {
              type: 'text',
              text: t`收到，你的回答：` + `\n\n${scene.answers.map((line) => `- ${line}`).join('\n')}`,
            },
          ],
          timestamp: Date.now(),
        })
      scene.revision++
      return snapshot(scene)
    },
  }
}
