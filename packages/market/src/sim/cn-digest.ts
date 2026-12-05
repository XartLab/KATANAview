// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { simTradeDate } from './cn-pools'
import { previousTradingDay } from '../rules'
import { simPoolRows } from './cn-pool-rows'
import { simSentimentHistory } from './cn-history'
import { simCnIndexRows } from './cn-snapshot'
import { cnThemeRows } from '../cn-themes'
import { cnDailyDigestRows, type CnDigestExtras } from '../cn-daily-digest'
import { CN_DAILY_DIGEST, cnDailyDigestParams } from '../wire/cn/digest'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟的每日数据汇总 cn.dailyDigest（#2681）：跟真实源跑同一个合成函数（cn-daily-digest.ts），输入全由模拟的别的数据集来，各处对得上：
// 涨停炸板涨跌家数是模拟情绪走势的行（中间那天整天缺档也照样缺），题材是模拟涨停原因按「+」拆的 cn.themes（点标签看到的个股就是那天的涨停原因表），
// 三大指数是模拟 cn.indices 那天的涨跌幅。温度：最近 TEMP_DAYS 个交易日给固定值当「本机存过的」，再早的写「没有存档」，
// 给界面测试留「装机以前没有温度」的形状。只给开发与测试，不是真实数据（决策记录 0009）。名字用英文（这个文件不进翻译）。

const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const DAY = 86_400_000
/** 模拟「本机存过温度」的天数：30。依据：同模拟情绪走势默认的 30 日窗口，60 / 120 日时能看到更早的日子没有温度。 */
const TEMP_DAYS = 30

export const simCnDigestSpecs = (): DatasetSpec[] => [
  describeDataset(CN_DAILY_DIGEST, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
]

export const isSimCnDigest = (dataset: string): boolean => dataset === CN_DAILY_DIGEST.id

const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
/** 那天收盘（北京时间 15:00）的时刻：模拟指数按北京时间的日子算。 */
const closeOf = (date: string) => Date.parse(`${date}T07:00:00Z`)

export async function querySimCnDigest(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = cnDailyDigestParams.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const end = simTradeDate(now, parsed.data.date)
  const days = parsed.data.days ?? 20
  // 多取一天：第一行的「较前日」要前一天的成交额。逐日各取一行（模拟情绪走势自带的缺档在窗口倒数第二天，会落在「昨天」上，今昨对比就没得比），
  // 缺档另按日子定：终点以外、日序号 % 19 === 7 的那天整天缺（约一个月一天），横轴不少那一天。
  const dates = [end]
  while (dates.length < days + 1) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
  const history = dates.map((date) => {
    const row = simSentimentHistory(date, 1)[0]!
    if (date === end || dayIndex(date) % 19 !== 7) return row
    const empty = Object.fromEntries(Object.keys(row).map((key) => [key, null]))
    return { ...empty, date, missing: 'No archive for this day (simulated gap)' }
  })
  const extras = new Map<string, CnDigestExtras>()
  history.forEach((row, index) => {
    const date = row.date as string
    const missing: string[] = []
    const indices = simCnIndexRows(closeOf(date))
    const change = (symbol: string) => {
      const value = indices.find((item) => item.symbol === symbol)?.changePercent
      return typeof value === 'number' ? value : null
    }
    const back = history.length - 1 - index
    const gap = row.limitUp === null
    let emotionScore: number | null = null
    if (gap) missing.push('No sentiment score archived for this day (simulated gap)')
    else if (back < TEMP_DAYS) emotionScore = 20 + ((dayIndex(date) * 37) % 70)
    else missing.push('No sentiment score archived before this machine started storing it (simulated)')
    const n = dayIndex(date)
    extras.set(date, {
      newLow100: gap ? null : 5 + ((n * 23) % 80),
      indices: gap ? null : { sh: change('000001.XSHG'), sz: change('399001.XSHE'), cyb: change('399006.XSHE') },
      emotionScore,
      themes: gap ? null : cnThemeRows(simPoolRows('cn.limitUpReasons', date)),
      missing,
    })
  })
  return {
    dataset: CN_DAILY_DIGEST.id,
    asOf: Math.min(now, closeOf(end)),
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows: cnDailyDigestRows(history, extras, end, days),
  }
}
