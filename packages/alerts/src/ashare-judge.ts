// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// A 股监控规则的判定（#2169）：一轮行情进来，哪些规则命中了什么。纯函数加一份引擎自己的状态（冷却、边缘、窗口历史、上一张快照），不碰时钟、网络、DOM。
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d，2026-11-27 读）：backend/app/strategy/monitor.py 的 MonitorRuleEngine
// （_evaluate_rule、_evaluate_ladder、_evaluate_volume_delta、_evaluate_sector_rule、date 规则的评估）、backend/app/services/sector_monitor.py 的
// 窗口涨幅（_window_change、历史留 31 分钟、容差 90 秒）、backend/app/services/quote_service.py 的 _update_volume_delta（相邻两张快照的成交量差）、
// backend/app/services/abnormal_moves.py 的 build_intraday（盘中异动的优先级与分类）；Python 译成 TypeScript。
// 原许可证（上游 LICENSE 原文）：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 跟 TSP 不一样的地方：
// - 输入是 cn.snapshot 加涨停池的行（MarketRow），不是 polars 的 enriched 表；板块涨幅直接取板块表的值（cn.fundFlow），TSP 是按成分求平均，
//   所以没有「有效成分 ≥5 只且覆盖 ≥80%」这一关（上游给的就是板块自己的涨幅）。
// - 一轮里同一条规则命中超过 5 只时合成一条（TSP 只有轮询放量与策略类这样做；全市场规则第一轮就可能命中上百只，这里一律合并），
//   冷却期仍按每只各记一份，下一轮同样的几只不会再报；合并的那条另有一份按规则的冷却（TSP monitor.py:1629 的 _volume_delta_batch 键，只轮询放量有，
//   这里套在所有合并上），冷却期里不再出合并消息。
// - 异动类（cn.changes）是一行一件事，不是状态：新出现的行才报；服务重启时已有的行不补报（只认引擎起来之后、规则生效之后发生的）。
// - 判定只管「命中了什么」；推送的文字由服务拼（服务端目前只有中文一版）。

import {
  dateRuleInWindow,
  daysUntil,
  type AshareAbnormalEvent,
  type AshareCondition,
  type AshareFlagField,
  type AshareRule,
  type AshareSeverity,
  type AshareVolumeMetric,
} from './ashare-rules.ts'

/** 一只票这一刻的行：cn.snapshot 的列，加它在涨停池、炸板池、跌停池里的标记与封单额；取不到的列是 null。 */
export type MarketRow = {
  symbol: string
  name: string
  last: number | null
  changePercent: number | null
  amount: number | null
  volume: number | null
  turnoverRate: number | null
  volumeRatio: number | null
  marketCap: number | null
  floatMarketCap: number | null
  sealAmount: number | null
  limitUp: boolean
  broken: boolean
  limitDown: boolean
}

/** 板块表的一行（cn.fundFlow）。 */
export type BoardRow = { code: string; name: string; changePercent: number | null; leader: string | null }

/** cn.changes 的一行。 */
export type ChangeRow = {
  time: number
  symbol: string
  name: string
  type: string
  price: number | null
  changePercent: number | null
}

export type AshareInput = {
  /** 此刻（毫秒）。 */
  at: number
  /** 北京时间的今天，YYYY-MM-DD。 */
  today: string
  /** 全市场快照这一轮的行（带池子标记）；取不到是 null，依赖它的规则这一轮不判。 */
  rows: readonly MarketRow[] | null
  /** 这张快照取到的时刻：同一张表重复给时不变，引擎据此只在新快照出现时算一次成交量差。 */
  snapshotAt: number | null
  /** 当前连续竞价时段的起点（毫秒，09:30 或 13:00）：上一张快照早于它，这一轮的成交量差无效（开盘保护）。 */
  sessionStart: number
  boards: readonly BoardRow[] | null
  /** 规则用到的板块（新浪板块代码）→ 成分；取不到的板块不在里面，规则这一轮不判（不退化成全市场）。 */
  members: ReadonlyMap<string, ReadonlySet<string>>
  changes: readonly ChangeRow[] | null
}

export type HitDetail =
  | { kind: 'conditions'; flags: AshareFlagField[] }
  | { kind: 'seal'; direction: 'up' | 'down'; sealAmount: number; threshold: number }
  | { kind: 'volume'; metric: AshareVolumeMetric; delta: number; threshold: number; spanSeconds: number }
  | {
      kind: 'sector'
      trigger: 'changePct' | 'momentum'
      direction: 'up' | 'down'
      threshold: number
      windowMinutes: number
      value: number
      boardCode: string
      leader: string | null
    }
  | { kind: 'change'; event: AshareAbnormalEvent; time: number }
  | { kind: 'date'; remindDate: string; remainDays: number; symbols: string[] }
  /** 同一条规则一轮里命中很多只，合成一条：count 是总数，names 是前几只的名字。 */
  | {
      kind: 'batch'
      of: 'conditions' | 'seal' | 'volume' | 'change'
      count: number
      names: string[]
      metric?: AshareVolumeMetric
      threshold?: number
      spanSeconds?: number
    }

export type AshareHit = {
  ruleId: string
  ruleName: string
  severity: AshareSeverity
  at: number
  /** 空串是合并的多只，或板块、日期这类不对着一只票的。 */
  symbol: string
  name: string
  price: number | null
  changePercent: number | null
  /** 同一条规则同一类事件的键：事件流里同键的合并。 */
  type: string
  detail: HitDetail
}

export type AshareEngine = {
  evaluate(rules: readonly AshareRule[], input: AshareInput): AshareHit[]
  /** 规则改了、删了：它的冷却与板块的边缘状态忘掉（已见的异动是各规则共用的，不忘；旧行靠规则的 armedAt 挡住）。 */
  reset(ruleId: string): void
}

/** 一轮里同一条规则命中超过这么多只就合成一条：照 TSP 轮询放量的 5。 */
export const BATCH_OVER = 5
/** 合并的消息里列几只的名字：照 TSP 轮询放量的 8。 */
export const BATCH_NAMES = 8
/** 板块涨幅的历史留多久、取窗口起点时容多少误差：照 TSP sector_monitor（31 分钟、90 秒；窗口最长 15 分钟，多留一倍有余）。 */
const HISTORY_MS = 31 * 60_000
const WINDOW_TOLERANCE_MS = 90_000
/** 已见的异动行记多久：上游只给当天的表，留两天足够认出重复。 */
const SEEN_KEEP_MS = 2 * 86_400_000
const DAY = 86_400_000
const BEIJING = 8 * 3_600_000

const sep = '\u0000'
const dayOf = (time: number) => Math.floor((time + BEIJING) / DAY)

const compare = (op: string, left: number, right: number): boolean => {
  switch (op) {
    case '>':
      return left > right
    case '>=':
      return left >= right
    case '<':
      return left < right
    case '<=':
      return left <= right
    case '==':
      return left === right
    default:
      return left !== right
  }
}

/** 一条条件在这一行上成不成立：数是空的不成立（TSP 的 polars 比较里 null 也是不成立）。 */
function holds(condition: AshareCondition, row: MarketRow): boolean {
  if (condition.op === 'truth') return row[condition.field]
  const value = row[condition.field]
  return value !== null && compare(condition.op, value, condition.value)
}

/** 规则里的板块在板块表里的那一行：先认代码，代码对不上再认名字（界面上让人填名字，同名的板块只取第一个）。 */
const boardOf = (boards: readonly BoardRow[], target: { code: string; name: string }) =>
  boards.find((item) => item.code === target.code) ?? boards.find((item) => item.name === target.name)

const isSt = (name: string) => name.toUpperCase().includes('ST')

type Candidate = {
  symbol: string
  name: string
  price: number | null
  changePercent: number | null
  detail: HitDetail
  /** 冷却期的键里的事件类型（同一只票不同事件互不压制）。 */
  type: string
}

export function createAshareEngine(): AshareEngine {
  const lastFire = new Map<string, number>()
  // 板块：边缘状态（上一轮条件成不成立）与涨幅历史。
  const sectorState = new Map<string, boolean>()
  const sectorHistory = new Map<string, [number, number][]>()
  let historyDay: string | null = null
  // 成交量差：上一张快照与算出来的差。
  let previous: Map<string, [number, number]> | null = null
  let previousAt: number | null = null
  let previousDay: string | null = null
  let delta = new Map<string, [number, number]>()
  let span = 0
  // 这个差只对刚来的那张快照有效：同一张表再判一次（别的数据源刷新了、轮询比快照勤）不能把同一个差再报一遍。
  let deltaFresh = false
  // 异动：已见的行、这个交易日里打开过涨停的票、引擎起来的时刻。
  const seenChanges = new Map<string, number>()
  const opened = new Map<string, number>()
  let startedAt: number | null = null

  const cooling = (rule: AshareRule, key: string, at: number) => {
    const last = lastFire.get(key)
    return last !== undefined && at - last < rule.cooldownSeconds * 1000
  }

  /** 冷却过滤、合并、记冷却，出命中。 */
  function fire(
    rule: AshareRule,
    candidates: readonly Candidate[],
    at: number,
    batchOf: 'conditions' | 'seal' | 'volume' | 'change',
    extra: Partial<Extract<HitDetail, { kind: 'batch' }>> = {},
  ): AshareHit[] {
    const fresh = candidates.filter((item) => !cooling(rule, [rule.id, item.symbol, item.type].join(sep), at))
    const base = { ruleId: rule.id, ruleName: rule.name, severity: rule.severity, at }
    // 合并的那条自己有冷却（TSP monitor.py:1629 的 (rule_id, "_volume_delta_batch", "volume_delta") 键）：全市场放量时每一轮总有新的一批票过线，
    // 只按每只票记冷却的话合并消息每轮都出。被它压住的这一轮，票不记冷却：冷却期过后还在放量的照样报。
    const batchKey = [rule.id, '_batch', batchOf].join(sep)
    if (fresh.length > BATCH_OVER && cooling(rule, batchKey, at)) return []
    for (const item of fresh) lastFire.set([rule.id, item.symbol, item.type].join(sep), at)
    if (fresh.length > BATCH_OVER) {
      lastFire.set(batchKey, at)
      return [
        {
          ...base,
          symbol: '',
          name: '',
          price: null,
          changePercent: null,
          type: `${fresh[0]!.type}${sep}batch`,
          detail: {
            kind: 'batch',
            of: batchOf,
            count: fresh.length,
            names: fresh.slice(0, BATCH_NAMES).map((item) => item.name || item.symbol),
            ...extra,
          },
        },
      ]
    }
    return fresh.map((item) => ({
      ...base,
      symbol: item.symbol,
      name: item.name,
      price: item.price,
      changePercent: item.changePercent,
      type: item.type,
      detail: item.detail,
    }))
  }

  /** 范围：null 是全市场；空集是「没有可盯的」（分组空了、板块取不到），一律不判，绝不退化成全市场（TSP fail-closed）。 */
  function scopeOf(rule: AshareRule, members: AshareInput['members']): ReadonlySet<string> | null {
    switch (rule.scope) {
      case 'all':
        return null
      case 'symbols':
      case 'watchlist_group':
        return new Set(rule.symbols)
      case 'sector':
        return rule.board ? (members.get(rule.board.code) ?? new Set()) : new Set()
    }
  }

  const scoped = (rows: readonly MarketRow[], scope: ReadonlySet<string> | null) =>
    scope === null ? rows : rows.filter((row) => scope.has(row.symbol))

  /** 照 TSP _update_volume_delta：相邻两张快照的成交量（手）与成交额（元）差；跨日清空；上一张早于时段起点无效；变小（口径跳变）的丢掉。 */
  function updateDelta(input: AshareInput) {
    if (previousDay !== input.today) {
      previous = null
      previousAt = null
      previousDay = input.today
      delta = new Map()
    }
    if (!input.rows || input.snapshotAt === null || input.snapshotAt === previousAt) return
    deltaFresh = true
    const current = new Map<string, [number, number]>()
    for (const row of input.rows) if (row.volume !== null) current.set(row.symbol, [row.volume, row.amount ?? 0])
    if (previous && previousAt !== null && previousAt >= input.sessionStart) {
      const next = new Map<string, [number, number]>()
      for (const [symbol, [volume, amount]] of current) {
        const before = previous.get(symbol)
        if (before && volume >= before[0] && amount >= before[1] && volume > before[0])
          next.set(symbol, [(volume - before[0]) / 100, amount - before[1]])
      }
      delta = next
      span = Math.max((input.snapshotAt - previousAt) / 1000, 0.001)
    } else delta = new Map()
    previous = current
    previousAt = input.snapshotAt
  }

  function evaluateConditions(rule: AshareRule, input: AshareInput, rows: readonly MarketRow[]): AshareHit[] {
    const scope = scopeOf(rule, input.members)
    if (scope?.size === 0) return []
    const candidates: Candidate[] = []
    for (const row of scoped(rows, scope)) {
      const results = rule.conditions.map((condition) => holds(condition, row))
      const hit = rule.logic === 'or' ? results.some(Boolean) : results.every(Boolean)
      if (!hit) continue
      // 命中的布尔条件（op 为 truth 且为真的），消息里先写它们（TSP：以实际命中的信号开头）。
      const flags = rule.conditions.flatMap((condition, index) =>
        condition.op === 'truth' && results[index] ? [condition.field] : [],
      )
      candidates.push({
        symbol: row.symbol,
        name: row.name,
        price: row.last,
        changePercent: row.changePercent,
        type: rule.type,
        detail: { kind: 'conditions', flags },
      })
    }
    return fire(rule, candidates, input.at, 'conditions')
  }

  /** 照 TSP _evaluate_ladder：封单大于 0 且不高于线，涨停池是炸板预警、跌停池是翘板预警；封单量要五档，这里只有封单额。 */
  function evaluateSeal(rule: AshareRule, input: AshareInput, rows: readonly MarketRow[]): AshareHit[] {
    const scope = scopeOf(rule, input.members)
    if (scope?.size === 0) return []
    const up = rule.direction === 'up'
    const candidates: Candidate[] = []
    for (const row of scoped(rows, scope)) {
      if (!(up ? row.limitUp : row.limitDown)) continue
      const seal = row.sealAmount
      if (seal === null || !(seal > 0) || seal > rule.threshold) continue
      candidates.push({
        symbol: row.symbol,
        name: row.name,
        price: row.last,
        changePercent: row.changePercent,
        type: 'ladder',
        detail: { kind: 'seal', direction: up ? 'up' : 'down', sealAmount: seal, threshold: rule.threshold },
      })
    }
    return fire(rule, candidates, input.at, 'seal', { threshold: rule.threshold })
  }

  /** 照 TSP _evaluate_volume_delta（含基础过滤）。 */
  function evaluateVolume(rule: AshareRule, input: AshareInput, rows: readonly MarketRow[]): AshareHit[] {
    if (!deltaFresh || delta.size === 0) return []
    const scope = scopeOf(rule, input.members)
    if (scope?.size === 0) return []
    const filter = rule.basicFilter
    const amountMetric = rule.metric === 'amount'
    const line = amountMetric ? rule.thresholdAmount : rule.thresholdVolume
    const passes = (row: MarketRow) => {
      const above = (value: number | null, min: number | null) => min === null || (value !== null && value >= min)
      const below = (value: number | null, max: number | null) => max === null || (value !== null && value <= max)
      return (
        above(row.last, filter.priceMin) &&
        below(row.last, filter.priceMax) &&
        above(row.amount, filter.amountMin) &&
        above(row.marketCap, filter.marketCapMin) &&
        above(row.floatMarketCap, filter.floatCapMin) &&
        below(row.floatMarketCap, filter.floatCapMax) &&
        !(filter.excludeSt && isSt(row.name))
      )
    }
    const hits: { row: MarketRow; value: number }[] = []
    for (const row of scoped(rows, scope)) {
      const change = delta.get(row.symbol)
      if (!change || !passes(row)) continue
      const value = amountMetric ? change[1] : change[0]
      if (value >= line) hits.push({ row, value })
    }
    hits.sort((a, b) => b.value - a.value)
    return fire(
      rule,
      hits.map(({ row, value }) => ({
        symbol: row.symbol,
        name: row.name,
        price: row.last,
        changePercent: row.changePercent,
        type: 'volume_delta',
        detail: { kind: 'volume', metric: rule.metric, delta: value, threshold: line, spanSeconds: span },
      })),
      input.at,
      'volume',
      { metric: rule.metric, threshold: line, spanSeconds: span },
    )
  }

  /** 板块这一刻的涨幅与历史：窗口涨幅 = 现在减去窗口之前那一刻（最近的、不晚于窗口起点的点，早于起点超过 90 秒算没有）。 */
  function windowChange(
    history: readonly [number, number][],
    now: number,
    windowMinutes: number,
    current: number,
  ): number | null {
    const cutoff = now - windowMinutes * 60_000
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const [time, value] = history[index]!
      if (time <= cutoff) return time < cutoff - WINDOW_TOLERANCE_MS ? null : current - value
    }
    return null
  }

  function recordBoards(rules: readonly AshareRule[], input: AshareInput) {
    if (historyDay !== input.today) {
      historyDay = input.today
      sectorHistory.clear()
    }
    if (!input.boards) return
    const wanted = new Map(rules.flatMap((rule) => rule.targets.map((target) => [target.code, target] as const)))
    for (const [code, target] of wanted) {
      const board = boardOf(input.boards, target)
      if (!board || board.changePercent === null) continue
      const history = sectorHistory.get(code) ?? []
      history.push([input.at, board.changePercent])
      while (history.length > 0 && history[0]![0] < input.at - HISTORY_MS) history.shift()
      sectorHistory.set(code, history)
    }
  }

  /** 照 TSP _evaluate_sector_rule：边缘触发（上一轮不成立、这一轮成立才报；第一轮只记状态）。 */
  function evaluateSector(rule: AshareRule, input: AshareInput): AshareHit[] {
    if (!input.boards) return []
    const hits: AshareHit[] = []
    const direction = rule.direction === 'down' ? 'down' : 'up'
    for (const target of rule.targets) {
      const board = boardOf(input.boards, target)
      const stateKey = [rule.id, target.code].join(sep)
      if (!board || board.changePercent === null) continue
      const value =
        rule.sectorTrigger === 'changePct'
          ? board.changePercent
          : windowChange(sectorHistory.get(target.code) ?? [], input.at, rule.windowMinutes, board.changePercent)
      const condition =
        value !== null && (direction === 'up' ? value >= rule.thresholdPct : value <= -rule.thresholdPct)
      const before = sectorState.get(stateKey)
      sectorState.set(stateKey, condition)
      if (before === undefined || before || !condition) continue
      const type = `sector_${rule.sectorTrigger}_${direction}`
      const key = [rule.id, target.code, type].join(sep)
      if (cooling(rule, key, input.at)) continue
      lastFire.set(key, input.at)
      hits.push({
        ruleId: rule.id,
        ruleName: rule.name,
        severity: rule.severity,
        at: input.at,
        symbol: '',
        name: board.name,
        price: null,
        changePercent: board.changePercent,
        type: `${type}${sep}${target.code}`,
        detail: {
          kind: 'sector',
          trigger: rule.sectorTrigger,
          direction,
          threshold: rule.thresholdPct,
          windowMinutes: rule.windowMinutes,
          value: value!,
          boardCode: target.code,
          leader: board.leader,
        },
      })
    }
    return hits
  }

  /** 新出现的异动行：先按时间排，认出「回封」（同一天里这只票先打开涨停、后又封回）；已见的行不再出。 */
  function newChanges(input: AshareInput): { row: ChangeRow; event: AshareAbnormalEvent }[] {
    if (!input.changes) return []
    for (const [key, time] of seenChanges) if (time < input.at - SEEN_KEEP_MS) seenChanges.delete(key)
    for (const [symbol, time] of opened) if (dayOf(time) < dayOf(input.at)) opened.delete(symbol)
    const found: { row: ChangeRow; event: AshareAbnormalEvent }[] = []
    for (const row of [...input.changes].sort((a, b) => a.time - b.time)) {
      const key = `${row.type}|${row.symbol}|${row.time}`
      if (seenChanges.has(key)) continue
      seenChanges.set(key, row.time)
      let event = row.type as AshareAbnormalEvent
      if (row.type === 'limit_up_open') opened.set(row.symbol, row.time)
      else if (row.type === 'limit_up_seal') {
        const at = opened.get(row.symbol)
        if (at !== undefined && dayOf(at) === dayOf(row.time)) {
          opened.delete(row.symbol)
          event = 'resealed'
        }
      }
      found.push({ row, event })
    }
    return found
  }

  function evaluateChanges(
    rule: AshareRule,
    input: AshareInput,
    found: readonly { row: ChangeRow; event: AshareAbnormalEvent }[],
  ): AshareHit[] {
    const scope = scopeOf(rule, input.members)
    if (scope?.size === 0) return []
    const since = Math.max(rule.armedAt, startedAt ?? input.at)
    const candidates: Candidate[] = found
      // 回封同时也是一次「封涨停板」：挂了任一类的规则都认；两类都挂的只报一次，写成回封。
      .flatMap(({ row, event }) => {
        const matched = rule.events.includes(event) ? event : rule.events.find((item) => item === row.type)
        return matched && row.time >= since && (scope === null || scope.has(row.symbol))
          ? [{ row, event: matched }]
          : []
      })
      .map(({ row, event }) => ({
        symbol: row.symbol,
        name: row.name,
        price: row.price,
        changePercent: row.changePercent,
        type: event,
        detail: { kind: 'change', event, time: row.time },
      }))
    return fire(rule, candidates, input.at, 'change')
  }

  /** 照 TSP evaluate_date_rules：提醒窗口里每天最多一次（键带日期，隔天重新算）。 */
  function evaluateDate(rule: AshareRule, input: AshareInput): AshareHit[] {
    if (!rule.remindDate || !dateRuleInWindow(rule.remindDate, rule.leadDays, input.today)) return []
    const key = [rule.id, `_date_${input.today}`, 'date'].join(sep)
    if (lastFire.has(key)) return []
    for (const old of lastFire.keys()) if (old.startsWith(`${rule.id}${sep}_date_`) && old !== key) lastFire.delete(old)
    lastFire.set(key, input.at)
    const single = rule.symbols.length === 1 ? rule.symbols[0]! : ''
    return [
      {
        ruleId: rule.id,
        ruleName: rule.name,
        severity: rule.severity,
        at: input.at,
        symbol: single,
        name: '',
        price: null,
        changePercent: null,
        type: 'date_reminder',
        detail: {
          kind: 'date',
          remindDate: rule.remindDate,
          remainDays: daysUntil(rule.remindDate, input.today) ?? 0,
          symbols: rule.symbols,
        },
      },
    ]
  }

  return {
    evaluate(rules, input) {
      startedAt ??= input.at
      const enabled = rules.filter((rule) => rule.enabled)
      // 用不着成交量差就不记上一张快照：以后建了规则，从建的那一刻之后的第一张快照起算，不拿很久以前的当上一张。
      if (enabled.some((rule) => rule.type === 'volume_delta')) updateDelta(input)
      else {
        previous = null
        previousAt = null
        delta = new Map()
        deltaFresh = false
      }
      recordBoards(
        enabled.filter((rule) => rule.type === 'sector'),
        input,
      )
      const found = enabled.some((rule) => rule.type === 'abnormal') ? newChanges(input) : []
      const hits: AshareHit[] = []
      for (const rule of enabled) {
        switch (rule.type) {
          case 'price':
          case 'market':
            if (input.rows) hits.push(...evaluateConditions(rule, input, input.rows))
            break
          case 'ladder':
            if (input.rows) hits.push(...evaluateSeal(rule, input, input.rows))
            break
          case 'volume_delta':
            if (input.rows) hits.push(...evaluateVolume(rule, input, input.rows))
            break
          case 'sector':
            hits.push(...evaluateSector(rule, input))
            break
          case 'abnormal':
            hits.push(...evaluateChanges(rule, input, found))
            break
          case 'date':
            hits.push(...evaluateDate(rule, input))
            break
        }
      }
      deltaFresh = false
      return hits
    },
    reset(ruleId) {
      const prefix = `${ruleId}${sep}`
      for (const map of [lastFire, sectorState])
        for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key)
    },
  }
}
