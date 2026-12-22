// SPDX-License-Identifier: AGPL-3.0-only
// 模拟盘的除权与分红（#2984，TSP P11）在服务一侧的接线：到点了取方案（数据集 cn.events 的分红送转、cn.adjustFactors 的 ETF 比例），
// 交给网关的 corporate（执行包 corp-actions.ts）规划、写台账。这里只取数、定时，不算、不直接写台账。
//
// 什么时候跑：服务起来的第一拍、每天北京时间零点（除权日零点到了才记送转与应收，除权日开盘时持仓就是除权后的样子）、每天 15:05
// （同每日定版净值的定版时刻，nav-view.ts 的 settleOf / 晨报的 settledAt：收盘 15:00 留 5 分钟给上游落定；这一拍补扣当天卖出的红利税）。
// 照 TSP paper.py 的 settle_day（约 1157–1260 行）在盘后跑；多了零点那一拍，所以除权日盘中的持仓、可卖、净值估算点已经是除权后的。
// 取不到方案的写一条「没核对上」（原因原话），不静默跳过；方案按锚定日取两周（cn.events 的窗口），所以服务停了不到一周的补跑得上，再久的补不上（待做）。

import type { CorpEvent, CorpSource } from '@katanaview/ledger'
import { beijingDay, beijingDayStart } from '@katanaview/ledger'
import type { CorpEventsResult, CorpRecorder, CorpTarget } from '@katanaview/execution'
import { previousTradingDay } from '@katanaview/market/rules'
import { CN_EVENTS } from '@katanaview/market/wire/cn/events'
import { CN_ADJUST_FACTORS } from '@katanaview/market/wire/cn/market'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { kindOf, parseRef } from '../exchanges/ashare/symbols.ts'
import { sourceOf, type ReplayScope } from './venues.ts'

const DAY = 86_400_000
/** 每天定版的时刻：北京时间 15:05（同 nav-view.ts 的 settleOf，出处见那里）。 */
const SETTLE_MINUTES = 15 * 60 + 5
/** 往回补几天的方案：cn.events 一次给锚定日那两周（本周一起），再问上周的锚定日，停机一周以内补得上。 */
const CATCH_UP_DAYS = 7
/** ETF 的复权因子比例保留几位小数（TSP paper.py 的 _apply_fills 把份额与成本 round 到 6 位，同量级）。 */
const RATIO_DIGITS = 6

const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** 这一刻属于哪一拍：北京日期加「定版前 / 定版后」。变了就跑一次。 */
export function corpBoundary(now: number): string {
  const day = beijingDay(now)
  return `${day}${now >= beijingDayStart(day) + SETTLE_MINUTES * 60_000 ? '+' : '-'}`
}

const asFund = (instrument: string): boolean => {
  const symbol = parseRef(instrument)
  return symbol !== null && kindOf(symbol)?.kind === 'fund'
}

/** 数（模拟源与东方财富给的是 JSON 数字）写成十进制字符串；没有、不是有限数是 "0"。 */
const decimal = (value: unknown): string => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '0'
  const text = String(value)
  return text.includes('e') ? value.toFixed(10).replace(/0+$/, '').replace(/\.$/, '') : text
}

/** cn.events 的分红送转行 → 方案：一条除权行一个方案；登记日取同一只票、同一方案原文、更早的登记行，没有就是除权日的前一个交易日。 */
export function stockEvents(rows: readonly DatasetRow[], provider: string): Map<string, CorpEvent[]> {
  const out = new Map<string, CorpEvent[]>()
  const records = rows.filter((row) => row.kind === 'dividendRecord')
  for (const row of rows) {
    if (row.kind !== 'dividendEx' || typeof row.symbol !== 'string' || typeof row.tradeDate !== 'string') continue
    const exDate = row.tradeDate
    const record = records
      .filter((item) => item.symbol === row.symbol && item.detail === row.detail && String(item.tradeDate) < exDate)
      .map((item) => String(item.tradeDate))
      .sort()
      .at(-1)
    const report = typeof row.source === 'string' && row.source !== 'sim' ? row.source : null
    const source: CorpSource = { provider, dataset: CN_EVENTS.id, report }
    const event: CorpEvent = {
      instrument: row.symbol,
      asset: 'stock',
      recordDate: record ?? previousTradingDay(exDate, 'cn'),
      exDate,
      // 发放日：数据集没给，按惯例同除权日（corp-actions.ts 文件头）
      payDate: exDate,
      bonusPer10: decimal(row.bonus),
      cashPer10: decimal(row.value),
      plan: typeof row.detail === 'string' ? row.detail : null,
      source,
    }
    const list = out.get(row.symbol) ?? []
    if (!list.some((item) => item.exDate === exDate)) list.push(event)
    out.set(row.symbol, list)
  }
  return out
}

/**
 * cn.adjustFactors 的 ETF 后复权因子 → 方案：每一项跟上一项（最早一项之前是 1）之比就是这次的折算比例。数据集只给合起来的比例，
 * 分不出拆分与派现，所以按比例折算份额（派现也折成份额，同 TSP 股票按因子乘），记录里写着比例，界面写「按复权因子折算」。
 */
export function fundEvents(instrument: string, rows: readonly DatasetRow[], provider: string): CorpEvent[] {
  const sorted = rows
    .filter((row) => typeof row.date === 'number' && typeof row.factor === 'number' && row.factor > 0)
    .sort((a, b) => Number(a.date) - Number(b.date))
  let previous = 1
  return sorted.flatMap((row): CorpEvent[] => {
    const factor = Number(row.factor)
    const ratio = Number((factor / previous).toFixed(RATIO_DIGITS))
    previous = factor
    if (ratio === 1) return []
    const exDate = beijingDay(Number(row.date))
    return [
      {
        instrument,
        asset: 'fund',
        recordDate: previousTradingDay(exDate, 'cn'),
        exDate,
        payDate: exDate,
        bonusPer10: '0',
        cashPer10: '0',
        ratio: decimal(ratio),
        plan: null,
        source: { provider, dataset: CN_ADJUST_FACTORS.id, report: null },
      },
    ]
  })
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createCorpActions(options: {
  scope: ReplayScope
  allowed: readonly string[]
  /** 网关的 corporate（网关起来之前是 null）。 */
  recorder: () => CorpRecorder | null
  transaction: <T>(run: () => T) => T
  log: (message: string) => void
  /** 写了记录之后（推台账给界面）。 */
  changed: () => void
}) {
  const { scope } = options
  let last: string | null = null
  let running = false

  /** 一个品种的方案：股票从 cn.events（按数据源缓存一次跑一份），ETF 从 cn.adjustFactors。 */
  async function load(targets: readonly CorpTarget[], now: number): Promise<Map<string, CorpEventsResult>> {
    const out = new Map<string, CorpEventsResult>()
    const day = beijingDay(now)
    const from = shiftDay(day, -2 * CATCH_UP_DAYS)
    const signal = new AbortController().signal
    const tables = new Map<string, Promise<Map<string, CorpEvent[]>>>()
    // 按品种取一次，同一品种的几个账户共用（#2988 评审：原来按账户逐个写、空仓账户会把别的账户取到的方案盖成空的）。
    // 要不要取：有账户现在有持仓，或者在补跑的窗口里有「没核对上」（那天有持仓、取失败了，之后卖光了也还要补，登记日的持仓享有）。
    // 都不要的品种只为补扣红利税，给空方案。取到的方案交给每个账户，规划按各自除权日之前的批次算，空仓的账户自然记不出东西。
    const byInstrument = new Map<string, CorpTarget[]>()
    for (const target of targets)
      byInstrument.set(target.instrument, [...(byInstrument.get(target.instrument) ?? []), target])
    const since = now - 2 * CATCH_UP_DAYS * DAY
    for (const [instrument, group] of byInstrument) {
      if (!group.some((item) => item.held || (item.unchecked !== null && item.unchecked >= since))) {
        out.set(instrument, { ok: true, events: [], prevCloses: {} })
        continue
      }
      const sourceId = sourceOf(scope, options.allowed, instrument)
      const source = sourceId ? scope.resolve(sourceId, scope.clock) : null
      const fund = asFund(instrument)
      const dataset = fund ? CN_ADJUST_FACTORS.id : CN_EVENTS.id
      const sourceInfo: CorpSource = { provider: sourceId ?? '—', dataset, report: null }
      if (!source?.query) {
        out.set(instrument, {
          ok: false,
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 存进台账的原因原文（同数据源回的原因，不随界面语言变）
          reason: `没有能取 ${dataset} 的数据源（${instrument} 的交易所不在模拟盘的数据源里）`,
          source: sourceInfo,
        })
        continue
      }
      try {
        let events: CorpEvent[]
        if (fund) {
          const table = await source.query(dataset, { symbol: instrument }, signal)
          events = fundEvents(instrument, table.rows, table.source.provider)
        } else {
          let loaded = tables.get(sourceId!)
          if (!loaded) {
            loaded = (async () => {
              const merged = new Map<string, CorpEvent[]>()
              for (const anchor of [shiftDay(day, -CATCH_UP_DAYS), day]) {
                const table = await source.query!(dataset, { date: anchor }, signal)
                for (const [symbol, list] of stockEvents(table.rows, table.source.provider)) {
                  const known = merged.get(symbol) ?? []
                  for (const item of list) if (!known.some((old) => old.exDate === item.exDate)) known.push(item)
                  merged.set(symbol, known)
                }
              }
              return merged
            })()
            tables.set(sourceId!, loaded)
          }
          events = (await loaded).get(instrument) ?? []
        }
        events = events.filter((event) => event.exDate >= from && event.exDate <= day)
        // 参考价要登记日收盘：日 K 里除权日零点之前的最后一根（不复权）；取不到就不写参考价
        const prevCloses: Record<string, string> = {}
        for (const event of events) {
          const bars = await source.feed
            ?.getBars({
              symbol: instrument,
              interval: 'D',
              end: beijingDayStart(event.exDate) - 1,
              limit: 1,
              signal,
            })
            .catch(() => [])
          const close = bars?.at(-1)?.close
          if (close !== undefined && Number.isFinite(close) && close > 0) prevCloses[event.exDate] = decimal(close)
        }
        out.set(instrument, { ok: true, events, prevCloses })
      } catch (error) {
        out.set(instrument, { ok: false, reason: reasonOf(error), source: sourceInfo })
      }
    }
    return out
  }

  async function run(now: number): Promise<number> {
    const recorder = options.recorder()
    if (!recorder) return 0
    const targets = recorder.targets()
    if (targets.length === 0) return 0
    const found = await load(targets, now)
    // 红利税是盘后补扣：15:05 之前跑的这一次只扣前几个交易日的卖出，当天的等盘后那一次
    const today = beijingDayStart(beijingDay(now))
    const settle = today + SETTLE_MINUTES * 60_000
    const taxBefore = now >= settle ? now : today - 1
    // 盘后那一次记在定版时刻之后 1 毫秒（界面写 15:05:00）：算进下一天的净值，不给当天已定版的点添冲正；上午补跑的记在现在
    const taxAt = now >= settle ? settle + 1 : now
    let added = 0
    options.transaction(() => {
      for (const target of targets) {
        const result = recorder.record(target, found.get(target.instrument)!, now, taxBefore, taxAt)
        if (!result.ok) options.log(`除权与分红没记上 ${target.instrument}：${JSON.stringify(result.message)}`)
        else added += result.added ?? 0
      }
    })
    if (added > 0) options.changed()
    return added
  }

  return {
    /** 每拍调（服务的时钟）：跨过零点或 15:05 才跑，一次只跑一个；跑的时候又跨过一拍，跑完接着跑（测试车道的时钟一下拨好几天）。 */
    tick(now: number) {
      if (running || corpBoundary(now) === last) return
      running = true
      const loop = async () => {
        for (let at = now; corpBoundary(at) !== last; at = scope.clock.now()) {
          last = corpBoundary(at)
          await run(at)
        }
      }
      void loop()
        .catch((error: unknown) => options.log(`除权与分红出错：${reasonOf(error)}`))
        .finally(() => {
          running = false
        })
    },
    run,
  }
}
