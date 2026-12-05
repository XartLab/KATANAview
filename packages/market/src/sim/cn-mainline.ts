// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { uniform } from './noise'
import { simTradeDate } from './cn-pools'
import { at } from './cn-pool-rows'
import { cnMainlineRows, type MainlineDayInput, type MainlineStock } from '../cn-mainline'
import { previousTradingDay } from '../rules'
import { CN_MAINLINE } from '../wire/cn/mainline'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的主线排行（cn.mainline，#2688）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 真实源由本机服务读每天存的涨停原因与涨停池再算（service 的 mainline.ts）；模拟的涨停四池每天只有两只票，够不上「一个题材至少 3 家」，
// 所以这里另造每天几十只涨停（题材、连板数、成交额都是日期的纯函数），再走同一份算法（cn-mainline.ts）。跟模拟涨停池不是同一批票（照实写在这里）。
// 主线会换：前半段「机器人」领涨，过一段「低空经济」接上，其余题材轮流冒头，热力条上看得出换手。
// 故意放进去的最坏情况（break-ui）：一个超长名字的题材、*ST 与 ST 的票（要被剔掉）、每 11 个自然日缺一天（装机前没有存档的样子）、每 13 个自然日一天板数是估的、
// 每周一几百只涨停（截到前 30 名；day % 7 === 4 落在周一）。

const DAY = 86_400_000
const PROVIDER = 'sim'
const SEED = 2688

export const simCnMainlineSpecs = (): DatasetSpec[] => [
  describeDataset(CN_MAINLINE, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnMainline = (dataset: string): boolean => dataset === CN_MAINLINE.id

/* oxlint-disable katana-i18n/no-cjk-literal -- 题材名、票名是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
const THEMES = [
  '机器人',
  '低空经济',
  '半导体',
  '算力租赁',
  '固态电池',
  '创新药',
  '光伏设备',
  '跨境支付',
  '国企改革',
  '消费电子',
  '人形机器人减速器与灵巧手核心零部件国产替代',
  '军工信息化',
  '证券',
  '有色金属',
]
/** 简称前缀：每 25 只里一只 *ST、一只 ST（要被剔掉）。 */
const riskPrefix = (n: number) => (n % 25 === 7 ? '*ST' : n % 25 === 19 ? 'ST' : '')
const MISSING_REASON = '模拟：这一天没有存档（装机前的样子）'
const LEADER_NAME = '模拟沪主板'
const ESTIMATED_NOTE = '模拟：这一天没有涨停池，板数按涨停原因里的「N天M板」估'
/* oxlint-enable katana-i18n/no-cjk-literal */

const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)

/** 某个题材那天有多热（0–1）：两条主线一前一后接力，其余随日子起落。 */
function heat(theme: number, day: number): number {
  const phase = day % 24
  if (theme === 0) return phase < 12 ? 0.95 : Math.max(0.1, 0.95 - (phase - 12) * 0.12)
  if (theme === 1) return phase < 10 ? 0.15 : Math.min(0.95, 0.15 + (phase - 10) * 0.12)
  return 0.15 + 0.6 * uniform(SEED, theme, day)
}

/** 某一天的模拟涨停票；缺数据的日子是 null。 */
export function simMainlineStocks(date: string): MainlineStock[] | null {
  const day = dayNumber(date)
  if (day % 11 === 3) return null
  const flood = day % 7 === 4
  const stocks: MainlineStock[] = []
  let n = 0
  THEMES.forEach((_, theme) => {
    const count = Math.round(heat(theme, day) * (flood ? 40 : 9))
    for (let k = 0; k < count; k++) {
      n++
      const roll = uniform(SEED, day, theme, k)
      const streak = roll < 0.55 ? 1 : roll < 0.75 ? 2 : roll < 0.87 ? 3 : roll < 0.94 ? 4 : roll < 0.98 ? 6 : 9
      const second = uniform(SEED + 1, day, theme, k) < 0.25 ? (theme + 3) % THEMES.length : null
      const code = String(300000 + theme * 1000 + k).padStart(6, '0')
      stocks.push({
        symbol: `${code}.XSHE`,
        name: `${riskPrefix(n)}${THEMES[theme]!.slice(0, 2)}${k + 1}`,
        streak,
        themes: second === null ? [THEMES[theme]!] : [THEMES[theme]!, THEMES[second]!],
        amount: Math.round(uniform(SEED + 2, day, theme, k) * 2e9),
      })
    }
  })
  // 主线龙头放模拟沪主板（模拟品种里真有，点成员能联动到它）。
  if (stocks[0]) stocks[0] = { ...stocks[0], symbol: '605990.XSHG', name: LEADER_NAME, streak: stocks[0].streak + 3 }
  return stocks
}

/** 取模拟主线；参数不对抛 invalid_request。 */
export async function querySimCnMainline(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = CN_MAINLINE.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const end = simTradeDate(now, parsed.data.date)
  const dates = [end]
  while (dates.length < (parsed.data.days ?? 10)) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
  const days: MainlineDayInput[] = dates.map((date) => {
    const stocks = simMainlineStocks(date)
    if (!stocks) return { date, stocks: null, missing: MISSING_REASON }
    // 每 13 个自然日一天「涨停池没取到、板数按涨停原因估」的样子（服务端那条路，界面要标出来）。
    return dayNumber(date) % 13 === 5 ? { date, stocks, note: ESTIMATED_NOTE } : { date, stocks }
  })
  const asOf = Math.min(now, at(end, 15, 0))
  return {
    dataset: CN_MAINLINE.id,
    asOf,
    availableAt: asOf,
    source: { provider: PROVIDER, fallback: false },
    rows: cnMainlineRows(days),
  }
}
