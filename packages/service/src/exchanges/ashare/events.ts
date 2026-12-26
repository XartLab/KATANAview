// SPDX-License-Identifier: AGPL-3.0-only
// A 股事件日历 cn.events（标准定义在 market wire/cn/events.ts，归一与分档在 data-engine 的 ashare/events.rs）：东方财富 datacenter-web 的五张报表，
// 2026-12-06 从本机实测、照事实自己写（报表名与列名同 AKShare 的 stock_restricted_release_detail_em、stock_xgsglb_em、stock_fhps_em、
// stock_yysj_em、stock_tfp_em 用的那几张，没有上游文档，待核对）：
// - 限售解禁 RPT_LIFT_STAGE，filter FREE_DATE 区间：CURRENT_FREE_SHARES 是万股、LIFT_MARKET_CAP 是万元（实测 3532.4653 万股 × 30.7 元 = 108446.68 万元），
//   FREE_RATIO 是解禁股占解禁前流通股（小数，实测 3532.47 ÷ (6764.32 − 3532.47) = 1.093）；FREE_SHARES_TYPE 是解禁类型原文。
// - 新股 RPTA_APP_IPOAPPLY：APPLY_DATE 申购日、BALLOT_NUM_DATE 中签号公布日、LISTING_DATE 上市日（未定是 null）、ISSUE_PRICE 发行价（未定价是 null）；
//   按申购日、上市日各问一次（filter 只能「且」）。
// - 分红送转 RPT_SHAREBONUS_DET，filter EX_DIVIDEND_DATE 区间：EQUITY_RECORD_DATE 股权登记日、PRETAX_BONUS_RMB 每 10 股派现（元）、
//   BONUS_IT_RATIO 每 10 股送转（股）、IMPL_PLAN_PROFILE 方案原文。股权登记日在除权日之前一个交易日，所以除权日多取到窗口后 7 天。
// - 业绩披露预约 RPT_PUBLIC_BS_APPOIN，filter APPOINT_PUBLISH_DATE（改期后的最新预约日）区间：REPORT_DATE 报告期。只要 A 股（SECURITY_TYPE_CODE 058001001）。
// - 停复牌 RPT_CUSTOM_SUSPEND_DATA_INTERFACE：filter 必须带 DATETIME（实测不带回 9501「filter参数必须包含DATETIME」），回的是那一天在停的票，
//   所以逐日问：窗口里从周一到「下一个交易日」每个交易日问一次（往后的日子上游只给已公告的预计复牌，停牌开始日更晚的公告多数还没出）；
//   SUSPEND_START_DATE 是停牌日、PREDICT_RESUME_DATE 是预计复牌日（没定是 null，不出复牌事件）、SUSPEND_REASON 是原因原文。
// code=9201 是「没有数据」（空表）；别的非 0 码、没有 result 是失败。哪一类失败，表照样回其余几类，source.incomplete 写哪一类没取到、为什么。
// 请求走东方财富 datacenter-web 那一个请求口（串行、1.2 秒加抖动、熔断，index.ts），一张表按锚定日缓存 30 分钟。

import { ashareEvents } from '@katanaview/data-engine'
import { eventWindow, nextTradingDay, tradingDaysBetween } from '@katanaview/market/cn-events'
import { isTradingDay } from '@katanaview/market/rules'
import { CN_EVENTS, type CnEventCategory, type RawCnEvent } from '@katanaview/market/wire/cn/events'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, networkReason, UpstreamError, type Provider } from '../http.ts'
import { EASTMONEY_DATACENTER_URL } from './dragon-tiger.ts'
import { beijingDate } from './periods.ts'
import { PreparingError, stockRef } from './pools.ts'
import { createTableCache } from './table-cache.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文是失败原因的原文（拼进 UpstreamError 与 source.incomplete，前端原样显示，同别的连接器）与上游的过滤值（市场「全部」），不是界面文案 */

const NO_DATA = 9201
const PAGE_SIZE = 500
/** 一张报表最多翻几页（500 × 10 = 5000 条；年报季两周的业绩预约约一两千条，自定的余量），翻不完写进 incomplete。 */
const MAX_PAGES = 10
/** 一张表缓存多久：这几张表一天变不了几次，逐日问停复牌要十来个请求；自定 30 分钟。 */
const TTL = 30 * 60_000
const DAY = 86_400_000
/** 请求里最多等多久：第一次取要排队问十几次上游（约半分钟），超过这么久就答「还在取」，界面隔几秒再问，不让格子写成超时。 */
const WAIT_MS = 3000
const HEADERS = { Referer: 'https://data.eastmoney.com/' }
const WAN = 10_000

export const REPORTS = {
  unlock: 'RPT_LIFT_STAGE',
  ipo: 'RPTA_APP_IPOAPPLY',
  dividend: 'RPT_SHAREBONUS_DET',
  earnings: 'RPT_PUBLIC_BS_APPOIN',
  suspension: 'RPT_CUSTOM_SUSPEND_DATA_INTERFACE',
} as const satisfies Record<CnEventCategory, string>

export const eventsSpec = (): DatasetSpec =>
  describeDataset(CN_EVENTS, {
    refresh: { kind: 'interval', seconds: 1800 },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney datacenter-web public data (not an official API): lock-up expiries, IPOs, dividends, earnings dates, suspensions',
    },
  })

const changed = (report: string) => new UpstreamError(`东方财富 ${report} 的格式不对，接口可能变了`, 'format_changed')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
/** '2026-12-07 00:00:00' → '2026-12-07'；不是日子是 null。 */
const day = (value: unknown): string | null => {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(typeof value === 'string' ? value : '')
  return match ? match[1] : null
}
const scaled = (value: unknown, scale: number) => {
  const parsed = num(value)
  return parsed === null ? null : Math.round(parsed * scale)
}
const shiftDay = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** 一页 datacenter-web 响应 → 行与总页数。code=9201 是空页；别的非 0 码、没有 result 抛 UpstreamError。 */
export function parseEventsPage(report: string, payload: unknown): { rows: Record<string, unknown>[]; pages: number } {
  const body = payload as { code?: unknown; message?: unknown; result?: unknown } | null
  if (!body || typeof body !== 'object') throw changed(report)
  const code = num(body.code)
  if (code === NO_DATA) return { rows: [], pages: 0 }
  if (code === null) throw changed(report)
  if (code !== 0)
    throw new UpstreamError(
      `东方财富 ${report} 回了错误码 ${code}：${JSON.stringify(typeof body.message === 'string' ? body.message : '')}`,
    )
  const result = body.result as { pages?: unknown; data?: unknown } | null | undefined
  if (!result || typeof result !== 'object' || !Array.isArray(result.data)) throw changed(report)
  if (result.data.some((item) => !item || typeof item !== 'object')) throw changed(report)
  return { rows: result.data as Record<string, unknown>[], pages: num(result.pages) ?? 1 }
}

/** 证券：认得出交易所的写成 600519.XSHG（点一行能联动）；认不出的（B 股等）跳过，不进日历。 */
function security(item: Record<string, unknown>): { symbol: string; name: string } | null {
  const code = text(item.SECURITY_CODE)
  const symbol = code ? stockRef(code) : null
  if (!symbol) return null
  return { symbol, name: text(item.SECURITY_NAME_ABBR) ?? text(item.SECURITY_NAME) ?? code! }
}

export function unlockEvents(items: readonly Record<string, unknown>[]): RawCnEvent[] {
  return items.flatMap((item): RawCnEvent[] => {
    const who = security(item)
    const date = day(item.FREE_DATE)
    if (!who || !date) return []
    return [
      {
        kind: 'unlock',
        ...who,
        date,
        value: scaled(item.LIFT_MARKET_CAP, WAN),
        unit: 'CNY',
        shares: scaled(item.CURRENT_FREE_SHARES, WAN),
        ratio: num(item.FREE_RATIO),
        detail: text(item.FREE_SHARES_TYPE),
        source: REPORTS.unlock,
      },
    ]
  })
}

export function ipoEvents(items: readonly Record<string, unknown>[]): RawCnEvent[] {
  return items.flatMap((item): RawCnEvent[] => {
    const who = security(item)
    if (!who) return []
    const price = num(item.ISSUE_PRICE)
    const at = (kind: 'ipoApply' | 'ipoBallot' | 'ipoListing', value: unknown): RawCnEvent[] => {
      const date = day(value)
      return date ? [{ kind, ...who, date, value: price, unit: 'CNY', source: REPORTS.ipo }] : []
    }
    return [
      ...at('ipoApply', item.APPLY_DATE),
      ...at('ipoBallot', item.BALLOT_NUM_DATE),
      ...at('ipoListing', item.LISTING_DATE),
    ]
  })
}

export function dividendEvents(items: readonly Record<string, unknown>[]): RawCnEvent[] {
  return items.flatMap((item): RawCnEvent[] => {
    const who = security(item)
    if (!who) return []
    const common = {
      ...who,
      value: num(item.PRETAX_BONUS_RMB),
      unit: 'CNY',
      bonus: num(item.BONUS_IT_RATIO),
      detail: text(item.IMPL_PLAN_PROFILE),
      source: REPORTS.dividend,
    }
    const record = day(item.EQUITY_RECORD_DATE)
    const ex = day(item.EX_DIVIDEND_DATE)
    return [
      ...(record ? [{ kind: 'dividendRecord' as const, date: record, ...common }] : []),
      ...(ex ? [{ kind: 'dividendEx' as const, date: ex, ...common }] : []),
    ]
  })
}

export function earningsEvents(items: readonly Record<string, unknown>[]): RawCnEvent[] {
  return items.flatMap((item): RawCnEvent[] => {
    const who = security(item)
    const date = day(item.APPOINT_PUBLISH_DATE)
    if (!who || !date) return []
    return [{ kind: 'earnings', ...who, date, period: day(item.REPORT_DATE), source: REPORTS.earnings }]
  })
}

export function suspensionEvents(items: readonly Record<string, unknown>[]): RawCnEvent[] {
  return items.flatMap((item): RawCnEvent[] => {
    const who = security(item)
    if (!who) return []
    const detail = text(item.SUSPEND_REASON)
    const start = day(item.SUSPEND_START_DATE)
    const resume = day(item.PREDICT_RESUME_DATE)
    return [
      ...(start ? [{ kind: 'suspend' as const, ...who, date: start, detail, source: REPORTS.suspension }] : []),
      ...(resume ? [{ kind: 'resume' as const, ...who, date: resume, detail, source: REPORTS.suspension }] : []),
    ]
  })
}

/** 类别在 incomplete 里的名字（服务端的原因文字，同别的连接器写中文，前端原样显示）。 */
const NAMES: Record<CnEventCategory, string> = {
  unlock: '限售解禁',
  ipo: '新股',
  dividend: '分红送转',
  earnings: '业绩预约',
  suspension: '停复牌',
}

export function createEvents(provider: Provider, options: { url?: string; now?: () => number; waitMs?: number } = {}) {
  const base = options.url ?? EASTMONEY_DATACENTER_URL
  const now = options.now ?? Date.now
  const cache = createTableCache(now)
  const listings = createTableCache<{ symbol: string; name: string }[]>(now)
  const waitMs = options.waitMs ?? WAIT_MS
  /** 取成功过的最近几份：缓存过期后重取的那几十秒里先给旧的，不让格子回到空态。 */
  const lastGood = new Map<string, DatasetTable>()
  /** 正在取的那一次已经问完几类（一共五类），给「还在取」的进度。 */
  const progress = new Map<string, { done: number; total: number }>()

  /** 一张报表翻完；翻到上限还没完记进 truncated。 */
  async function report(
    name: string,
    query: Record<string, string>,
    truncated: string[],
  ): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const params = new URLSearchParams({
        reportName: name,
        columns: 'ALL',
        pageSize: String(PAGE_SIZE),
        pageNumber: String(page),
        source: 'WEB',
        client: 'WEB',
        ...query,
      })
      const result = await provider.request(
        `${base}?${params.toString()}`,
        (body) => parseEventsPage(name, decodeJson(body)),
        {
          headers: HEADERS,
        },
      )
      rows.push(...result.rows)
      if (page >= result.pages) return rows
    }
    truncated.push(name)
    return rows
  }

  const range = (column: string, from: string, to: string) => `(${column}>='${from}')(${column}<='${to}')`

  /** 取一份（同锚定日 30 分钟内共用一次，同时来的共用同一次）。 */
  function load(requested: string | undefined): Promise<DatasetTable> {
    // 定锚的那一刻也是表的 asOf：没写日子时界面按 asOf 的北京日期定锚（cn-events-model.ts 的 anchorOf），两边同一天。
    const at = now()
    const anchor = requested ?? beijingDate(at)
    const window = eventWindow(anchor)
    const from = window.fetchFrom
    const to = window.to
    const key = `${CN_EVENTS.id}/${anchor}`
    return cache(key, TTL, async () => {
      progress.set(key, { done: 0, total: 5 })
      const truncated: string[] = []
      const today = beijingDate(now())
      // 停复牌逐日问到「下一个交易日」为止（见文件头），最晚不过窗口末。
      const lastSuspensionDay = [nextTradingDay(today), to].sort()[0]!
      const suspensionDays: string[] = []
      for (let at = window.from; at <= lastSuspensionDay; at = shiftDay(at, 1))
        if (isTradingDay(at, 'cn')) suspensionDays.push(at)
      const loaders: Record<CnEventCategory, () => Promise<RawCnEvent[]>> = {
        unlock: async () =>
          unlockEvents(await report(REPORTS.unlock, { filter: range('FREE_DATE', from, to) }, truncated)),
        ipo: async () =>
          ipoEvents([
            ...(await report(REPORTS.ipo, { filter: range('APPLY_DATE', from, to) }, truncated)),
            ...(await report(REPORTS.ipo, { filter: range('LISTING_DATE', from, to) }, truncated)),
            ...(await report(REPORTS.ipo, { filter: range('BALLOT_NUM_DATE', from, to) }, truncated)),
          ]),
        dividend: async () =>
          dividendEvents(
            await report(REPORTS.dividend, { filter: range('EX_DIVIDEND_DATE', from, shiftDay(to, 7)) }, truncated),
          ),
        earnings: async () =>
          earningsEvents(
            await report(
              REPORTS.earnings,
              { filter: `${range('APPOINT_PUBLISH_DATE', from, to)}(SECURITY_TYPE_CODE="058001001")` },
              truncated,
            ),
          ),
        suspension: async () => {
          const items: Record<string, unknown>[] = []
          for (const date of suspensionDays)
            items.push(
              ...(await report(REPORTS.suspension, { filter: `(MARKET="全部")(DATETIME='${date}')` }, truncated)),
            )
          return suspensionEvents(items)
        },
      }
      const raw: RawCnEvent[] = []
      const failed: string[] = []
      // 请求口本来就串行：一类一类问，一类失败不影响别的类。
      for (const category of Object.keys(loaders) as CnEventCategory[]) {
        try {
          raw.push(...(await loaders[category]()))
        } catch (error) {
          failed.push(`${NAMES[category]}（${error instanceof Error ? error.message : networkReason(error)}）`)
        }
        progress.get(key)!.done++
      }
      if (failed.length === Object.keys(loaders).length)
        throw new UpstreamError(`东方财富事件日历五类都没取到：${failed.join('；')}`)
      const notes = [
        ...(failed.length > 0 ? [`没取到：${failed.join('；')}`] : []),
        ...(truncated.length > 0 ? [`${[...new Set(truncated)].join('、')} 超过 ${MAX_PAGES} 页没翻完`] : []),
      ]
      const fetchedAt = now()
      return {
        dataset: CN_EVENTS.id,
        asOf: at,
        availableAt: fetchedAt,
        source: {
          provider: 'eastmoney',
          fallback: false,
          ...(notes.length > 0 ? { incomplete: notes.join('；') } : {}),
        },
        rows: eventRows(raw, anchor),
      }
    }).then((table) => {
      lastGood.set(key, table)
      return table
    })
  }

  return {
    // 盘后包次日至今天的已上市新股。只问上市日这一张表，复用事件日历的缓存周期，不取申购和发行价。
    async listingsSince(previous: string) {
      const today = beijingDate(now())
      const from = shiftDay(previous, 1)
      if (from > today || !tradingDaysBetween(from, today).length) return []
      return listings(from + '/' + today, TTL, async () => {
        const truncated: string[] = []
        const rows = await report(REPORTS.ipo, { filter: range('LISTING_DATE', from, today) }, truncated)
        if (truncated.length) throw new UpstreamError('新股上市日列表未取全')
        const unique = new Map<string, string>()
        for (const event of ipoEvents(rows)) {
          if (
            event.kind === 'ipoListing' &&
            event.date >= from &&
            event.date <= today &&
            isTradingDay(event.date, 'cn')
          )
            unique.set(event.symbol, event.name)
        }
        return [...unique].map(([symbol, name]) => ({ symbol, name }))
      })
    },
    /**
     * 服务启动后在后台先取一次（今天的锚）：用户第一次打开看板时多半已经有了。取不到不吭声，等用户问了再报原因。
     */
    warm(): void {
      void load(undefined).catch(() => {})
    },
    /**
     * 等取数最多 waitMs：取完就给；还没取完先给上一次取到的，没有就答「还在取」（PreparingError，界面隔几秒再问、写「取完自动显示」）；
     * 取失败照实抛，不当成还在取。
     */
    async query(requested: string | undefined): Promise<DatasetTable> {
      const key = `${CN_EVENTS.id}/${requested ?? beijingDate(now())}`
      const loading = load(requested)
      let timer: ReturnType<typeof setTimeout> | undefined
      const waited = await Promise.race([
        loading,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), waitMs)
        }),
      ]).finally(() => clearTimeout(timer))
      if (waited) return waited
      const old = lastGood.get(key)
      if (old) return old
      const at = progress.get(key)
      throw new PreparingError('事件日历第一次取，还没取完', at ?? { done: 0, total: null })
    },
  }
}

const BEIJING = 8 * 3_600_000
/**
 * 给引擎的日历比窗口两头各多 CALENDAR_MARGIN_DAYS 天：上游的事件日可能早于窗口（股权登记日），得认出它是交易日、不顺延进窗口；
 * 窗口最后一天的事件要顺延到下一个交易日。长假最长约 9 天，取 15。
 */
const CALENDAR_MARGIN_DAYS = 15

/** 锚定日那两周的事件归一（data-engine）后换成 cn.events 的行；真实源与模拟源共用。 */
export function eventRows(raw: readonly RawCnEvent[], anchor: string): DatasetRow[] {
  const window = eventWindow(anchor)
  const at = (date: string, days: number) =>
    new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
  const calendar = tradingDaysBetween(at(window.from, -CALENDAR_MARGIN_DAYS), at(window.to, CALENDAR_MARGIN_DAYS))
  return ashareEvents(raw, calendar, window, anchor).map((event) => ({
    id: event.id,
    time: Date.parse(`${event.tradeDate}T00:00:00Z`) - BEIJING,
    symbol: event.symbol,
    name: event.name,
    category: event.category,
    kind: event.kind,
    date: event.date,
    tradeDate: event.tradeDate,
    shifted: event.shifted,
    group: event.group,
    value: event.value ?? null,
    unit: event.unit ?? null,
    shares: event.shares ?? null,
    ratio: event.ratio ?? null,
    tier: event.tier ?? null,
    bonus: event.bonus ?? null,
    period: event.period ?? null,
    detail: event.detail ?? null,
    source: event.source,
  }))
}
