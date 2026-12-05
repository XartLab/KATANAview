// SPDX-License-Identifier: AGPL-3.0-only
// A 股事件日历 cn.calendar（#2711，标准定义在 market wire/cn/calendar.ts，归一与 PIT 在 market cn-calendar.ts）：东方财富数据中心
// （datacenter-web 的报表接口，同龙虎榜）。2026-12-06 从本机经代理实测，照事实自己写（报表名与列名对照过 AKShare 的 stock_xgsglb_em、
// stock_restricted_release_detail_em、stock_yysj_em、stock_fhps_em、stock_gddh_em、stock_tfp_em 的写法，没有上游文档，待核对）：
//   - 新股 RPTA_APP_IPOAPPLY：APPLY_DATE 申购日、LISTING_DATE 上市日（没定是 null）、APPLY_CODE 申购代码、ISSUE_PRICE 发行价（元）、
//     ISSUE_NUM 发行股数（万股）、TOTAL_RAISE_FUNDS 募资额（亿元，没出是 null）。公告日：没有可用的列——INFO_CODE 链到的是招股说明书，
//     猎奇智能 11-26 申购、它链的招股书 12-02 才出（np-cnotice-stock 查到的标题与日子），不能当「什么时候知道申购日」，所以 noticeDate 是 null。
//   - 限售解禁 RPT_LIFT_STAGE：FREE_DATE 解禁日、CURRENT_FREE_SHARES 本次解禁股数（万股）、LIFT_MARKET_CAP 解禁市值（万元，按上游取数时的最新价 NEW 算）、
//     FREE_RATIO 占解禁前流通股的比例（小数）、FREE_SHARES_TYPE 限售股类型。FREE_SHARES 的口径解禁前后不一（12-06 实测：解禁日在今天以后的 70 行里
//     它含本次解禁股，FREE_RATIO = 本次 /（FREE_SHARES − 本次）；已解禁的 54 行里 FREE_RATIO = 本次 / FREE_SHARES），所以解禁前流通股本按
//     本次 / FREE_RATIO 反推，不直接用 FREE_SHARES。公告日：没有（EUTIME 是这行最后改的时刻，解禁后还会改），noticeDate 是 null。
//   - 财报预约披露 RPT_PUBLIC_BS_APPOIN：APPOINT_PUBLISH_DATE 当前预约日（改过期的是最新那次）、REPORT_TYPE_NAME 报告期原文；
//     公告日用 EITIME（上游录入这条预约的时刻，三季报的在九月下旬，早于披露；改期时会不会更新没核对，待核对）。12-06 查年报（REPORT_DATE 2026-12-31）回 9201：还没有预约。
//   - 分红送转 RPT_SHAREBONUS_DET：EQUITY_RECORD_DATE 股权登记日、EX_DIVIDEND_DATE 除权除息日、IMPL_PLAN_PROFILE 方案原文、NOTICE_DATE 最新公告日
//     （实施公告那天，登记日与除权日就是它公布的）。登记日、除权日各查一次（两个日子不一定都在窗口里）。
//   - 股东大会 RPT_GENERALMEETING_DETAIL：START_ADJUST_DATE 召开日（改期后的）、MEETING_TITLE 会议名、NOTICE_DATE 通知公告日、GM_STATE_NAME 状态
//     （「取消」的不出）。12 月一周几百场，按页翻。
//   - 停复牌 RPT_CUSTOM_SUSPEND_DATA_INTERFACE：filter 必须带 DATETIME（不带回 9501「filter参数必须包含DATETIME」）；DATETIME=那天回的是那天及以后
//     还在停的（12-04 查到 12-07 才停的 920023），所以查一次窗口起点就够。SUSPEND_START_DATE 停牌日、PREDICT_RESUME_DATE 预计复牌日（没写是 null，不出复牌）、
//     SUSPEND_REASON 原因。公告日：没有，noticeDate 是 null。
// 六类各查各的：一类取不到别的照出，来源的 incomplete 写缺哪几类和原因；六类全取不到才回失败。往日回放（date 早于今天）按公告日做 PIT（visibleAt）。
// 只收 A 股（SECURITY_TYPE_CODE 058001001）；品种目录认不出的代码跳过，写进 incomplete。

import {
  calendarEvent,
  calendarMissingNote,
  calendarRow,
  parseCalendarRows,
  calendarWindow,
  visibleAt,
  type CalendarCategory,
  type CalendarEvent,
  type CalendarInput,
} from '@katanaview/market/cn-calendar'
import { CN_CALENDAR, CN_CALENDAR_DEFAULT_DAYS, type CnCalendarKind } from '@katanaview/market/wire/cn/calendar'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { EASTMONEY_DATACENTER_URL, parseDatacenter } from './dragon-tiger.ts'
import { beijingDate } from './periods.ts'
import { outsideNote, stockRef } from './pools.ts'
import { createTableCache } from './table-cache.ts'

/** 一页取多少行。依据：推导——12-06 实测股东大会两周 705 场，500 一页两页翻完；别的类两周都在 100 以内。 */
const PAGE_SIZE = 500
/**
 * 一类最多翻几页（死循环的安全阀；pageSize 上游封顶 500，给 5000 也只回 500）。依据：实测——2026-12-06 查预约披露 2026-10-23 至 11-06
 * 共 5342 条、11 页（三季报季）；31 天的窗口在财报季约十几页，留到 20。
 */
const MAX_PAGES = 20
/** 同一个窗口多久重取一次（毫秒）。依据：推导——事件按天公布，晚间公告陆续进来，10 分钟内看到就够；六类一次约 8 个请求，按 1.2 秒一个约 10 秒。 */
const TTL = 10 * 60_000
const A_SHARE = '058001001'
/** 「取消」的股东大会（GM_STATE_NAME 原文）：不出。用码点拼，源码里不放中文字面量（决策记录 0034）。 */
const CANCELLED = String.fromCodePoint(0x53d6, 0x6d88)
/** 停复牌报表必须带的市场条件「全部」。 */
const ALL_MARKETS = String.fromCodePoint(0x5168, 0x90e8)
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进失败原因的上游名，同 index.ts 各请求口的名字
const WHAT = '东方财富数据中心'

export const calendarSpec = (): DatasetSpec =>
  describeDataset(CN_CALENDAR, {
    refresh: { kind: 'interval', seconds: TTL / 1000 },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney datacenter-web public data (not an official API): IPOs, lock-up expiries, report dates, dividends, shareholder meetings, suspensions',
    },
  })

type Record_ = Record<string, unknown>

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
/** '2026-10-22 00:00:00' → '2026-10-22'；不是日期是 null。 */
const day = (value: unknown): string | null => {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(typeof value === 'string' ? value : '')
  return match ? match[1]! : null
}
const scaled = (value: unknown, factor: number) => {
  const parsed = num(value)
  return parsed === null ? null : parsed * factor
}

/** 一类的一行 → 0 到 2 件事（分红的登记日与除权日是两件）。认不出的代码记下来，日子不对的跳过。 */
type Mapper = (item: Record_) => CalendarInput[]

const base = (item: Record_, kind: CnCalendarKind, eventDate: string | null, noticeDate: string | null) => ({
  kind,
  eventDate: eventDate ?? '',
  noticeDate,
  symbol: '',
  name: text(item.SECURITY_NAME_ABBR) ?? text(item.SECURITY_NAME) ?? '',
  detail: null as string | null,
  shares: null as number | null,
  amount: null as number | null,
  floatShares: null as number | null,
  price: null as number | null,
})

const inWindow = (date: string | null, from: string, to: string): date is string =>
  date !== null && date >= from && date <= to

type Category = {
  /** 拼进 incomplete 的类别名（英文，给开发者看）。 */
  name: string
  /** 这类取不到时界面上哪几颗药丸标取数失败（calendarMissingNote）。 */
  ids: readonly CalendarCategory[]
  queries: (from: string, to: string) => { report: string; filter: string; sort: string }[]
  map: (from: string, to: string) => Mapper
}

const range = (column: string, from: string, to: string) => `(${column}>='${from}')(${column}<='${to}')`

const CATEGORIES: readonly Category[] = [
  {
    name: 'IPOs',
    ids: ['ipoSubscribe', 'ipoListing'],
    queries: (from, to) => [
      { report: 'RPTA_APP_IPOAPPLY', filter: range('APPLY_DATE', from, to), sort: 'APPLY_DATE' },
      { report: 'RPTA_APP_IPOAPPLY', filter: range('LISTING_DATE', from, to), sort: 'LISTING_DATE' },
    ],
    map: (from, to) => (item) => {
      const price = num(item.ISSUE_PRICE)
      const shares = scaled(item.ISSUE_NUM, 10_000)
      // 募资额：上游给了就用（亿元）；没给但发行股数与发行价都有，按两者相乘（发行价定了、募资额那列还没填的时候）。
      const raised =
        scaled(item.TOTAL_RAISE_FUNDS, 100_000_000) ?? (price !== null && shares !== null ? price * shares : null)
      const out: CalendarInput[] = []
      const apply = day(item.APPLY_DATE)
      if (inWindow(apply, from, to))
        out.push({
          ...base(item, 'ipoSubscribe', apply, null),
          detail: text(item.APPLY_CODE),
          shares,
          amount: raised,
          price,
        })
      const listing = day(item.LISTING_DATE)
      if (inWindow(listing, from, to))
        out.push({
          ...base(item, 'ipoListing', listing, null),
          detail: text(item.MARKET_TYPE_NEW),
          shares,
          amount: raised,
          price,
        })
      return out
    },
  },
  {
    name: 'lock-up expiries',
    ids: ['unlock'],
    queries: (from, to) => [{ report: 'RPT_LIFT_STAGE', filter: range('FREE_DATE', from, to), sort: 'FREE_DATE' }],
    map: () => (item) => {
      const shares = scaled(item.CURRENT_FREE_SHARES, 10_000)
      const ratio = num(item.FREE_RATIO)
      return [
        {
          ...base(item, 'unlock', day(item.FREE_DATE), null),
          detail: text(item.FREE_SHARES_TYPE),
          shares,
          amount: scaled(item.LIFT_MARKET_CAP, 10_000),
          floatShares: shares !== null && ratio !== null && ratio > 0 ? Math.round(shares / ratio) : null,
        },
      ]
    },
  },
  {
    name: 'report dates',
    ids: ['earnings'],
    queries: (from, to) => [
      { report: 'RPT_PUBLIC_BS_APPOIN', filter: range('APPOINT_PUBLISH_DATE', from, to), sort: 'APPOINT_PUBLISH_DATE' },
    ],
    map: () => (item) => [
      {
        ...base(item, 'earnings', day(item.APPOINT_PUBLISH_DATE), day(item.EITIME)),
        detail: text(item.REPORT_TYPE_NAME),
      },
    ],
  },
  {
    name: 'dividends',
    ids: ['dividend'],
    queries: (from, to) => [
      { report: 'RPT_SHAREBONUS_DET', filter: range('EQUITY_RECORD_DATE', from, to), sort: 'EQUITY_RECORD_DATE' },
      { report: 'RPT_SHAREBONUS_DET', filter: range('EX_DIVIDEND_DATE', from, to), sort: 'EX_DIVIDEND_DATE' },
    ],
    map: (from, to) => (item) => {
      const notice = day(item.NOTICE_DATE)
      const detail = text(item.IMPL_PLAN_PROFILE)
      const out: CalendarInput[] = []
      const record = day(item.EQUITY_RECORD_DATE)
      if (inWindow(record, from, to)) out.push({ ...base(item, 'dividendRecord', record, notice), detail })
      const ex = day(item.EX_DIVIDEND_DATE)
      if (inWindow(ex, from, to)) out.push({ ...base(item, 'exDividend', ex, notice), detail })
      return out
    },
  },
  {
    name: 'shareholder meetings',
    ids: ['meeting'],
    queries: (from, to) => [
      { report: 'RPT_GENERALMEETING_DETAIL', filter: range('START_ADJUST_DATE', from, to), sort: 'START_ADJUST_DATE' },
    ],
    map: () => (item) =>
      text(item.GM_STATE_NAME)?.includes(CANCELLED)
        ? []
        : [
            {
              ...base(item, 'meeting', day(item.START_ADJUST_DATE), day(item.NOTICE_DATE)),
              detail: text(item.MEETING_TITLE),
            },
          ],
  },
  {
    name: 'suspensions',
    ids: ['suspension'],
    queries: (from) => [
      {
        report: 'RPT_CUSTOM_SUSPEND_DATA_INTERFACE',
        filter: `(MARKET="${ALL_MARKETS}")(DATETIME='${from}')`,
        sort: 'SUSPEND_START_DATE',
      },
    ],
    map: (from, to) => (item) => {
      const reason = text(item.SUSPEND_REASON)
      const out: CalendarInput[] = []
      const start = day(item.SUSPEND_START_DATE)
      if (inWindow(start, from, to)) out.push({ ...base(item, 'suspend', start, null), detail: reason })
      const resume = day(item.PREDICT_RESUME_DATE)
      if (inWindow(resume, from, to)) out.push({ ...base(item, 'resume', resume, null), detail: reason })
      return out
    },
  },
]

export type CalendarOptions = { url?: string; now?: () => number }

export function createCalendar(provider: Provider, options: CalendarOptions = {}) {
  const url = options.url ?? EASTMONEY_DATACENTER_URL
  const now = options.now ?? Date.now
  const cache = createTableCache(now)

  async function report(name: string, filter: string, sort: string): Promise<Record_[]> {
    const rows: Record_[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const params = new URLSearchParams({
        reportName: name,
        columns: 'ALL',
        pageSize: String(PAGE_SIZE),
        pageNumber: String(page),
        sortColumns: sort,
        sortTypes: '1',
        filter,
        source: 'WEB',
        client: 'WEB',
      })
      const result = await provider.request(
        `${url}?${params.toString()}`,
        (body) => parseDatacenter(name, decodeJson(body), WHAT),
        { headers: { Referer: 'https://data.eastmoney.com/' } },
      )
      rows.push(...result.rows)
      if (page >= result.pages) return rows
    }
    throw new UpstreamError(`${WHAT} ${name} 超过 ${MAX_PAGES} 页还没翻完，接口可能变了`, 'format_changed')
  }

  async function load(from: string, days: number): Promise<{ events: CalendarEvent[]; notes: string[]; at: number }> {
    const { to } = calendarWindow(from, days)
    const events = new Map<string, CalendarEvent>()
    const lost: { name: string; ids: readonly CalendarCategory[]; error: unknown }[] = []
    const outside: string[] = []
    let skipped = 0
    for (const category of CATEGORIES) {
      try {
        const map = category.map(from, to)
        for (const query of category.queries(from, to)) {
          for (const item of await report(query.report, query.filter, query.sort)) {
            if (item.SECURITY_TYPE_CODE !== undefined && item.SECURITY_TYPE_CODE !== A_SHARE) continue
            const code = typeof item.SECURITY_CODE === 'string' ? item.SECURITY_CODE : ''
            const symbol = stockRef(code)
            if (!symbol) {
              outside.push(code)
              continue
            }
            for (const input of map(item)) {
              const event = calendarEvent({ ...input, symbol })
              if (!event) skipped += 1
              else if (!events.has(event.id)) events.set(event.id, event)
            }
          }
        }
      } catch (error) {
        lost.push({ name: category.name, ids: category.ids, error })
      }
    }
    if (lost.length === CATEGORIES.length) throw lost[0]!.error
    const notes = [
      ...lost.map(({ name, ids, error }) =>
        calendarMissingNote(ids, `${name} unavailable: ${error instanceof Error ? error.message : String(error)}`),
      ),
      ...(skipped > 0 ? [`${skipped} rows with unreadable dates skipped`] : []),
      ...[outsideNote([...new Set(outside)])].filter((note): note is string => note !== null),
    ]
    return { events: [...events.values()], notes, at: now() }
  }

  return {
    /**
     * 站在 date 那天（不写是北京时间今天）往后 days 个自然日（不写是 14）的事件。参数已由调用方核对过。
     * date 早于今天是往日回放：上游给的是现在的表（含后来才公告的），这里按公告日滤掉那天还不知道的（visibleAt）。
     */
    async query(requested: string | undefined, days = CN_CALENDAR_DEFAULT_DAYS): Promise<DatasetTable> {
      const from = requested ?? beijingDate(now())
      // 缓存的是窗口里的全部事件（不做 PIT）；PIT 按这一次的「今天」做（#2718 Codex P2：PIT 放在缓存回调里时，午夜前取的实时表
      // 午夜后回放同一天会原样命中，没有公告日的未来事件漏进回放）。
      const all = await cache(`${from}|${days}`, TTL, async () => {
        const { events, notes, at } = await load(from, days)
        return {
          dataset: CN_CALENDAR.id,
          asOf: at,
          availableAt: at,
          source: {
            provider: 'eastmoney',
            fallback: false,
            ...(notes.length > 0 ? { incomplete: notes.join('; ') } : {}),
          },
          rows: events.map(calendarRow),
        }
      })
      if (from >= beijingDate(now())) return all
      return { ...all, rows: visibleAt(parseCalendarRows(all.rows), from).map(calendarRow) }
    },
  }
}
