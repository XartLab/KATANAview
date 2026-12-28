// SPDX-License-Identifier: AGPL-3.0-only
import { SIM_INSTRUMENTS } from './sim-market'
import { isTradingDay } from '../rules'
import type { DatasetRow } from '../wire/dataset'

// 模拟 A 股涨停四池与涨停原因的行（#627）：从 cn-pools.ts 拆出来，涨停池、跌停池的只数既是池子自己的行数，也是模拟涨跌分布（cn-boards.ts）里
// 涨停、跌停两档的家数，两边取同一份，状态条与分布柱不会各说各的（#2204）。模拟 A 股品种各放进一个池，价格是品种的基准价，涨跌幅是它那一板的
// 涨跌停幅度，连板数随交易日变（1 到 3 循环），同一天取两次逐项相等。

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000

const byCode = (code: string) => SIM_INSTRUMENTS.find((instrument) => instrument.code === code)!

/** 那天北京时间 hh:mm 的毫秒 epoch。 */
export const at = (date: string, hh: number, mm: number) =>
  Date.parse(`${date}T00:00:00Z`) - BEIJING + (hh * 60 + mm) * 60_000

/** 上一个交易日。 */
function previousDay(date: string): string {
  let time = Date.parse(`${date}T00:00:00Z`)
  do time -= DAY
  while (!isTradingDay(new Date(time).toISOString().slice(0, 10), 'cn'))
  return new Date(time).toISOString().slice(0, 10)
}

/** 模拟的行业：两只票一个行业，联动板块（#444）的测试要能点出一个题材。 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 板块、行业、题材名是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
const INDUSTRY: Readonly<Record<string, string>> = {
  '605990': '机器人',
  '309790': '半导体',
  '689990': '机器人',
  '004997': '半导体',
}
/* oxlint-enable katana-i18n/no-cjk-literal */

function common(code: string, changePercent: number): DatasetRow {
  const instrument = byCode(code)
  const price = instrument.sim.price
  return {
    symbol: instrument.ref,
    name: instrument.name ?? instrument.code,
    price,
    changePercent,
    amount: Math.round(price * instrument.sim.volume * 240),
    floatMarketCap: Math.round(price * 1e9),
    marketCap: Math.round(price * 2e9),
    turnoverRate: 3.5,
    industry: INDUSTRY[code] ?? null,
  }
}

/** 涨停原因的公共列（同花顺的口径：没有行业与市值）。 */
function reason(code: string, changePercent: number): DatasetRow {
  const instrument = byCode(code)
  return {
    symbol: instrument.ref,
    name: instrument.name ?? instrument.code,
    price: instrument.sim.price,
    changePercent,
    turnoverRate: 3.5,
    sealSuccessRate: 80,
  }
}

/**
 * 那一刻已经发生了的行（产品盘点「时间光标」）：回放到盘中时，还没封板的票不在涨停池里，还没封跌停的不在跌停池里。
 * 涨停、涨停原因、炸板按首次封板时刻，跌停按最后封板时刻；昨日涨停是昨天的事，整天都在。
 */
export function happenedBy(dataset: string, row: DatasetRow, now: number): boolean {
  switch (dataset) {
    case 'cn.limitUp':
    case 'cn.limitUpReasons':
    case 'cn.broken':
      return (row.firstSealedAt as number) <= now
    case 'cn.limitDown':
      return (row.lastSealedAt as number) <= now
    default:
      return true
  }
}

/**
 * 某个池子某一天的模拟行（cn.limitUp、cn.broken、cn.limitDown、cn.prevLimitUp、cn.limitUpReasons；别的数据集是空）。
 * now 是取数的时刻（服务的时钟，回放时是回放时刻）：只留那一刻已经发生的行；不给是整天的。
 */
export function simPoolRows(dataset: string, date: string, now = Number.POSITIVE_INFINITY): DatasetRow[] {
  return dayPoolRows(dataset, date).filter((row) => happenedBy(dataset, row, now))
}

function dayPoolRows(dataset: string, date: string): DatasetRow[] {
  const streak = 1 + (Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY) % 3)
  switch (dataset) {
    case 'cn.limitUp':
      return [
        {
          ...common('605990', 10),
          streak,
          firstSealedAt: at(date, 9, 30),
          lastSealedAt: at(date, 10, 15),
          sealAmount: 3e8,
          breaks: 1,
          statDays: streak,
          statCount: streak,
        },
        {
          ...common('309790', 20),
          streak: 1,
          firstSealedAt: at(date, 9, 25),
          lastSealedAt: at(date, 9, 25),
          sealAmount: 8e7,
          breaks: 0,
          // 几天几板（#3004）：今天首板，但前天也涨停过、昨天断了一天，所以是「3 天 2 板」；池子明细的几天几板列与连板列在这只上不一样。
          statDays: 3,
          statCount: 2,
        },
      ]
    case 'cn.broken':
      return [
        {
          ...common('689990', 12.5),
          limitPrice: Math.round(byCode('689990').sim.price * 1.2 * 100) / 100,
          firstSealedAt: at(date, 10, 0),
          breaks: 3,
          amplitude: 15.2,
          speed: -0.8,
        },
      ]
    case 'cn.limitDown':
      return [{ ...common('004997', -5), streak: 2, lastSealedAt: at(date, 14, 5), sealAmount: 3e6, opens: 0 }]
    case 'cn.prevLimitUp': {
      // 昨天涨停的：沪主板（连板数大于 1 时，今天接着封）、科创板（今天炸板）、北交所（今天没涨停）。
      const prev = (code: string, changePercent: number, prevStreak: number, limit: number): DatasetRow => ({
        ...common(code, changePercent),
        limitPrice: Math.round(byCode(code).sim.price * limit * 100) / 100,
        prevStreak,
        prevSealedAt: at(previousDay(date), 14, 30),
        amplitude: 8,
        speed: 0.2,
        statDays: prevStreak,
        statCount: prevStreak,
      })
      return [
        ...(streak > 1 ? [prev('605990', 10, streak - 1, 1.1)] : []),
        prev('689990', 12.5, 1, 1.2),
        prev('920999', 8, 1, 1.3),
      ]
    }
    case 'cn.limitUpReasons':
      return [
        {
          ...reason('605990', 10),
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 涨停原因是行情数据，不是界面文案
          reasons: '模拟题材 A+模拟题材 B',
          boardType: 'turnover',
          streakLabel: `${streak}/${streak}`,
          firstSealedAt: at(date, 9, 30),
          lastSealedAt: at(date, 10, 15),
          opens: 1,
          sealAmount: 3e8,
        },
        {
          ...reason('309790', 20),
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 涨停原因是行情数据，不是界面文案
          reasons: '模拟题材 A',
          boardType: 'one-price',
          streakLabel: 'first',
          firstSealedAt: at(date, 9, 25),
          lastSealedAt: at(date, 9, 25),
          opens: null,
          sealAmount: 8e7,
        },
      ]
    default:
      return []
  }
}
