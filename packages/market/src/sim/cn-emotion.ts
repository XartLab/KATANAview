// SPDX-License-Identifier: AGPL-3.0-only
import { cnEmotionDay, cnLimitPercent, type CnEmotionBar, type CnEmotionDay } from '../cn-emotion-curves'
import { limitPrices, previousTradingDay, type Board } from '../rules'

// 模拟 A 股的情绪曲线（#2703）：造一份确定的「全市场日线」（60 只票，沪深主板、创业板、科创板、北交所都有），
// 喂给真实源用的同一个纯函数 cnEmotionDay 算大面、大肉、压力高度，所以模拟源与真实源口径一样。只给开发与测试（决策记录 0009）。
// 每只票每天按（种子、那天）落到一种形状：天地（摸涨停收大跌，大面）、地天（摸跌停收大涨，大肉）、收涨停、收跌停、平常波动；
// 昨日连板由往前 LOOKBACK 天的形状数出来（不是另编的），昨天收涨停的票今天更容易接着涨停或天地，连板与压力高度才看得出来。
// 最坏形状：一只带 *ST 的超长简称、一只今天停牌（缺值，不计入）。名字照别的模拟 A 股用中文「模拟…」。

const DAY = 86_400_000
const STOCKS = 60
/** 往前数连板看几天：再长的连板在模拟里也凑不出（每天接着涨停的机会 1/2，10 连板约千分之一）。 */
const LOOKBACK = 10
const BOARDS: readonly Board[] = ['main', 'chinext', 'star', 'bse']
const PREFIX: Record<Board, [string, string]> = {
  main: ['605', 'XSHG'],
  chinext: ['309', 'XSHE'],
  star: ['689', 'XSHG'],
  bse: ['920', 'BJSE'],
}

type Shape = 'skyToGround' | 'groundToSky' | 'limitUp' | 'limitDown' | 'calm' | 'halted'

const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
/** 整数哈希（同 Math.imul 的乘法散列），只为挑形状稳定、看起来不规律。 */
const hash = (a: number, b: number) => {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35)
  x ^= x >>> 15
  return (x >>> 0) % 1000
}

type SimStock = { symbol: string; name: string; board: Board; st: boolean; base: number }

const STOCK_LIST: readonly SimStock[] = Array.from({ length: STOCKS }, (_, k) => {
  const board = BOARDS[k % BOARDS.length]!
  const [prefix, venue] = PREFIX[board]
  const code = `${prefix}${String(800 + k).padStart(3, '0')}`
  const st = board === 'main' && k % 12 === 0
  const name =
    k === 0
      ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（最坏形状：带 *ST 的超长简称），不是界面文案
        '*ST模拟超长简称退市整理股份'
      : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照其他模拟 A 股的「模拟沪主板」写法），不是界面文案
        `${st ? 'ST' : ''}模拟情绪${String(k).padStart(2, '0')}`
  return { symbol: `${code}.${venue}`, name, board, st: st || k === 0, base: 4 + ((k * 37) % 90) }
})

function shapeOf(stock: number, n: number, prevUp: boolean): Shape {
  const h = hash(stock, n)
  if (stock === 1) return 'halted'
  // 最坏形状的那只（*ST 超长简称）隔天天地一次，点开大面就看得到它（break-ui：超长中文简称带 *ST）。
  if (stock === 0 && n % 2 === 0) return 'skyToGround'
  if (prevUp) return h < 500 ? 'limitUp' : h < 750 ? 'skyToGround' : 'calm'
  if (h < 60) return 'limitUp'
  if (h < 100) return 'skyToGround'
  if (h < 130) return 'groundToSky'
  if (h < 160) return 'limitDown'
  return 'calm'
}

const cents = (value: number) => Math.round(value * 100) / 100

function barOf(stock: SimStock, index: number, date: string, shape: Shape, prevStreak: number): CnEmotionBar {
  const prev = cents(stock.base * (1 + ((hash(index + 101, dayIndex(date)) % 41) - 20) / 100))
  const percent = cnLimitPercent(stock.board, stock.st, date) ?? 10
  const limits = limitPrices({ priceLimitPercent: percent }, prev, 0.01)!
  const at = (move: number) => cents(prev * (1 + move / 100))
  const common = { symbol: stock.symbol, name: stock.name, board: stock.board, st: stock.st, newListing: false }
  const bar = (high: number, low: number, close: number) => ({
    ...common,
    prevClose: prev,
    high,
    low,
    close,
    prevStreak,
  })
  switch (shape) {
    case 'halted':
      return { ...common, prevClose: prev, high: null, low: null, close: null, prevStreak }
    case 'skyToGround':
      return bar(limits.up, at(-percent / 2), at(-percent / 4))
    case 'groundToSky':
      return bar(at(percent / 4), limits.down, at(percent / 3))
    case 'limitUp':
      return bar(limits.up, at(percent / 3), limits.up)
    case 'limitDown':
      return bar(at(-percent / 2), limits.down, limits.down)
    default: {
      const move = ((hash(index + 7, dayIndex(date)) % 9) - 4) / 2
      return bar(at(Math.max(move, 0) + 1.5), at(Math.min(move, 0) - 1.5), at(move))
    }
  }
}

/** 某个交易日的模拟全市场日线（每只票带昨日连板数）。 */
export function simEmotionBars(date: string): CnEmotionBar[] {
  const dates = [date]
  while (dates.length <= LOOKBACK) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
  return STOCK_LIST.map((stock, index) => {
    let streak = 0
    let shape: Shape = 'calm'
    for (const [at, day] of dates.entries()) {
      shape = shapeOf(index, dayIndex(day), streak > 0)
      if (at === dates.length - 1) break
      streak = shape === 'limitUp' ? streak + 1 : 0
    }
    return barOf(stock, index, date, shape, streak)
  })
}

/**
 * 一天的结果只跟日期有关（数是日期与种子的纯函数），记下来：情绪走势一次取 400 天，几个工具同屏各取一次，不每次重算（#2708 CI 超时的根因之一）。
 * 上限 1024 天；依据: 推导——情绪走势一次最多 400 天，留两倍多余量，满了整个清空。
 */
const dayCache = new Map<string, CnEmotionDay>()
const DAY_CACHE_MAX = 1024

/** 某个交易日的模拟情绪曲线：同真实源，由 simEmotionBars 喂 cnEmotionDay。调用方别改返回的对象（记着的是同一份）。 */
export function simEmotionDay(date: string): CnEmotionDay {
  let day = dayCache.get(date)
  if (!day) {
    day = cnEmotionDay(simEmotionBars(date), { date })
    if (dayCache.size >= DAY_CACHE_MAX) dayCache.clear()
    dayCache.set(date, day)
  }
  return day
}
