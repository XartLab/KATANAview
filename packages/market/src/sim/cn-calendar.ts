// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import {
  calendarEvent,
  calendarRow,
  calendarWindow,
  nextTradingDay,
  visibleAt,
  type CalendarEvent,
} from '../cn-calendar'
import type { CalendarInput } from '../cn-calendar'
import { CN_CALENDAR, CN_CALENDAR_DEFAULT_DAYS } from '../wire/cn/calendar'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股事件日历（#2711）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。和真实源同一个编号与字段（wire/cn/calendar.ts），
// 走同一份归一与 PIT（cn-calendar.ts）。事件按「站在哪天看」排在之后的几个交易日上，同一个日子取两次逐项相等。
// 故意带上界面要扛住的最坏情况（break-ui）：次日一天 40 条解禁、一条占流通 18% 的自选解禁、超长公司名、*ST 名字、发行价还没定的新股、
// 公告日在明天的预约披露（往日回放时看不到）、周六开的股东大会（归到下一个交易日）。往日回放时没有公告日的种类只剩当天的，几类会整类是空的。

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000
const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }

export const simCnCalendarSpecs = (): DatasetSpec[] => [
  describeDataset(CN_CALENDAR, { refresh: { kind: 'interval', seconds: 600 }, origin: ORIGIN }),
]

export const isSimCnCalendar = (dataset: string): boolean => dataset === CN_CALENDAR.id

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** 下一个周六（不含当天）。 */
const nextSaturday = (date: string) => {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return shift(date, (6 - weekday + 7) % 7 || 7)
}

const empty = {
  noticeDate: null,
  detail: null,
  shares: null,
  amount: null,
  floatShares: null,
  price: null,
} satisfies Partial<CalendarInput>

/* oxlint-disable katana-i18n/no-cjk-literal -- 公司简称、方案与原因是披露数据（真实源给中文原文，模拟源同样写中文），不是界面文案 */
const FILLER_NAMES = ['模拟材料', '模拟电子', '模拟医药', '模拟机械', '模拟能源', '*ST模拟退']
const LONG_NAME = '模拟超长简称新材料科技集团股份有限公司'
const UNLOCK_TYPES = ['首发原股东限售股份', '首发战略配售股份', '定向增发机构配售股份', '股权激励限售股份']

function events(from: string, days: number): CalendarEvent[] {
  const { to } = calendarWindow(from, days)
  const d1 = nextTradingDay(from)
  const d2 = nextTradingDay(d1)
  const d3 = nextTradingDay(d2)
  const d4 = nextTradingDay(d3)
  const d5 = nextTradingDay(d4)
  const inputs: CalendarInput[] = [
    // 次日：自选里的模拟沪主板解禁 18%（置顶并标出），加 39 条别的解禁（一天几十条，次日那组超过列表先列的 40 件），其中一条超长名、一条 *ST。
    {
      ...empty,
      kind: 'unlock',
      eventDate: d1,
      symbol: '605990.XSHG',
      name: '模拟沪主板',
      detail: UNLOCK_TYPES[0]!,
      shares: 18_000_000,
      amount: 334_800_000,
      floatShares: 100_000_000,
    },
    ...Array.from({ length: 39 }, (_, index): CalendarInput => {
      const code = String(605_100 + index * 7).padStart(6, '0')
      const floatShares = 50_000_000 + index * 9_000_000
      // 占比从 0.004% 到 109% 摊开（真实源两头都有：追加承诺的限售股比解禁前流通股还多），几条过了大比例解禁的线、多数没过。
      const ratio = [0.004, 1.2, 2.8, 4.5, 7.9, 12.5, 26, 109][index % 8]!
      return {
        ...empty,
        kind: 'unlock',
        eventDate: d1,
        symbol: `${code}.XSHG`,
        name: index === 3 ? LONG_NAME : `${FILLER_NAMES[index % FILLER_NAMES.length]}${index + 1}`,
        detail: UNLOCK_TYPES[index % UNLOCK_TYPES.length]!,
        shares: Math.round((floatShares * ratio) / 100),
        amount: Math.round(((floatShares * ratio) / 100) * (8 + index)),
        floatShares,
      }
    }),
    // 分红：次日登记、后天除权。
    {
      ...empty,
      kind: 'dividendRecord',
      eventDate: d1,
      noticeDate: shift(from, -3),
      symbol: '004998.XSHE',
      name: '模拟深主板',
      detail: '10派1.50元(含税)',
    },
    {
      ...empty,
      kind: 'exDividend',
      eventDate: d2,
      noticeDate: shift(from, -3),
      symbol: '004998.XSHE',
      name: '模拟深主板',
      detail: '10派1.50元(含税)',
    },
    {
      ...empty,
      kind: 'exDividend',
      eventDate: d3,
      noticeDate: shift(from, -1),
      symbol: '309790.XSHE',
      name: '模拟创业板',
      detail: '10送3转7股派10.00元(含税,扣税后9.00元)',
    },
    // 股东大会：次日一场、周六一场（归到下一个交易日）。
    {
      ...empty,
      kind: 'meeting',
      eventDate: d1,
      noticeDate: shift(from, -10),
      symbol: '689990.XSHG',
      name: '模拟科创板',
      detail: '2026年第3次临时股东大会',
    },
    {
      ...empty,
      kind: 'meeting',
      eventDate: nextSaturday(from),
      noticeDate: shift(from, -12),
      symbol: '920999.BJSE',
      name: '模拟北交所',
      detail: '2026年第1次临时股东大会',
    },
    // 新股：后天两只申购（一只发行价还没定），大后天一只上市。
    {
      ...empty,
      kind: 'ipoSubscribe',
      eventDate: d2,
      symbol: '301901.XSHE',
      name: '模拟新股甲',
      detail: '301901',
      shares: 25_000_000,
      amount: 462_500_000,
      price: 18.5,
    },
    {
      ...empty,
      kind: 'ipoSubscribe',
      eventDate: d2,
      symbol: '787902.XSHG',
      name: '模拟新股乙',
      detail: '787902',
      shares: 40_000_000,
    },
    {
      ...empty,
      kind: 'ipoListing',
      eventDate: d3,
      symbol: '920903.BJSE',
      name: '模拟新股丙',
      detail: '北交所',
      shares: 12_000_000,
      amount: 210_000_000,
      price: 17.5,
    },
    // 预约披露：第四个交易日三家，一家的预约是明天才公告的（往日回放看不到）。
    ...['605990.XSHG', '309790.XSHE', '689990.XSHG'].map((symbol, index): CalendarInput => ({
      ...empty,
      kind: 'earnings',
      eventDate: d4,
      noticeDate: index === 2 ? d1 : shift(from, -20),
      symbol,
      name: ['模拟沪主板', '模拟创业板', '模拟科创板'][index]!,
      detail: '2026年 三季报',
    })),
    // 停复牌：当天停牌、第五个交易日预计复牌。
    {
      ...empty,
      kind: 'suspend',
      eventDate: from,
      symbol: '004997.XSHE',
      name: 'ST模拟主板',
      detail: '刊登重要公告',
    },
    {
      ...empty,
      kind: 'resume',
      eventDate: d5,
      symbol: '004997.XSHE',
      name: 'ST模拟主板',
      detail: '刊登重要公告',
    },
  ]
  return inputs
    .filter((input) => input.eventDate >= from && input.eventDate <= to)
    .map(calendarEvent)
    .filter((event): event is CalendarEvent => event !== null)
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 取模拟的事件日历；参数不对抛 invalid_request。date 早于今天是往日回放，按公告日做 PIT（同真实源）。 */
export async function querySimCnCalendar(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = CN_CALENDAR.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const today = new Date(now + BEIJING).toISOString().slice(0, 10)
  const from = parsed.data.date ?? today
  const all = events(from, parsed.data.days ?? CN_CALENDAR_DEFAULT_DAYS)
  const shown = from < today ? visibleAt(all, from) : all
  return {
    dataset: CN_CALENDAR.id,
    asOf: now,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows: shown.map(calendarRow),
  }
}
