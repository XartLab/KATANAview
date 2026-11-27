// SPDX-License-Identifier: AGPL-3.0-only
// A 股监控规则的服务端判定（#2169）：页面关着也照常跑（决策记录 0041：判定在服务里）。
// 每隔一段时间（默认 30 秒）按规则要用的数据取一轮：全市场快照 cn.snapshot、涨停池 cn.limitUp、炸板池 cn.broken、跌停池 cn.limitDown、
// 板块表 cn.fundFlow、板块成分 cn.boardMembers、盘口异动 cn.changes（不用的不取），合成判定的输入（@katanaview/alerts 的 createAshareEngine），
// 命中的写成事件（monitor/events.ts）交给通知路由：重要级别是 action（推到所有开着的渠道或自己点的），普通与警告是 notice（只进通知中心，点了渠道才推）。
// 只在连续竞价里判（午休、集合竞价、盘后、休市不判，#2169 已定）；放量的「上一张快照」不跨午休。
// 取不到的数据：用它的规则这一轮不判（原因进日志），别的规则照常；板块成分取不到的不退化成全市场。

import {
  createAshareEngine,
  type AshareEngine,
  type AshareRule,
  type BoardRow,
  type ChangeRow,
  type MarketRow,
} from '@katanaview/alerts'
import type { Instrument } from '@katanaview/market/instruments'
import { sessionOf } from '@katanaview/market/rules'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { AlertStore } from '../alerts/store.ts'
import type { SourceScope } from '../sources.ts'
import type { EventLog } from './events.ts'
import { hitText } from './ashare-message.ts'

/**
 * 轮询间隔：30 秒，跟 cn.changes 自己的刷新间隔一致（exchanges/ashare/changes.ts 的 CHANGES_REFRESH_SECONDS），快照与池子在上游缓存 60 秒，
 * 取得更勤只是命中缓存。TSP 的放量轮询是 6 秒一轮（自己的行情源），这里受上游缓存限制。起步值，待定（测量票 #2240：30 秒里上游到底新增多少、漏不漏没量过）。
 */
export const ASHARE_MONITOR_INTERVAL_MS = 30_000

const BEIJING = 8 * 3_600_000

/** sessionOf 只读场所，但它的参数是完整的品种：造一个只有场所有意义的（同 watch/cn-watch.ts）。 */
const PROBE: Instrument = {
  ref: 'PROBE.XSHG',
  code: 'PROBE',
  symbol: 'PROBE',
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: 'PROBE',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
}

/** 此刻在连续竞价里（9:30 到 11:30、13:00 到 14:57）吗。 */
export const inContinuousTrading = (now: number): boolean => sessionOf(PROBE, now)?.phase === 'continuous'

/** 当前连续竞价时段的起点（毫秒）：上午 9:30、下午 13:00（北京时间）。放量的开盘保护用。 */
export function sessionStartOf(now: number): number {
  const day = Math.floor((now + BEIJING) / 86_400_000) * 86_400_000 - BEIJING
  const minutes = Math.floor(((now + BEIJING) % 86_400_000) / 60_000)
  return day + (minutes < 12 * 60 ? 9 * 60 + 30 : 13 * 60) * 60_000
}

const today = (now: number) => new Date(now + BEIJING).toISOString().slice(0, 10)

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 规则要不要涨停池、炸板池、跌停池：用到池子标记或封单额的条件，或封单类规则。 */
const POOL_FIELDS = new Set(['limitUp', 'broken', 'limitDown', 'sealAmount'])
const needsPools = (rule: AshareRule) =>
  rule.type === 'ladder' || rule.conditions.some((condition) => POOL_FIELDS.has(condition.field))
const needsSnapshot = (rule: AshareRule) =>
  rule.type === 'price' || rule.type === 'market' || rule.type === 'ladder' || rule.type === 'volume_delta'

/** 异动规则要从 cn.changes 取哪几类：回封要同时看封涨停板与打开涨停板。 */
function changeTypes(rules: readonly AshareRule[]): string[] {
  const types = new Set<string>()
  for (const rule of rules)
    if (rule.type === 'abnormal')
      for (const event of rule.events) {
        if (event === 'resealed') {
          types.add('limit_up_seal')
          types.add('limit_up_open')
        } else types.add(event)
      }
  return [...types].sort((a, b) => a.localeCompare(b))
}

export type AshareMonitorOptions = {
  scope: Pick<SourceScope, 'clock' | 'sources' | 'resolve'>
  store: Pick<AlertStore, 'ashareRules'>
  events: Pick<EventLog, 'append'>
  /** 轮询间隔（测试里用）；默认 ASHARE_MONITOR_INTERVAL_MS。 */
  intervalMs?: number
  /** 此刻的毫秒时间戳（判交易时段、给事件记时）；默认 scope.clock.now。 */
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export type AshareMonitor = {
  /** 规则增、改、删了：忘掉它的冷却与状态，马上判一轮（已经满足条件的不用等下一个间隔）。不给 id 只判一轮。 */
  changed(ruleId?: string): void
  /** 等在飞的这一轮完（测试、车道拨时钟后用）。 */
  settled(): Promise<void>
  close(): void
}

/** 有 cn.snapshot 的、已就绪的数据源；没有返回 null（没连 A 股、或连着但没就绪）。 */
function sourceOf(scope: AshareMonitorOptions['scope']): { info: SourceInfo; source: ServedSource } | null {
  const info = scope.sources
    .list()
    .find((item) => item.state === 'ready' && item.datasets?.some((dataset) => dataset.id === 'cn.snapshot'))
  if (!info) return null
  const source = scope.resolve(info.id, scope.clock)
  return source?.query ? { info, source } : null
}

export function createAshareMonitor(options: AshareMonitorOptions): AshareMonitor {
  const { scope, store, events } = options
  const clock = scope.clock
  const log = options.log ?? (() => {})
  const interval = options.intervalMs ?? ASHARE_MONITOR_INTERVAL_MS
  const nowOf = options.now ?? (() => clock.now())
  const engine: AshareEngine = createAshareEngine()
  const abort = new AbortController()
  let inflight: Promise<void> | null = null
  let again = false
  let closed = false

  const tryTable = async (
    what: string,
    source: ServedSource,
    dataset: string,
    params: Record<string, unknown>,
  ): Promise<DatasetTable | null> => {
    try {
      return await source.query!(dataset, params, abort.signal)
    } catch (error) {
      if (!abort.signal.aborted) log(`ashare monitor: ${what} could not be read`, error)
      return null
    }
  }

  const marketRow = (row: DatasetRow): MarketRow => ({
    symbol: str(row.symbol),
    name: str(row.name),
    last: num(row.last),
    changePercent: num(row.changePercent),
    amount: num(row.amount),
    volume: num(row.volume),
    turnoverRate: num(row.turnoverRate),
    volumeRatio: num(row.volumeRatio),
    marketCap: num(row.marketCap),
    floatMarketCap: num(row.floatMarketCap),
    sealAmount: null,
    limitUp: false,
    broken: false,
    limitDown: false,
  })

  /** 快照加三个池子的标记与封单额：池子里的票快照里没有时（快照取不到、或刚上市）用池子自己的价与涨跌幅造一行。 */
  function merge(
    snapshot: DatasetTable | null,
    pools: { up: DatasetTable | null; broken: DatasetTable | null; down: DatasetTable | null } | null,
  ): MarketRow[] | null {
    if (!snapshot && !pools) return null
    const rows = new Map<string, MarketRow>()
    for (const row of snapshot?.rows ?? []) {
      const made = marketRow(row)
      if (made.symbol) rows.set(made.symbol, made)
    }
    const mark = (table: DatasetTable | null, apply: (row: MarketRow, source: DatasetRow) => void) => {
      for (const source of table?.rows ?? []) {
        const symbol = str(source.symbol)
        if (!symbol) continue
        let row = rows.get(symbol)
        if (!row) {
          row = { ...marketRow({ ...source, last: source.price }), symbol }
          rows.set(symbol, row)
        }
        apply(row, source)
      }
    }
    mark(pools?.up ?? null, (row, source) => {
      row.limitUp = true
      row.sealAmount = num(source.sealAmount)
    })
    mark(pools?.broken ?? null, (row) => {
      row.broken = true
    })
    mark(pools?.down ?? null, (row, source) => {
      row.limitDown = true
      row.sealAmount = num(source.sealAmount)
    })
    return [...rows.values()]
  }

  const run = async () => {
    const now = nowOf()
    const rules = store.ashareRules().filter((rule) => rule.enabled)
    if (rules.length === 0) return
    // 只在连续竞价里判；休市的日子 sessionOf 给的也不是 continuous。
    if (!inContinuousTrading(now)) return
    const found = sourceOf(scope)
    const wantsData = rules.some((rule) => rule.type !== 'date')
    if (!found && wantsData) return
    const source = found?.source

    const wantSnapshot = rules.some(needsSnapshot)
    const wantPools = rules.some(needsPools)
    const wantBoards = rules.some((rule) => rule.type === 'sector')
    const memberBoards = [
      ...new Set(rules.flatMap((rule) => (rule.scope === 'sector' && rule.board ? [rule.board.code] : []))),
    ]
    const wantChanges = changeTypes(rules)
    const load = async <T>(wanted: boolean, make: (source: ServedSource) => Promise<T>, none: T): Promise<T> =>
      wanted && source ? make(source) : none

    const [snapshot, up, broken, down, concept, industry, changes, members] = await Promise.all([
      load(wantSnapshot, (item) => tryTable('cn.snapshot', item, 'cn.snapshot', {}), null),
      load(wantPools, (item) => tryTable('cn.limitUp', item, 'cn.limitUp', {}), null),
      load(wantPools, (item) => tryTable('cn.broken', item, 'cn.broken', {}), null),
      load(wantPools, (item) => tryTable('cn.limitDown', item, 'cn.limitDown', {}), null),
      load(wantBoards, (item) => tryTable('cn.fundFlow', item, 'cn.fundFlow', { type: 'concept' }), null),
      load(wantBoards, (item) => tryTable('cn.fundFlow', item, 'cn.fundFlow', { type: 'industry' }), null),
      load(wantChanges.length > 0, (item) => tryTable('cn.changes', item, 'cn.changes', { types: wantChanges }), null),
      Promise.all(
        memberBoards.map(
          async (code) =>
            [
              code,
              source ? await tryTable(`cn.boardMembers ${code}`, source, 'cn.boardMembers', { board: code }) : null,
            ] as const,
        ),
      ),
    ])
    if (closed) return

    const rows = wantSnapshot || wantPools ? merge(snapshot, wantPools ? { up, broken, down } : null) : null
    const boardTables = [concept, industry].filter((table): table is DatasetTable => table !== null)
    const boards: BoardRow[] | null =
      wantBoards && boardTables.length > 0
        ? boardTables.flatMap((table) =>
            table.rows.map((row) => ({
              code: str(row.code),
              name: str(row.name),
              changePercent: num(row.changePercent),
              leader: str(row.leader) || null,
            })),
          )
        : null
    const changeRows: ChangeRow[] | null = changes
      ? changes.rows.flatMap((row) =>
          typeof row.time === 'number' && str(row.symbol)
            ? [
                {
                  time: row.time,
                  symbol: str(row.symbol),
                  name: str(row.name),
                  type: str(row.type),
                  price: num(row.price),
                  changePercent: num(row.changePercent),
                },
              ]
            : [],
        )
      : null
    const memberMap = new Map(
      members.flatMap(([code, table]) =>
        table ? [[code, new Set(table.rows.map((row) => str(row.symbol)).filter(Boolean))] as const] : [],
      ),
    )

    const hits = engine.evaluate(rules, {
      at: now,
      today: today(now),
      rows,
      snapshotAt: snapshot ? snapshot.asOf : null,
      sessionStart: sessionStartOf(now),
      boards,
      members: memberMap,
      changes: changeRows,
    })
    for (const hit of hits) {
      const rule = rules.find((item) => item.id === hit.ruleId)
      if (!rule) continue
      events.append({
        tier: rule.severity === 'critical' ? 'action' : 'notice',
        code: 'alert.ashare',
        subject: rule.name,
        detail: hitText(rule, hit),
        ref: rule.id,
        ...(rule.to ? { to: rule.to } : {}),
        at: hit.at,
      })
    }
  }

  /** 一次只跑一轮：这一轮没取完又来了 tick，等它完了再跑一轮（拨时钟拨得快时不丢这一刻的事）。 */
  const start = () => {
    inflight = run()
      .catch((error: unknown) => log('ashare monitor: a round failed', error))
      .finally(() => {
        inflight = null
        if (again && !closed) {
          again = false
          start()
        }
      })
  }
  const tick = () => {
    if (closed) return
    if (inflight) again = true
    else start()
  }

  const stopTimer = clock.every(interval, tick)
  const unsubscribe = scope.sources.subscribe(tick)

  return {
    changed(ruleId) {
      if (ruleId) engine.reset(ruleId)
      tick()
    },
    settled: async () => {
      while (inflight) await inflight
    },
    close() {
      closed = true
      abort.abort()
      stopTimer()
      unsubscribe()
    },
  }
}
