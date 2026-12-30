// SPDX-License-Identifier: AGPL-3.0-only
// 假的 A 股上游（HTTP，本地起）：腾讯 K 线与行情、东方财富 K 线与涨停四池、通达信盘后包，给 A 股连接器的测试和浏览器测试用，不连真上游。
// 只在 dev/ 里（依赖规则 no-sim-in-product：正式入口摸不到这里）。响应的形状照 #447、#462 调研笔记里的事实（真接口上待核对），数据是确定性的算出来的：
// 价格是交易日序号的正弦，量是序号取模，没有任何真实行情。名称是 GBK 字节（腾讯行情、盘后包都是 GBK）。

import { listenFake } from './listen-fake.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { zipSync } from 'fflate'
import { isTradingDay } from '@katanaview/market/rules'
import type { AshareEndpoints } from '../exchanges/ashare/endpoints.ts'
import { withinRetention } from '../exchanges/ashare/pools.ts'

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000

type FakeSecurity = { prefix: 'sh' | 'sz' | 'bj'; code: string; gbk: string; base: number; dark?: boolean }

/** 假上游里的证券：沪深京的主板、科创、创业、北交、ST、ETF、指数各一只，再加两样目录不该收的（通达信板块指数无价、回购）。 */
export const FAKE_SECURITIES: readonly FakeSecurity[] = [
  { prefix: 'sh', code: '600519', gbk: 'b9f3d6ddc3a9cca8', base: 1500 }, // 贵州茅台
  { prefix: 'sh', code: '688981', gbk: 'd6d0d0beb9fabcca', base: 80 }, // 中芯国际
  { prefix: 'sh', code: '510300', gbk: 'bba6c9ee333030455446', base: 4.5 }, // 沪深300ETF
  { prefix: 'sh', code: '000001', gbk: 'c9cfd6a4d6b8cafd', base: 3300 }, // 上证指数
  { prefix: 'sh', code: '880001', gbk: 'cda8b4efd0c5b0e5bfe9', base: 1000, dark: true }, // 通达信板块：整块是 0
  { prefix: 'sh', code: '204001', gbk: 'd2f8bbaac8d5c0fb', base: 1.5 }, // 回购：目录不收
  { prefix: 'sz', code: '000001', gbk: 'c6bdb0b2d2f8d0d0', base: 11 }, // 平安银行
  { prefix: 'sz', code: '300750', gbk: 'c4feb5c2cab1b4fa', base: 250 }, // 宁德时代
  { prefix: 'sz', code: '000004', gbk: '2a5354b9fabbaa', base: 8 }, // *ST国华
  { prefix: 'sz', code: '399001', gbk: 'c9eed6a4b3c9d6b8', base: 10_000 }, // 深证成指
  { prefix: 'bj', code: '920992', gbk: 'b1b1bdbbd1f9c0fd', base: 20 }, // 北交样例
]

const find = (symbol: string) => FAKE_SECURITIES.find((item) => `${item.prefix}${item.code}` === symbol)

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits
const iso = (time: number) => new Date(time).toISOString().slice(0, 10)
const isStar = (security: FakeSecurity) => security.prefix === 'sh' && /^68[89]/.test(security.code)

/** 一个交易日的日线（量是手；科创板按上游写成股）。 */
export function fakeDay(security: FakeSecurity, date: string) {
  const index = Date.parse(`${date}T00:00:00Z`) / DAY
  const close = round(security.base * (1 + 0.05 * Math.sin(index / 7)))
  const prevClose = round(security.base * (1 + 0.05 * Math.sin((index - 1) / 7)))
  const open = round((close + prevClose) / 2)
  const hands = 10_000 + (index % 13) * 100
  return {
    open,
    close,
    prevClose,
    high: round(Math.max(open, close) * 1.01),
    low: round(Math.min(open, close) * 0.99),
    volume: isStar(security) ? hands * 100 : hands,
    amount: round(hands * 100 * close),
  }
}

function tradingDays(from: string, to: string): string[] {
  const days: string[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY)
    if (isTradingDay(iso(at), 'cn')) days.push(iso(at))
  return days
}

/** 周、月线：把日线按周（周一起）或月归组，日期写组里最后一个交易日（上游的写法）。 */
function group(security: FakeSecurity, days: readonly string[], unit: string) {
  const keyOf = (date: string) => {
    if (unit === 'day') return date
    if (unit === 'month') return date.slice(0, 7)
    const at = Date.parse(`${date}T00:00:00Z`)
    return iso(at - ((new Date(at).getUTCDay() + 6) % 7) * DAY)
  }
  const groups = new Map<string, string[]>()
  for (const date of days) groups.set(keyOf(date), [...(groups.get(keyOf(date)) ?? []), date])
  return [...groups.values()].map((dates) => {
    const bars = dates.map((date) => fakeDay(security, date))
    return {
      date: dates.at(-1)!,
      open: bars[0].open,
      close: bars.at(-1)!.close,
      high: Math.max(...bars.map((bar) => bar.high)),
      low: Math.min(...bars.map((bar) => bar.low)),
      volume: bars.reduce((sum, bar) => sum + bar.volume, 0),
      amount: bars.reduce((sum, bar) => sum + bar.amount, 0),
    }
  })
}

/** 一个交易日里 minutes 分钟线的结束时刻（北京时间 HH:MM）：上午 09:30 起、下午 13:00 起，各 120 分钟。 */
function minuteEnds(minutes: number): string[] {
  const ends: string[] = []
  for (const start of [9 * 60 + 30, 13 * 60])
    for (let k = minutes; k <= 120; k += minutes) {
      const at = start + k
      ends.push(`${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`)
    }
  return ends
}

/** 一天的盘后包：每个市场一对 .cod / .md1（布局见 exchanges/ashare/tdx-package.ts）；without 里的市场不放文件。 */
export function fakePackage(ymd: string, without: readonly string[] = []): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  for (const prefix of ['sh', 'sz', 'bj'] as const) {
    if (without.includes(prefix)) continue
    const securities = FAKE_SECURITIES.filter((item) => item.prefix === prefix)
    const cod = new Uint8Array(150 * securities.length)
    const md1 = new Uint8Array(512 * securities.length)
    const blocks = new DataView(md1.buffer)
    securities.forEach((security, index) => {
      const seq = securities.length - 1 - index
      cod.set(Buffer.from(security.code, 'ascii'), index * 150)
      new DataView(cod.buffer).setUint16(index * 150 + 32, seq, true)
      cod.set(Buffer.from(security.gbk, 'hex'), index * 150 + 40)
      if (security.dark) return
      const day = fakeDay(security, `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`)
      const at = seq * 512
      for (const [offset, value] of [
        [4, day.prevClose],
        [12, day.open],
        [20, day.high],
        [28, day.low],
        [36, day.close],
        [72, day.amount],
      ] as const)
        blocks.setFloat64(at + offset, value, true)
      blocks.setBigUint64(at + 56, BigInt(isStar(security) ? day.volume : day.volume * 100), true)
    })
    files[`${prefix}${ymd.slice(2)}.cod`] = cod
    files[`${prefix}${ymd.slice(2)}.md1`] = md1
  }
  return zipSync(files)
}

/**
 * 东方财富全市场盘口异动（push2ex 的 getAllStockChanges）：按请求的类型码（type，逗号分隔）筛几条写死的异动，字段照 changes.ts 文件头
 * （tm 是 HHMMSS，i 是逗号分隔的相关信息，异动类是「不明的数、价格、涨跌幅（比例）」）。照真上游带一条深市 B 股（200488），A 股的数据集要跳过它。
 * 只有一页：服务按「这一页不满」停止翻页。
 */
function fakeChanges(query: URLSearchParams): unknown {
  const all = [
    { tm: 101500, c: '600519', m: 1, n: 'Fake 600519', t: 8201, i: '0.031000,1701.00,0.031000' },
    { tm: 100200, c: '300750', m: 0, n: 'Fake 300750', t: 8202, i: '0.012000,252.00,0.012000' },
    { tm: 100000, c: '200488', m: 0, n: 'Fake B 200488', t: 8201, i: '0.040000,2.60,0.040000' },
    { tm: 103000, c: '000004', m: 0, n: '*ST Fake 000004', t: 8204, i: '-0.021000,7.44,-0.021000' },
    { tm: 104500, c: '688981', m: 1, n: 'Fake 688981', t: 8203, i: '-0.035000,82.00,-0.035000' },
    // 涨跌停类：4 封涨停板（价格、?、?、涨跌幅）、32 打开跌停板（价格、涨跌幅），列的含义见 changes.ts 的 SEAL_COLUMNS、OPEN_COLUMNS
    { tm: 102500, c: '600519', m: 1, n: 'Fake 600519', t: 4, i: '1870.00,0,0,0.100000' },
    { tm: 103500, c: '000004', m: 0, n: '*ST Fake 000004', t: 32, i: '6.80,-0.080000' },
  ]
  const types = new Set((query.get('type') ?? '').split(',').map(Number))
  const rows = all.filter((row) => types.has(row.t))
  if (Number(query.get('pageindex') ?? 0) > 0 || rows.length === 0) return { rc: 0, data: null }
  return { rc: 0, data: { tc: rows.length, allstock: rows } }
}

/** publishAt：当天的盘后包北京时间几点（分钟）发布，默认 17:00。 */
/**
 * 东方财富涨停四池（push2ex）的一天：几只假证券各放进一个池，字段照 #447 调研笔记第 3 节（价格 × 1000，时间 HHMMSS），数是写死的，不是行情；名字用英文占位（新代码不写中文字面量，决策记录 0034）。
 * 池子按路径名认：getTopicZTPool / getTopicZBPool / getTopicDTPool / getYesterdayZTPool。
 */
export function fakePools(path: string): Record<string, unknown>[] {
  const common = (code: string, name: string, price: number, change: number) => ({
    c: code,
    m: code.startsWith('6') ? 1 : 0,
    n: name,
    p: Math.round(price * 1000),
    zdp: change,
    amount: 1_234_567_890,
    ltsz: 98_765_432_100,
    tshare: 123_456_789_000,
    hs: 3.21,
    hybk: 'Sample industry',
  })
  if (path === '/getTopicZTPool')
    return [
      {
        ...common('600519', 'Fake 600519', 1650, 10),
        lbc: 2,
        fbt: 93_000,
        lbt: 101_502,
        fund: 500_000_000,
        zbc: 1,
        zttj: { days: 2, ct: 2 },
      },
      {
        ...common('300750', 'Fake 300750', 300, 20),
        lbc: 1,
        fbt: 92_500,
        lbt: 92_500,
        fund: 80_000_000,
        zbc: 0,
        zttj: { days: 1, ct: 1 },
      },
    ]
  if (path === '/getTopicZBPool')
    return [{ ...common('688981', 'Fake 688981', 85, 12.5), ztp: 96_000, fbt: 100_000, zbc: 3, zf: 15.2, zs: -0.8 }]
  if (path === '/getTopicDTPool')
    return [{ ...common('000004', '*ST Fake 000004', 7.6, -5), days: 2, lbt: 140_501, fund: 3_000_000, oc: 0 }]
  if (path === '/getYesterdayZTPool')
    return [
      {
        ...common('920992', 'Fake 920992', 26, 30),
        ztp: 26_000,
        ylbc: 1,
        yfbt: 145_701,
        zf: 8,
        zs: 0.2,
        zttj: { days: 1, ct: 1 },
      },
    ]
  return []
}

/** 腾讯板块排行（getRank）：概念、行业各三个假板块，字段照 2026-12-26 的真实响应（数都是文字，总市值是亿元，zgb 是上涨家数/成分数）；BK0004 是属性类，连接器要剔掉。 */
export function fakeBoards(type: string): Record<string, unknown>[] {
  const board = (code: string, change: number, leader: [string, string] | null, name = `Fake board ${code}`) => ({
    code,
    name,
    zxj: (1000 + change * 10).toFixed(2),
    zdf: change.toFixed(2),
    zd: (change * 10).toFixed(2),
    zsz: '10000.00',
    hsl: '1.50',
    zgb: '30/41',
    lzg: leader ? { code: leader[0], name: leader[1], zdf: '10.00' } : { code: '', name: '', zdf: '' },
  })
  return type === 'gn'
    ? [
        board('pt02GN0002', 3.2, ['sz300750', 'Fake 300750']),
        board('pt02GN0004', 2.4, ['sh600519', 'Fake 600519'], 'MSCI'),
        board('pt02GN0001', 1.5, ['sh600519', 'Fake 600519']),
        board('pt02GN0003', -0.4, null),
      ]
    : [
        board('pt01800003', 2.1, ['bj920992', 'Fake 920992']),
        board('pt01800002', 0.8, ['sh600519', 'Fake 600519']),
        board('pt01800001', -1.2, ['sh688981', 'Fake 688981']),
      ]
}

/** 腾讯板块的成分（getBoardRankList）：pt02GN0001 有两只，别的编号回空名单（真上游不认识的编号也这样）。 */
export function fakeBoardMembers(code: string): Record<string, unknown>[] {
  if (code !== 'pt02GN0001') return []
  const member = (symbol: string, change: string) => ({ code: symbol, name: symbol, zdf: change, turnover: '316658' })
  return [member('sh600519', '10.00'), member('sh688981', '-1.20')]
}

/** 东方财富涨跌分布（getTopicZDFenBu）：k ∈ [−11, 11] 的单键字典，数是写死的。 */
export const FAKE_FENBU: Record<string, number>[] = Array.from({ length: 23 }, (_, index) => ({
  [String(index - 11)]: 10 + index,
}))

/** 假证券的名字（从 GBK 字节解，假上游的文件不放中文字面量）。 */
const nameOf = (security: FakeSecurity) => new TextDecoder('gbk').decode(Buffer.from(security.gbk, 'hex'))

/**
 * 新浪资金流向（#1801，形状照 2026-11-12 的真实响应，见 exchanges/ashare/sina-flow.ts）：板块各三个，净流入一正一小一负；
 * 个股排行里放一只 ETF（510300，真上游也混着 ETF，连接器要把它筛掉）。涨跌幅、占比是小数，金额是元。板块名用英文占位。
 */
export function fakeMoneyflow(path: string, query: URLSearchParams): Record<string, string>[] {
  const fixed = (value: number) => value.toFixed(4)
  const [moutai, catl, etf, star] = [FAKE_SECURITIES[0], FAKE_SECURITIES[7], FAKE_SECURITIES[2], FAKE_SECURITIES[1]]
  if (path.endsWith('.ssl_bkzj_bk')) {
    const kind = query.get('fenlei') === '1' ? 'concept' : 'industry'
    const sector = (code: string, change: number, net: number, leader: FakeSecurity) => ({
      cate_type: query.get('fenlei') ?? '0',
      category: code,
      name: `Fake ${kind} ${code}`,
      avg_price: '10.0000',
      avg_changeratio: String(change),
      turnover: '100.000',
      inamount: fixed(5e9 + Math.max(net, 0)),
      outamount: fixed(5e9 - Math.min(net, 0)),
      netamount: fixed(net),
      ratioamount: String(net / 1e10),
      ts_symbol: `${leader.prefix}${leader.code}`,
      ts_name: nameOf(leader),
      ts_trade: '100.0000',
      ts_changeratio: '0.1',
    })
    return kind === 'concept'
      ? [
          sector('gn_fake1', 0.021, 1.2e9, catl),
          sector('gn_fake2', -0.004, 3e7, star),
          sector('gn_fake3', -0.015, -8e8, moutai),
        ]
      : [
          sector('new_fake1', 0.012, 2.5e9, moutai),
          sector('new_fake2', 0.003, 1e8, catl),
          sector('new_fake3', -0.02, -1.5e9, star),
        ]
  }
  const stock = (security: FakeSecurity, net: number) => ({
    symbol: `${security.prefix}${security.code}`,
    name: nameOf(security),
    trade: String(security.base),
    changeratio: String(net > 0 ? 0.05 : -0.03),
    turnover: '100.00',
    amount: fixed(1e10),
    inamount: fixed(5e9 + net / 2),
    outamount: fixed(5e9 - net / 2),
    netamount: fixed(net),
    ratioamount: String(net / 1e10),
    r0_in: fixed(4e9 + net / 2),
    r0_out: fixed(4e9 - net / 2),
    r0_net: fixed(net * 0.9),
    r0_ratio: String((net * 0.9) / 1e10),
  })
  const rows = [stock(moutai, 9e8), stock(etf, 5e8), stock(catl, 3e8), stock(star, -6e8)]
  return query.get('asc') === '1' ? rows.reverse() : rows
}

/** 新浪板块成分（#2167）：fake 板块里放茅台、宁德时代、中芯国际三只；别的板块或第二页回 []。数值是确定的，不是真实行情。 */
export function fakeMembers(node: string, page: number): Record<string, unknown>[] {
  if (!/^(new|gn)_fake\d$/.test(node) || page !== 1) return []
  const rows: [FakeSecurity, number][] = [
    [FAKE_SECURITIES[0], 10],
    [FAKE_SECURITIES[7], 2.5],
    [FAKE_SECURITIES[1], -1.5],
  ]
  return rows.map(([security, change]) => ({
    symbol: `${security.prefix}${security.code}`,
    code: security.code,
    name: nameOf(security),
    trade: security.base.toFixed(3),
    pricechange: 1,
    changepercent: change,
    amount: 1e9,
    volume: 1e7,
    ticktime: '15:00:00',
    mktcap: 1e7,
    nmc: 5e6,
    turnoverratio: 1.5,
  }))
}

/**
 * 同花顺热榜（#1801，形状照 2026-11-12 的真实响应，见 exchanges/ashare/ths-hot.ts）：人气榜三只、飙升榜两只；标签、概念用英文占位。
 */
export function fakeHotList(listType: string) {
  const row = (order: number, security: FakeSecurity, change: number, rate: string, tag?: string) => ({
    market: security.prefix === 'sh' ? 17 : 33,
    code: security.code,
    name: nameOf(security),
    rate,
    rise_and_fall: change,
    hot_rank_chg: order === 1 ? 0 : 2,
    topic: null,
    tag: { concept_tag: ['Fake concept X', 'Fake concept Y'], ...(tag ? { popularity_tag: tag } : {}) },
    order,
    analyse: 'Upstream commentary that the connector drops',
  })
  const stock_list =
    listType === 'skyrocket'
      ? [row(1, FAKE_SECURITIES[1], -1.5, '31.9'), row(2, FAKE_SECURITIES[0], 0.4, '12.0')]
      : [
          row(1, FAKE_SECURITIES[7], 10.0, '1056047.0', '2 days 2 boards'),
          row(2, FAKE_SECURITIES[0], 2.5, '881000.0'),
          row(3, FAKE_SECURITIES[1], -3.1, '640000.0', 'On the list'),
        ]
  return { status_code: 0, status_msg: 'success', data: { stock_list } }
}

/** 东方财富三个综指的涨跌家数（ulist.np）。 */
export const FAKE_ULIST = [
  { f12: '000001', f104: 1200, f105: 900, f106: 60, f6: 500_000_000_000 },
  { f12: '399106', f104: 1500, f105: 1200, f106: 80, f6: 700_000_000_000 },
  { f12: '899050', f104: 150, f105: 100, f106: 10, f6: 20_000_000_000 },
]

/** 假上游里一个国内期货品种的基准价（代码各字符的编码和加 1000，各品种互不相同又稳定）；昨结算就是它。 */
export const fakeFutureBase = (symbol: string): number =>
  1000 + `nf_${symbol}`.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0)

export type FakeAshareOptions = {
  listings?: readonly { code: string; date: string; name: string }[]
  now?: () => number
  publishAt?: number
  /** 行情快照里漏掉这些代码（照腾讯对不认识的代码的回法）。 */
  missingQuotes?: readonly string[]
  /** 行情快照里这些代码的涨跌停价（第 47、48 位）留空：腾讯哪类票会这样没实测到，测的是留空时回到规则表。 */
  blankLimits?: readonly string[]
  /**
   * 分钟线往回有几个交易日（含今天）：默认 FAKE_MINUTE_DAYS。腾讯只回最近的 320 根，东方财富回这几天里 beg / end / lmt 圈住的。
   */
  minuteDays?: number
  /** 这几天（'YYYY-MM-DD'）的分钟线少最后一根（上游残缺），两家都一样。 */
  partialMinuteDays?: readonly string[]
}

/**
 * 假上游的分钟线往回几个交易日：31 天，照东方财富 5 分钟线的实测深度（eastmoney.ts 的注释：2026-10-23 beg=0 回 1488 根 5 分钟线，1488 / 48 = 31 天）。
 * 别的周期真上游有多深没测到（待核对），假上游一律按这个天数。
 */
export const FAKE_MINUTE_DAYS = 31

export type FakeAshare = {
  endpoints: AshareEndpoints
  /** 收到的请求（路径加查询串），按先后。 */
  requests: string[]
  /** 之后这一家上游的请求一律回这个状态（null 恢复）。 */
  fail(
    upstream:
      | 'tencent'
      | 'qt'
      | 'eastmoney'
      | 'emtopic'
      | 'emdc'
      | 'txboards'
      | 'txboardk'
      | 'emulist'
      | 'tdx'
      | 'sina'
      | 'ths'
      | 'sinamf'
      | 'sinamem'
      | 'thshot'
      | 'emnews'
      | 'jin10'
      | 'cls'
      | 'sinaq'
      | 'sina-kline'
      | 'cffex'
      | 'cninfo',
    status: number | null,
  ): void
  close(): Promise<void>
}

export async function startFakeAshare(options: FakeAshareOptions = {}): Promise<FakeAshare> {
  const now = options.now ?? Date.now
  const failing = new Map<string, number>()
  const requests: string[] = []

  /** 现在（北京时间）是哪天、几点（分钟）。 */
  const local = () => {
    const at = now() + BEIJING
    const date = new Date(at)
    return { date: iso(at), clock: date.getUTCHours() * 60 + date.getUTCMinutes() }
  }
  /** 日线到哪天为止：今天开盘了算今天（盘中那根），不然是上一个交易日。 */
  const lastDay = (opensAt: number) => {
    const { date, clock } = local()
    const days = tradingDays(iso(Date.parse(`${date}T00:00:00Z`) - 20 * DAY), date)
    return days.at(-1) === date && clock < opensAt ? days.at(-2)! : days.at(-1)!
  }

  function dailyRows(security: FakeSecurity, unit: string, from: string, to: string, count: number) {
    const end = to && to < lastDay(9 * 60 + 30) ? to : lastDay(9 * 60 + 30)
    const start =
      from || iso(Date.parse(`${end}T00:00:00Z`) - (count * (unit === 'day' ? 2 : unit === 'week' ? 8 : 32) + 40) * DAY)
    return group(security, tradingDays(start, end), unit).slice(-count)
  }

  /** 分钟线：最近 minuteDays 个交易日（今天只到现在），升序。价格在每天的开盘价与收盘价之间线性走。 */
  function minuteRows(security: FakeSecurity, minutes: number) {
    const last = lastDay(9 * 60 + 31)
    const { date: today, clock } = local()
    const count = options.minuteDays ?? FAKE_MINUTE_DAYS
    const days = tradingDays(iso(Date.parse(`${last}T00:00:00Z`) - (count * 2 + 20) * DAY), last).slice(-count)
    return days.flatMap((date) => {
      const day = fakeDay(security, date)
      const ends = minuteEnds(minutes).filter(
        (end) => date !== today || Number(end.slice(0, 2)) * 60 + Number(end.slice(3)) <= clock,
      )
      return (options.partialMinuteDays?.includes(date) ? ends.slice(0, -1) : ends).map((end, index) => {
        const close = round(day.open + ((day.close - day.open) * (index + 1)) / (240 / minutes))
        return {
          stamp: `${date.replaceAll('-', '')}${end.replace(':', '')}`,
          local: `${date} ${end}`,
          close,
          volume: 100 * minutes,
        }
      })
    })
  }

  function tencent(path: string, param: string) {
    const [symbol, period, from, to, count] = param.split(',')
    const security = find(symbol)
    if (!security) return { code: 0, msg: 'param error', data: {} }
    if (path.endsWith('/mkline')) {
      const minutes = Number(period.slice(1))
      const rows = minuteRows(security, minutes).slice(-Number(param.split(',')[3]))
      return {
        code: 0,
        data: {
          [symbol]: {
            [period]: rows.map((row) => [
              row.stamp,
              row.close,
              row.close,
              row.close,
              row.close,
              row.volume,
              {},
              '0.01',
            ]),
          },
        },
      }
    }
    const rows = security.prefix === 'bj' ? [] : dailyRows(security, period, from, to, Number(count))
    return {
      code: 0,
      msg: '',
      data: {
        [symbol]: { [period]: rows.map((row) => [row.date, row.open, row.close, row.high, row.low, row.volume]) },
      },
    }
  }

  /**
   * 腾讯分时（appstock/app/day/query，#1801，形状照 2026-11-12 的真实响应，见 exchanges/ashare/tencent.ts 的 parseDays）：
   * 最近两个交易日，新的在前；今天开盘了只到此刻。每点「HHMM 价 累计量 累计额」，价从开盘线性走到收盘，累计额每分钟加一个定数
   * （昨天每分钟少两成，看得出今天放量）。不在假证券里的指数（创业板指、科创 50、深证综指）按代码算一个基数，同样确定。
   */
  function tencentDays(symbol: string) {
    const security = find(symbol) ?? {
      prefix: symbol.slice(0, 2) as FakeSecurity['prefix'],
      code: symbol.slice(2),
      gbk: Buffer.from(`Fake ${symbol.slice(2)}`).toString('hex'),
      base: 1000 + (Number(symbol.slice(2)) % 997),
    }
    const today = lastDay(9 * 60 + 30)
    const { date, clock } = local()
    const before = tradingDays(iso(Date.parse(`${today}T00:00:00Z`) - 20 * DAY), today).at(-2)!
    const clocks = ['09:30', ...minuteEnds(1)]
    const points = (day: string, perMinute: number) => {
      const bar = fakeDay(security, day)
      return clocks
        .filter((at) => day !== date || Number(at.slice(0, 2)) * 60 + Number(at.slice(3)) <= clock)
        .map((at, index) => {
          const price = round(bar.open + ((bar.close - bar.open) * index) / (clocks.length - 1))
          return `${at.replace(':', '')} ${price} ${(index + 1) * 1000} ${(index + 1) * perMinute}`
        })
    }
    const day = (ymd: string, perMinute: number) => ({
      date: ymd.replaceAll('-', ''),
      data: points(ymd, perMinute),
      prec: String(fakeDay(security, ymd).prevClose),
    })
    return {
      code: 0,
      msg: '',
      data: {
        [symbol]: {
          data: [day(today, 1e9), day(before, 8e8)],
          qt: { [symbol]: ['1', nameOf(security), security.code] },
        },
      },
    }
  }

  /**
   * 东方财富 7×24 快讯（#1801，形状照 2026-11-12 的真实响应，见 exchanges/ashare/news.ts）：三条，最新的是此刻前一分钟；
   * 第二条标红、关联茅台和一个板块（板块不进 symbols）。正文开头照上游把标题用【】再写一遍。标题、正文用英文占位，【】用 GBK 字节解。
   */
  function fastNews() {
    const [open, close] = new TextDecoder('gbk').decode(Buffer.from('a1bea1bf', 'hex'))
    const stamp = (minutesAgo: number) =>
      new Date(now() + BEIJING - minutesAgo * 60_000).toISOString().slice(0, 19).replace('T', ' ')
    const item = (index: number, minutesAgo: number, red: boolean, stocks: string[]) => ({
      summary: `${open}Fake headline ${index}${close}Fake body text ${index}.`,
      code: `2026111200000${index}`,
      titleColor: red ? 1 : 0,
      realSort: String(index),
      showTime: stamp(minutesAgo),
      title: `Fake headline ${index}`,
      share: 0,
      pinglun_Num: 0,
      stockList: stocks,
      image: [],
    })
    return {
      req_trace: '1',
      code: '1',
      message: 'success',
      data: {
        sortEnd: '1',
        index: 1,
        total: 3,
        size: 3,
        fastNewsList: [item(3, 1, false, []), item(2, 5, true, ['1.600519', '90.BK0800']), item(1, 30, false, [])],
      },
    }
  }

  /** 金十快讯：headline 2 比东方财富早 1 分钟报；另有一条会员内容、一条英文版。形状照 2026-12-26 的真实响应（exchanges/ashare/jin10.ts）。 */
  function jin10News(): string {
    const item = (index: number, minutesAgo: number, channel: number[], data: Record<string, unknown>) => ({
      id: `2026111200000${index}`,
      time: new Date(now() + BEIJING - minutesAgo * 60_000).toISOString().slice(0, 19).replace('T', ' '),
      type: 0,
      important: 0,
      channel,
      data: { title: '', ...data },
    })
    const list = [
      item(4, 2, [1], { content: '', lock: true }),
      item(5, 3, [5], { content: 'English edition.' }),
      item(2, 6, [1, 3], { content: '<b>Fake headline 2</b>' }),
    ]
    return `var newest = ${JSON.stringify(list)};`
  }

  /** 财联社电报：一条独有的（挂了股票与题材）、一条广告。签名不对照上游回 errno 10012。 */
  function clsNews(query: URLSearchParams) {
    const sign = query.get('sign')
    if (sign !== 'd41556984a26bb242d388ce81c66a176') return { errno: '10012', msg: 'bad sign' }
    const item = (id: number, minutesAgo: number, ad: number) => ({
      id,
      ctime: Math.floor((now() - minutesAgo * 60_000) / 1000),
      title: `Fake telegraph ${id}`,
      content: `Fake telegraph body ${id}.`,
      level: 'B',
      is_ad: ad,
      subjects: [{ subject_name: 'Fake theme' }],
      stock_list: [{ StockID: 'sh600519', name: 'Fake' }],
    })
    return { errno: 0, msg: '', data: { roll_data: [item(9, 10, 0), item(8, 11, 1)] } }
  }

  /** 新浪的 K 线：量是股，没有的代码回 null，只给最近 datalen 根。 */
  function sinaBars(query: URLSearchParams) {
    const security = find(query.get('symbol') ?? '')
    if (!security) return null
    const scale = Number(query.get('scale'))
    const count = Number(query.get('datalen'))
    if (scale === 240)
      return dailyRows(security, 'day', '', '', count).map((row) => ({
        day: row.date,
        open: String(row.open),
        high: String(row.high),
        low: String(row.low),
        close: String(row.close),
        volume: String(Number(row.volume) * 100),
      }))
    return minuteRows(security, scale)
      .slice(-count)
      .map((row) => ({
        day: `${row.local}:00`,
        open: String(row.close),
        high: String(row.close),
        low: String(row.close),
        close: String(row.close),
        volume: String(Number(row.volume) * 100),
      }))
  }

  function eastmoney(query: URLSearchParams) {
    const [market, code] = (query.get('secid') ?? '').split('.')
    const security = FAKE_SECURITIES.find(
      (item) => item.code === code && (market === '1' ? item.prefix === 'sh' : item.prefix !== 'sh'),
    )
    if (!security) return { rc: 0, data: null }
    const klt = Number(query.get('klt'))
    const limit = Number(query.get('lmt'))
    const unit = klt === 101 ? 'day' : klt === 102 ? 'week' : klt === 103 ? 'month' : null
    const begin = query.get('beg') ?? '0'
    const within = (date: string) =>
      date.replaceAll('-', '') >= begin && date.replaceAll('-', '') <= (query.get('end') ?? '20500101')
    const lines = unit
      ? dailyRows(security, unit, '', '', 5000)
          .filter((row) => within(row.date))
          .map((row) => `${row.date},${row.open},${row.close},${row.high},${row.low},${row.volume},${row.amount}`)
      : minuteRows(security, klt)
          .filter((row) => within(row.local.slice(0, 10)))
          .map((row) => `${row.local},${row.close},${row.close},${row.close},${row.close},${row.volume},0`)
    // 照真东方财富：beg=0 时不管 lmt，回全部。
    return { rc: 0, data: { code, market: Number(market), klines: begin === '0' ? lines : lines.slice(-limit) } }
  }

  function quotes(list: string): Buffer {
    const parts: Buffer[] = []
    for (const symbol of list.split(',')) {
      const overseas = overseasQuote(symbol)
      if (overseas) {
        parts.push(Buffer.from(overseas))
        continue
      }
      if (symbol.startsWith('pt')) {
        // 板块的行情：连接器只读里面的时刻（第 30 个字段）。
        const fields: string[] = Array.from({ length: 40 }, () => '')
        fields[30] = `${lastDay(9 * 60 + 15).replaceAll('-', '')}150300`
        parts.push(Buffer.from(`v_${symbol}="${fields.join('~')}";\n`))
        continue
      }
      const security = find(symbol)
      if (!security || options.missingQuotes?.includes(security.code)) {
        parts.push(Buffer.from(`v_pv_none_match="1";\n`))
        continue
      }
      const day = fakeDay(security, lastDay(9 * 60 + 15))
      const fields: string[] = Array.from({ length: 50 }, () => '')
      fields[0] = '1'
      fields[2] = security.code
      fields[3] = String(day.close)
      fields[4] = String(day.prevClose)
      fields[5] = String(day.open)
      fields[30] = `${local().date.replaceAll('-', '')}150003`
      fields[32] = String(round((day.close / day.prevClose - 1) * 100))
      fields[33] = String(day.high)
      fields[34] = String(day.low)
      fields[35] = `${day.close}/${day.volume}/${day.amount}`
      fields[36] = String(day.volume)
      fields[37] = String(round(day.amount / 10_000, 4))
      fields[38] = '0.5'
      fields[44] = String(round((security.base * 1_000_000) / 100_000_000))
      fields[45] = String(round((security.base * 2_000_000) / 100_000_000))
      fields[49] = '1.2'
      if (!options.blankLimits?.includes(security.code)) {
        fields[47] = String(round(day.prevClose * 1.1))
        fields[48] = String(round(day.prevClose * 0.9))
      }
      parts.push(
        Buffer.from(`v_${symbol}="${fields[0]}~`),
        Buffer.from(security.gbk, 'hex'),
        Buffer.from(`~${fields.slice(2).join('~')}";\n`),
      )
    }
    return Buffer.concat(parts)
  }

  /**
   * 腾讯美股（us）、港股（hk）的行情（#2166，形状照 2026-11-20 的真实响应，见
   * exchanges/ashare/global-quotes.ts）：1 名称、3 现价、4 昨收、30 报价时间、31 涨跌额、32 涨跌幅。
   * 美股的报价时间是美东时间、港股是 YYYY/MM/DD HH:MM:SS（A 股指数走下面原有的 A 股快照）。名字用英文占位。hkHSCEI 不认识（照真上游：回 v_pv_none_match）。
   */
  function overseasQuote(code: string): string | null {
    const known: Record<string, [name: string, last: number, prev: number, stamp: string]> = {
      usDJI: ['Fake Dow Jones', 46247.29, 45947.32, '2026-11-19 16:59:13'],
      usIXIC: ['Fake Nasdaq', 22484.07, 22384.7, '2026-11-19 17:15:59'],
      usINX: ['Fake S&P 500', 6643.7, 6604.72, '2026-11-19 16:59:18'],
      hkHSI: ['Fake Hang Seng', 22841.62, 23294.75, '2026/11/19 18:31:05'],
      hkHSTECH: ['Fake Hang Seng TECH', 3649.14, 3736.33, '2026/11/19 16:08:30'],
    }
    if (code === 'hkHSCEI') return 'v_pv_none_match="1";\n'
    const item = known[code]
    if (!item) return null
    const [name, last, prev, stamp] = item
    const fields: string[] = Array.from({ length: 40 }, () => '')
    fields[0] = '200'
    fields[1] = name
    fields[2] = code
    fields[3] = String(last)
    fields[4] = String(prev)
    fields[30] = stamp
    fields[31] = String(round(last - prev))
    fields[32] = String(round(((last - prev) / prev) * 100))
    return `v_${code}="${fields.join('~')}";\n`
  }

  /**
   * 新浪行情（hq.sinajs.cn，#2166，形状照 2026-11-20 的真实响应）：znb_ 全球指数（名称、现价、涨跌额、涨跌幅、…、日期、时间）、
   * hf_ 外盘期货（现价、…、时间、昨结算、…、日期、名称）、nf_ 国内期货主连（名称、时间、…、现价、…、昨结算、…、持仓、成交量、交易所、…、日期）。
   * znb_SMI 只有前 6 项（真上游就是这样：没有日期时间）；znb_KOSPI 空串（真上游对没有的代码也回空串）仅当 emptyKospi 时。
   */
  function sinaQuotes(codes: string[]): string {
    const day = local().date
    return codes
      .map((code) => {
        let value = ''
        if (code === 'znb_SMI') value = 'Fake SMI,11929.80,54.00,0.45,9/26/2025,1758859200'
        else if (code.startsWith('znb_') && code !== 'znb_UNKNOWN')
          value = `Fake ${code.slice(4)},1000.5000,10.50,1.06,,,${day},08:59:25,990.0,990.0,1010.0,980.0,0`
        else if (code.startsWith('hf_'))
          value = `100.5,,100.4,100.6,101.0,99.8,08:59:05,100.0,100.2,0,1,1,${day},Fake ${code.slice(3)},0`
        else if (code.startsWith('nf_')) {
          const base = fakeFutureBase(code.slice(3))
          value = `Fake ${code.slice(3)},085900,${base},${base + 20},${base - 20},0.000,${base + 4},${base + 5},${base + 5},0.000,${base},387,219,1596313.000,719778,SH,Fake,${day},1,,,,,,,,,,,,,,,,,,,,,`
        }
        return `var hq_str_${code}="${value}";\n`
      })
      .join('')
  }

  /** 新浪国内期货日线：[[日期, 开, 高, 低, 收, 量], …]，从早到晚，到今天之前的上一个交易日为止（共 12 个交易日），收盘价每天加 1。 */
  function futuresKline(symbol: string) {
    const base = fakeFutureBase(symbol)
    const end = lastDay(9 * 60)
    const days = tradingDays(iso(Date.parse(`${end}T00:00:00Z`) - 30 * DAY), end).slice(-12)
    return days.map((date, index) => [
      date,
      String(base),
      String(base + 10),
      String(base - 10),
      String(base - 12 + index),
      '1000',
    ])
  }

  /** 中金所会员持仓 CSV（GBK，ASCII 就是合法的 GBK）：两个合约各 3 个名次；当天 15:30 之前、非交易日回一个 HTML 页（真上游是 302 跳到错误页）。 */
  function cffexCsv(pathname: string): { body: string; type: string } {
    const match = /\/(\d{4})(\d{2})\/(\d{2})\/(IF|IH|IC|IM)_1\.csv$/.exec(pathname)
    const date = match ? `${match[1]}-${match[2]}-${match[3]}` : ''
    if (!match || date > lastDay(15 * 60 + 30) || !isTradingDay(date, 'cn'))
      return { body: '<html>error</html>', type: 'text/html' }
    const ymd = date.replaceAll('-', '')
    const lines = [
      'trade day,contract,rank,volume rank,,,long rank,,,short rank,,',
      ',,,member,volume,change,member,long,change,member,short,change',
    ]
    for (const contract of [`${match[4]}2611`, `${match[4]}2612`])
      for (const rank of [1, 2, 3])
        lines.push(
          `${ymd},${contract},${rank},Fake member ${rank},${1000 * (4 - rank)},${rank % 2 ? -50 : 50},Fake member ${rank},${900 * (4 - rank)},${rank % 2 ? 30 : -30},Fake member ${(rank % 3) + 1},${800 * (4 - rank)},${rank % 2 ? -20 : 20}`,
        )
    return { body: `${lines.join('\r\n')}\r\n`, type: 'text/csv' }
  }

  /**
   * 巨潮资讯公告（POST，#2166，形状照 2026-11-20 的真实响应，见 exchanges/ashare/cninfo.ts）：一页 30 条，共 40 条，新的在前，每 20 分钟一条；
   * 股权变动类（category_gqbd_szsh）里是前 12 条，其中偶数条的标题带「增持」或「减持」。标题用英文占位加那两个关键词（码点拼，不放中文字面量）。
   */
  function cninfoPage(form: URLSearchParams) {
    const hold = String.fromCodePoint(0x589e, 0x6301)
    const cut = String.fromCodePoint(0x51cf, 0x6301)
    const all = Array.from({ length: 40 }, (_, index) => ({
      index,
      title: index % 2 === 0 ? `Fake notice ${index} ${index % 4 === 0 ? hold : cut}` : `Fake notice ${index}`,
    }))
    const pool = form.get('category')?.startsWith('category_gqbd') ? all.slice(0, 12) : all
    const size = Number(form.get('pageSize') ?? 30)
    const pageNum = Number(form.get('pageNum') ?? 1)
    const slice = pool.slice((pageNum - 1) * size, pageNum * size)
    return {
      classifiedAnnouncements: null,
      totalSecurities: 0,
      totalAnnouncement: pool.length,
      totalRecordNum: pool.length,
      hasMore: pageNum * size < pool.length,
      announcements: slice.length
        ? slice.map(({ index, title }) => ({
            id: null,
            secCode: index % 2 ? '600519' : '300750',
            secName: index % 2 ? 'Fake Moutai' : 'Fake CATL',
            announcementId: String(1225680000 + index),
            announcementTitle: title,
            announcementTime: now() - (index + 1) * 20 * 60_000,
            adjunctUrl: `finalpage/2026-11-19/${1225680000 + index}.PDF`,
            adjunctType: 'PDF',
            announcementType: '01010503||010112||010115||011501',
          }))
        : null,
    }
  }

  /**
   * 照同花顺涨停揭秘（2026-10-23 核对的形状）：data.date 是请求的那天（不带是最近的交易日），休市日 0 行；
   * 封板时间是字符串的 Unix 秒，没开过板的 open_num 是 null；按 page、limit 分页，page.count 是总页数。茅台一字板、宁德换手板。
   * 原因、板型这些文字真上游是中文，这里写英文占位（假上游的文件不放中文字面量，决策记录 0034）；名字照别处从 GBK 字节解。
   */
  function thsPool(query: URLSearchParams) {
    const latest = lastDay(9 * 60 + 25).replaceAll('-', '')
    const ymd = query.get('date') || latest
    const date = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`
    const sealed = (hh: number, mm: number) =>
      String((Date.parse(`${date}T00:00:00Z`) - BEIJING + (hh * 60 + mm) * 60_000) / 1000)
    const all =
      ymd <= latest && isTradingDay(date, 'cn')
        ? [
            {
              code: '600519',
              name: new TextDecoder('gbk').decode(Buffer.from(FAKE_SECURITIES[0].gbk, 'hex')),
              latest: round(fakeDay(FAKE_SECURITIES[0], date).prevClose * 1.1),
              change_rate: 10.0,
              reason_type: 'Liquor+Price hike',
              limit_up_type: 'one-price',
              high_days: '2/2',
              first_limit_up_time: sealed(9, 25),
              last_limit_up_time: sealed(9, 25),
              open_num: null,
              order_volume: 10000.0,
              order_amount: 1.5e7,
              turnover_rate: 0.3,
              limit_up_suc_rate: 0.75,
              market_type: 'HS',
            },
            {
              code: '300750',
              name: new TextDecoder('gbk').decode(Buffer.from(FAKE_SECURITIES[7].gbk, 'hex')),
              latest: round(fakeDay(FAKE_SECURITIES[7], date).prevClose * 1.2),
              change_rate: 20.0,
              reason_type: 'Solid-state battery+Q3 growth',
              limit_up_type: 'turnover',
              high_days: 'first',
              first_limit_up_time: sealed(10, 1),
              last_limit_up_time: sealed(14, 30),
              open_num: 2,
              order_volume: 5000.0,
              order_amount: 1.2e6,
              turnover_rate: 4.5,
              limit_up_suc_rate: null,
              market_type: 'GEM',
            },
          ]
        : []
    const limit = Number(query.get('limit') ?? 200)
    const page = Number(query.get('page') ?? 1)
    const count = Math.ceil(all.length / limit)
    return {
      status_code: 0,
      status_msg: 'success',
      data: {
        page: { limit, total: all.length, count, page: all.length ? page : 0 },
        info: all.slice((page - 1) * limit, page * limit),
        date: ymd,
        msg: null,
        trade_status: { id: 'non_trading_day', name: 'non-trading day' },
      },
    }
  }

  /**
   * 东方财富 datacenter-web 的龙虎榜（#628；形状照 stock-sdk 的列名）：{code, message, result: {pages, count, data}}。过滤里的上榜日不是最近一个交易日的没有数据，
   * 照上游回 code 9201、result 为 null。日榜：茅台两条上榜原因（两行）、宁德一条；席位：茅台买入榜第一是机构专用（营业部代码 0）。原因、席位名这些文字用英文占位。
   */
  function datacenter(query: URLSearchParams) {
    if (query.get('reportName') === 'RPTA_APP_IPOAPPLY' && options.listings) {
      const data = options.listings.map(({ code, date, name }) => ({
        SECURITY_CODE: code,
        SECURITY_NAME: name,
        LISTING_DATE: date,
        ISSUE_PRICE: 15,
      }))
      return { code: 0, success: true, result: { pages: 1, count: data.length, data } }
    }
    const filter = query.get('filter') ?? ''
    const date = /TRADE_DATE[<>]?=?'(\d{4}-\d{2}-\d{2})'/.exec(filter)?.[1] ?? ''
    if (date !== lastDay(9 * 60 + 25) || !isTradingDay(date, 'cn'))
      return { code: 9201, message: 'no data', success: false, result: null }
    const stamp = `${date} 00:00:00`
    const name = query.get('reportName')
    const moutai = new TextDecoder('gbk').decode(Buffer.from(FAKE_SECURITIES[0].gbk, 'hex'))
    const catl = new TextDecoder('gbk').decode(Buffer.from(FAKE_SECURITIES[7].gbk, 'hex'))
    const daily = (code: string, label: string, reason: string, net: number) => ({
      SECURITY_CODE: code,
      SECUCODE: `${code}.${code.startsWith('6') ? 'SH' : 'SZ'}`,
      SECURITY_NAME_ABBR: label,
      TRADE_DATE: stamp,
      EXPLANATION: reason,
      CLOSE_PRICE: 100.5,
      CHANGE_RATE: 10.01,
      BILLBOARD_NET_AMT: net,
      BILLBOARD_BUY_AMT: 3e8 + net,
      BILLBOARD_SELL_AMT: 3e8,
      BILLBOARD_DEAL_AMT: 6e8 + net,
      ACCUM_AMOUNT: 2e9,
      DEAL_NET_RATIO: 4,
      DEAL_AMOUNT_RATIO: 30,
      TURNOVERRATE: 12.5,
      FREE_MARKET_CAP: 5e10,
      D1_CLOSE_ADJCHRATE: null,
      D2_CLOSE_ADJCHRATE: null,
      D5_CLOSE_ADJCHRATE: 4.2,
      D10_CLOSE_ADJCHRATE: -1.1,
    })
    const seat = (rank: number, label: string, code: string, buy: number, sell: number) => ({
      SECURITY_CODE: '600519',
      TRADE_DATE: stamp,
      RANK: rank,
      OPERATEDEPT_NAME: label,
      OPERATEDEPT_CODE: code,
      BUY_AMT_REAL: buy,
      BUY_RATIO_TOTAL: (buy / 2e9) * 100,
      SELL_AMT_REAL: sell,
      SELL_RATIO_TOTAL: (sell / 2e9) * 100,
      NET_AMT: buy - sell,
      EXPLANATION: 'Daily rise deviation above 7%',
    })
    const data =
      name === 'RPT_DAILYBILLBOARD_DETAILSNEW'
        ? [
            daily('300750', catl, 'Daily rise deviation above 7%', -5e7),
            daily('600519', moutai, 'Daily rise deviation above 7%', 8e7),
            daily('600519', moutai, 'Daily turnover rate above 20%', 8e7),
          ]
        : // 席位：按代码取一只（filter 带 "600519"），或不带代码取全天（#2663，全天只有这一只有席位）。
          name === 'RPT_BILLBOARD_DAILYDETAILSBUY' && (filter.includes('"600519"') || !filter.includes('SECURITY_CODE'))
          ? [seat(1, 'Institutional seat', '0', 5e7, 1e6), seat(2, 'Sample branch A', '90001', 3e7, 2e6)]
          : name === 'RPT_BILLBOARD_DAILYDETAILSSELL' &&
              (filter.includes('"600519"') || !filter.includes('SECURITY_CODE'))
            ? [seat(1, 'Sample branch B', '90002', 1e6, 4e7)]
            : []
    return { code: 0, message: 'ok', success: true, result: { pages: 1, count: data.length, data } }
  }

  const send = (response: ServerResponse, status: number, body: unknown, type = 'application/json') => {
    response.writeHead(status, { 'content-type': type })
    response.end(body instanceof Uint8Array ? body : typeof body === 'string' ? body : JSON.stringify(body))
  }

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(`${url.pathname}${url.search}`)
    const upstream = url.pathname.split('/')[1]
    const status = failing.get(upstream)
    if (status) return send(response, status, {})
    if (upstream === 'tencent' && url.pathname.endsWith('/day/query'))
      return send(response, 200, tencentDays(url.searchParams.get('code') ?? ''))
    if (upstream === 'tencent') return send(response, 200, tencent(url.pathname, url.searchParams.get('param') ?? ''))
    if (upstream === 'sinamf')
      return send(
        response,
        200,
        // 照真上游：中文写成 \uXXXX 转义，整段是 ASCII（也就是合法的 GBK）。
        JSON.stringify(fakeMoneyflow(url.pathname, url.searchParams)).replace(
          /[\u0080-￿]/g,
          (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
        ),
        'application/json; charset=gbk',
      )
    if (upstream === 'sinamem')
      // 新浪板块成分（形状照 2026-11-20 的真实响应，见 exchanges/ashare/board-members.ts）：中文写成 \uXXXX；
      // fake 的板块代码 new_fake1 / gn_fake1 里放三只票，别的板块代码回 []；一页最多 100 条，这里不够一页。
      return send(
        response,
        200,
        JSON.stringify(
          fakeMembers(url.searchParams.get('node') ?? '', Number(url.searchParams.get('page') ?? 1)),
        ).replace(/[\u0080-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`),
      )
    if (upstream === 'thshot') return send(response, 200, fakeHotList(url.searchParams.get('list_type') ?? ''))
    if (upstream === 'jin10') return send(response, 200, jin10News(), 'application/javascript')
    if (upstream === 'cls') return send(response, 200, clsNews(url.searchParams))
    if (upstream === 'emnews') return send(response, 200, fastNews())
    if (upstream === 'sinaq') {
      if (url.pathname === '/sinaq/kline')
        return send(response, 200, futuresKline(url.searchParams.get('symbol') ?? ''))
      const codes = decodeURIComponent(url.pathname.slice('/sinaq/list='.length)).split(',')
      return send(response, 200, sinaQuotes(codes), 'text/plain')
    }
    if (upstream === 'cffex') {
      const csv = cffexCsv(url.pathname)
      return send(response, 200, csv.body, csv.type)
    }
    if (upstream === 'cninfo') {
      let text = ''
      request.on('data', (chunk: Buffer) => (text += chunk.toString()))
      request.on('end', () => send(response, 200, cninfoPage(new URLSearchParams(text))))
      return
    }
    if (upstream === 'sina-kline') return send(response, 200, sinaBars(url.searchParams))
    if (upstream === 'eastmoney') return send(response, 200, eastmoney(url.searchParams))
    if (upstream === 'emtopic' && url.pathname === '/emtopic/getTopicZDFenBu')
      // 照上游：只有最近一个交易日的，qdate 写那一天（09:25 之前还是上一个交易日的）。
      return send(response, 200, {
        rc: 0,
        data: { qdate: Number(lastDay(9 * 60 + 25).replaceAll('-', '')), fenbu: FAKE_FENBU },
      })
    if (upstream === 'txboardk') {
      // 板块日线：到最近一个交易日为止，收盘每天按编号末位涨一点（末位大的涨得多）。
      const [code, , , , count] = (url.searchParams.get('param') ?? '').split(',')
      const end = lastDay(9 * 60 + 30)
      const dates = tradingDays(iso(Date.parse(`${end}T00:00:00Z`) - (Number(count) * 2 + 40) * DAY), end)
      const day = dates.slice(-Number(count)).map((date, index) => {
        const close = (1000 * (1 + Number(code.at(-1)) / 1000) ** index).toFixed(2)
        return [date, close, close, close, close, '0']
      })
      return send(response, 200, { code: 0, msg: '', data: { [code]: { day } } })
    }
    if (upstream === 'txboards') {
      const all = url.pathname.endsWith('/getBoardRankList')
        ? fakeBoardMembers(url.searchParams.get('board_code') ?? '')
        : fakeBoards(url.searchParams.get('board_type') ?? '')
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const rank_list = all.slice(offset, offset + Number(url.searchParams.get('count') ?? 200))
      return send(response, 200, { code: 0, msg: 'ok', data: { rank_list, offset, total: all.length } })
    }
    if (upstream === 'emulist') return send(response, 200, { rc: 0, data: { total: 3, diff: FAKE_ULIST } })
    if (upstream === 'emtopic' && url.pathname === '/emtopic/getAllStockChanges')
      return send(response, 200, fakeChanges(url.searchParams))
    if (upstream === 'emtopic') {
      // 照上游（2026-11-14 实测）：qdate 永远是最近一个交易日；池子是请求那天的，非交易日、还没到、超出保留期的回空池子。
      const asked = url.searchParams.get('date') ?? ''
      const latest = lastDay(9 * 60 + 25).replaceAll('-', '')
      const askedDay = `${asked.slice(0, 4)}-${asked.slice(4, 6)}-${asked.slice(6, 8)}`
      const has = asked <= latest && isTradingDay(askedDay, 'cn') && withinRetention(askedDay, latest)
      return send(response, 200, {
        rc: 0,
        data: { qdate: Number(latest), pool: has ? fakePools(url.pathname.slice('/emtopic'.length)) : [] },
      })
    }
    if (upstream === 'qt')
      return send(response, 200, quotes(decodeURIComponent(url.pathname.slice('/qt/q='.length))), 'text/plain')
    if (upstream === 'sina') {
      // 照新浪 hfq.js 的写法（JS 赋值、最新在前）：600519 有两次除权，别的没有因子。
      const symbol = url.pathname.split('/')[2]
      const data =
        symbol === 'sh600519'
          ? '{"d":"2025-06-26", "f":"8.5"},{"d":"2024-06-19", "f":"8.2"},{"d":"1900-01-01", "f":"1"}'
          : ''
      return send(
        response,
        200,
        `var ${symbol}hfq={"total":${data ? 3 : 0},"data":[${data}]}\n/* c2luYQ== */`,
        'application/x-javascript',
      )
    }
    if (upstream === 'emfund') {
      /* oxlint-disable katana-i18n/no-cjk-literal -- 假上游照东方财富网页原样回中文，是测试夹具，不进界面 */
      // 照东方财富 fundf10 分红送配页的两张表（2026-12-05 读 510500）：510300 派过两次、拆分过一次，别的没有记录。
      const has = url.pathname.endsWith('/fhsp_510300.html')
      const row = (cells: string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr> `
      const none = (text: string) => `<tr><td align='center' colspan='5'>${text}</td></tr>`
      const dividends = has
        ? row(['2025年', '2025-06-17', '2025-06-18', '每10份派现金0.7570元', '2025-06-23']) +
          row(['2024年', '2024-01-17', '2024-01-18', '每10份派现金0.6690元', '2024-01-23'])
        : none('暂无分红信息!')
      const splits = has ? row(['2024年', '2024-09-20', '份额分拆', '1:2.0000']) : none('暂无拆分信息!')
      return send(
        response,
        200,
        `<html><body><table class='w782 comm cfxq'><thead><tr><th>年份</th></tr></thead><tbody>${dividends}</tbody></table>` +
          `<table class='w782 comm fhxq'><thead><tr><th>年份</th></tr></thead><tbody>${splits}</tbody></table></body></html>`,
        'text/html',
      )
      /* oxlint-enable katana-i18n/no-cjk-literal */
    }
    if (upstream === 'emdc') return send(response, 200, datacenter(url.searchParams))
    // 财务报表（financials.ts）：假上游不造报表，回上游「没有数据」的码，服务照实报「没有这只票的财务报表」。
    if (upstream === 'emf10') return send(response, 200, { version: null, result: null, success: false, code: 9201 })
    if (upstream === 'ths') return send(response, 200, thsPool(url.searchParams))
    if (upstream === 'tdx') {
      const ymd = url.pathname.slice('/tdx/'.length, -'.zip'.length)
      const published = lastDay(options.publishAt ?? 17 * 60).replaceAll('-', '')
      // 真的通达信留着往日的盘后包：发布过的那天及以前都给。原先只给最新的一天，北京时间 17:00–17:30 之间
      // 假上游已经发了今天的、服务按 17:30 还从昨天找起，五天全 404，浏览器测试在这半小时里必红（2026-11-12 17:11 撞上）。
      return /^\d{8}$/.test(ymd) && ymd <= published
        ? send(response, 200, fakePackage(ymd), 'application/zip')
        : send(response, 404, 'not found', 'text/plain')
    }
    send(response, 404, {})
  })
  await listenFake(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    endpoints: {
      tencentKline: [`${base}/tencent`],
      tencentQuote: `${base}/qt/q=`,
      eastmoneyKline: `${base}/eastmoney/api/qt/stock/kline/get`,
      sinaKline: `${base}/sina-kline`,
      eastmoneyTopic: `${base}/emtopic`,
      eastmoneyDatacenter: `${base}/emdc/api/data/v1/get`,
      tencentBoards: `${base}/txboards/getRank`,
      tencentBoardMembers: `${base}/txboards/getBoardRankList`,
      tencentBoardKline: `${base}/txboardk/get`,
      eastmoneyUlist: `${base}/emulist/api/qt/ulist.np/get`,
      tdxPackage: `${base}/tdx/`,
      sinaFactor: `${base}/sina`,
      eastmoneyFund: `${base}/emfund`,
      thsLimitUp: `${base}/ths/dataapi/limit_up/limit_up_pool`,
      thsHot: `${base}/thshot/fuyao/hot_list_data/out/hot_list/v1/stock`,
      sinaMoneyflow: `${base}/sinamf/MoneyFlow`,
      sinaMembers: `${base}/sinamem/getHQNodeData`,
      eastmoneyF10: `${base}/emf10/securities/api/data/v1/get`,
      jin10News: `${base}/jin10/flash_newest.js`,
      clsNews: `${base}/cls/v1/roll/get_roll_list`,
      eastmoneyNews: `${base}/emnews/comm/web/getFastNewsList`,
      sinaQuote: `${base}/sinaq/list=`,
      sinaFuturesKline: `${base}/sinaq/kline`,
      cffex: `${base}/cffex/sj/ccpm`,
      cninfo: `${base}/cninfo/new/hisAnnouncement/query`,
    },
    requests,
    fail: (upstream, status) => (status === null ? failing.delete(upstream) : failing.set(upstream, status)),
    close: () => {
      server.closeAllConnections()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
