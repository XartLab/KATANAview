// SPDX-License-Identifier: AGPL-3.0-only
// 短线情绪与市场情绪 cn.shortTerm（#2423，标准定义在 market wire/cn/short-term.ts，算法与口径出处在市场包 cn-mood.ts）：一个交易日一行，从本机存档里算，不碰上游。
// - 昨天大涨的股票今天的平均涨跌幅、大肉、大面：读全市场日线存档（day-bars.ts，通达信盘后包，开高低收与昨收）；那天或前一天没存，那几列是 null。
//   盘后包要等到当天夜里 / 次日才有，所以今天的一行在包到之前是空的。
// - 压力高度：读每日存档里的涨停池（上游只留约 30 天），截至这一天往回看 MOOD_WINDOW 个交易日。
// 缺哪一块那几列是 null，missing 写原因；行照样在，不拿别的日子顶、不插值。

import { dayMood, moodOf, MOOD_WINDOW, pressureHeight, type MoodRow } from '@katanaview/market/cn-mood'
import { boardOf } from '@katanaview/market/rules'
import { CN_SHORT_TERM } from '@katanaview/market/wire/cn/short-term'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import type { Matrix } from './day-bars-calc.ts'
import { wantedDays } from './day-bars.ts'
import { windowEnd } from './review-window.ts'
import { closeOf } from './pools.ts'

const DEFAULT_DAYS = 30

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
const NO_DAY = '全市场日线存档里没有这一天或前一天（通达信盘后包还没到，或没回补到）'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const NO_PRESSURE = '涨停池存档里窗口内没有最高板断板的日子，或存档、连板数缺失不够判'

export const shortTermSpec = (): DatasetSpec =>
  describeDataset(CN_SHORT_TERM, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Built from this machine’s daily-bar archive (TDX end-of-day package) and limit-up pool archive; days that were never stored are empty',
    },
  })

export type ShortTermOptions = {
  archive: Archive
  /** 全市场日线存档摆成的矩阵（index.ts 的 matrixOf），要含 calendar 里的交易日；存档是空的会抛原因。 */
  matrix: (calendar: readonly string[]) => Promise<Matrix>
  /** 一天的全市场计算放进队里（heavy-queue.ts 的 run），天与天之间让出事件循环。 */
  run: <T>(job: () => T) => Promise<T>
  now?: () => number
}

const finite = (value: number): number | null => (Number.isFinite(value) && value > 0 ? value : null)

export function createShortTerm(options: ShortTermOptions) {
  const now = options.now ?? Date.now

  async function streaksOf(date: string): Promise<readonly (number | null)[] | null> {
    const table = await options.archive.read(date, 'cn.limitUp')
    return table ? table.rows.map((row) => (typeof row.streak === 'number' ? row.streak : null)) : null
  }

  return {
    /** 最近 days 个已收盘的交易日（含窗口末日，末日见 windowEnd），从早到晚。 */
    async query(days = DEFAULT_DAYS, date?: string): Promise<DatasetTable> {
      const at = now()
      const latest = windowEnd(at, date)
      const dates = wantedDays(latest, days).reverse()
      // 窗口第一天要跟它前一个交易日比，日线多要一天。
      const matrix = await options.matrix(wantedDays(latest, days + 1).reverse())
      const pool = new Map<string, Promise<readonly (number | null)[] | null>>()
      const streaks = (date: string) => {
        if (!pool.has(date)) pool.set(date, streaksOf(date))
        return pool.get(date)!
      }
      const rows: DatasetRow[] = []
      for (const date of dates) {
        const i = matrix.calendar.indexOf(date)
        const missing: string[] = []
        const blank = Object.fromEntries(CN_SHORT_TERM.fields.map((entry) => [entry.name, null]))
        let row: DatasetRow = { ...blank }
        if (i < 1 || !matrix.stored[i] || !matrix.stored[i - 1]) missing.push(NO_DAY)
        else {
          const moodRow = (series: Matrix['series'][number]): MoodRow => {
            const [venue, symbol] = [series.ref.split('.')[1] ?? '', series.ref.split('.')[0] ?? '']
            const change = (day: number) => {
              const close = finite(series.close[day]!)
              const prev = finite(series.prev[day]!)
              return close !== null && prev !== null ? (close / prev - 1) * 100 : null
            }
            return {
              board: boardOf(venue, symbol),
              prevChange: change(i - 1),
              change: change(i),
              high: finite(series.high[i]!),
              low: finite(series.low[i]!),
              close: finite(series.close[i]!),
            }
          }
          const mood = await options.run(() => dayMood(matrix.series.map(moodRow)))
          row = { ...blank, ...mood, mood: moodOf(mood.bigRiseAvg) }
        }
        // 压力高度：窗口 = 这一天往回 MOOD_WINDOW 个交易日（再往前多取一天作前一天的池）。
        const window = wantedDays(date, MOOD_WINDOW + 1).reverse()
        const found = pressureHeight(
          await Promise.all(window.map(async (day) => ({ date: day, streaks: await streaks(day) }))),
        )
        if (found) {
          row.pressureHeight = found.height
          row.pressureDate = found.date
        } else missing.push(NO_PRESSURE)
        rows.push({ ...row, date, missing: missing.length > 0 ? missing.join('; ') : null })
      }
      const last = dates.at(-1)
      return {
        dataset: CN_SHORT_TERM.id,
        asOf: last ? closeOf(last) : at,
        availableAt: at,
        source: { provider: 'local-archive', fallback: false },
        rows,
      }
    },
  }
}
