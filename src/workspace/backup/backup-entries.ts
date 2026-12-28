// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { decodeAlerts, type AlertDraft, type PriceAlert, watchDraftOf } from '@katanaview/alerts'
import {
  parseBackup,
  type Account,
  type InstrumentInput,
  type InstrumentSpec,
  type LedgerRecords,
  type Trade,
  type TradeInput,
} from '@katanaview/ledger'
import type { HealthRule } from '../../connections/service/monitor'
import { parseTask, type TaskInput } from '../../connections/sources/tasks'
import { describeRule } from '../../panels/kit/alerts/alerts'
import { triggerName } from '../../panels/run-center/task-runs-model'
import { decodeWatchlists, type Watchlist } from '../../panels/kit/symbol/watchlists'
import { workspaceName } from '../../panels/kit/workspace-name'
import { decodeWorkspaceState, WORKSPACE_VERSION, type ConsoleWorkspace } from '../model'
import type { CategoryId } from './backup-format'

// 每一类的条目怎么认（#2925）：一条导入的东西是什么（payload，写入用的规范形状）、按什么算「同名」（key）、给人看什么（label、detail）、
// 内容一样不一样（fingerprint；一样的就跳过，不算冲突）。读包与读本机现状都走这里，同名判断两边用同一个 key。
// 条目坏了（读不出、字段不对）的不报错整包，单条标「跳过：读不出」，其余照常。

/** 导入的一条：能写的是 entry，不写的是 skip（带原因）。 */
export type IncomingRow =
  | { kind: 'entry'; key: string; label: string; detail: string; fingerprint: string | null; payload: unknown }
  | { kind: 'skip'; reason: SkipReason; label: string; detail: string }
export type SkipReason = 'invalid' | 'adapterAccount' | 'install'

/** 本机已有的一条：ref 是本机的标识（工作区 id、列表 id、告警 id、任务 id、数据源 id、规则 id、台账账户 id）。 */
export type ExistingEntry = {
  key: string
  label: string
  detail: string
  fingerprint: string | null
  ref: string
  /** 这一条不能「换成导入的」时写为什么（台账：只有导入来的账户收得了导入的成交）。 */
  replaceBlocked?: string
  /** 本机这一条是空的（没有品种的自选列表）：冲突默认换成导入的（import-plan.ts 的 choiceOf）。 */
  empty?: boolean
  /** 不能「两个都留」（同一个名字只能有一份：偏好的一组、保险箱里的一个名字）。 */
  single?: boolean
}

/** 台账按账户导入（只追加，走 import.commit）：账户的设置、这个账户没删的成交、成交用到的品种规格；委托与资金流水只计数（不随这条路导入）。 */
export type LedgerAccountItem = {
  name: string
  currency: string
  positionMode: Account['positionMode']
  costMethod: Account['costMethod']
  trades: TradeInput[]
  instruments: InstrumentInput[]
  /** 这个账户在原库里另有的委托与资金流水条数（不导，预览里写出来）。 */
  left: { orders: number; cashflows: number }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 键排好序的 JSON：同样的内容不管键的先后，指纹一样。 */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (isRecord(value))
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

const invalid = (label: string): IncomingRow => ({ kind: 'skip', reason: 'invalid', label, detail: t`读不出这一条` })
const textOr = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value : fallback)

// ---- 工作区 ----

const panelCount = (workspace: ConsoleWorkspace) =>
  workspace.layout.panes.reduce((sum, pane) => sum + pane.widgets.length, 0)

export function workspaceEntry(workspace: ConsoleWorkspace): Omit<ExistingEntry, 'ref'> {
  const count = panelCount(workspace)
  // 面板导入时换新 id，内容比不出「一样」：同名一律算冲突，让人选。
  return {
    key: workspaceName(workspace).trim(),
    label: workspaceName(workspace),
    detail: t`${count} 个面板`,
    fingerprint: null,
  }
}

function workspaceRow(item: unknown): IncomingRow {
  const label = isRecord(item) ? textOr(item.name, t`工作区`) : t`工作区`
  if (!isRecord(item) || typeof item.id !== 'string') return invalid(label)
  // 单个工作区放进一份存档里，过一遍导入工作区的那套校验（decodeWorkspaceState），不另写一份。
  const state = decodeWorkspaceState(
    JSON.stringify({ version: WORKSPACE_VERSION, activeWorkspaceId: item.id, workspaces: [item] }),
  )
  const workspace = state?.workspaces[0]
  if (!workspace) return invalid(label)
  return { kind: 'entry', ...workspaceEntry(workspace), payload: workspace }
}

// ---- 自选 ----

const watchlistFingerprint = (list: Watchlist) => {
  const { id: _id, ...rest } = list
  return stableJson(rest)
}

export function watchlistEntry(list: Watchlist): Omit<ExistingEntry, 'ref'> {
  const count = list.items.length
  return {
    key: list.name.trim(),
    label: list.name,
    detail: t`${count} 个品种`,
    fingerprint: watchlistFingerprint(list),
    ...(count === 0 ? { empty: true } : {}),
  }
}

function watchlistRow(item: unknown): IncomingRow {
  const label = isRecord(item) ? textOr(item.name, t`自选列表`) : t`自选列表`
  const lists = decodeWatchlists([item])
  const list = lists.length === 1 && isRecord(item) && lists[0].id === item.id ? lists[0] : null
  if (!list) return invalid(label)
  return { kind: 'entry', ...watchlistEntry(list), payload: list }
}

// ---- 价格告警 ----

/** 同一个品种、同一个条件、同样的价位（通道的上沿、移动的窗口）算同一条告警。 */
const alertKey = (alert: PriceAlert) =>
  [
    alert.symbol,
    alert.condition,
    alert.price,
    alert.upper ?? '',
    alert.window ?? '',
    ...(alert.watch ? [stableJson(watchDraftOf(alert.watch))] : []),
  ].join(' ')

export const alertDraft = (alert: PriceAlert): AlertDraft => ({
  symbol: alert.symbol,
  condition: alert.condition,
  price: alert.price,
  upper: alert.upper,
  window: alert.window,
  repeat: alert.repeat,
  expiresAt: alert.expiresAt,
  note: alert.note,
  ...(alert.sound ? { sound: alert.sound } : {}),
  ...(alert.watch ? { watch: watchDraftOf(alert.watch) } : {}),
})

export function alertEntry(alert: PriceAlert): Omit<ExistingEntry, 'ref'> {
  return {
    key: alertKey(alert),
    label: alert.symbol,
    detail: describeRule(alert, (value) => String(value)),
    fingerprint: stableJson({
      repeat: alert.repeat,
      expiresAt: alert.expiresAt,
      note: alert.note,
      ...(alert.sound ? { sound: alert.sound } : {}),
    }),
  }
}

function alertRow(item: unknown): IncomingRow {
  const label = isRecord(item) ? textOr(item.symbol, t`告警`) : t`告警`
  const alert = decodeAlerts({ alerts: [item], log: [] }).alerts[0]
  if (!alert) return invalid(label)
  return { kind: 'entry', ...alertEntry(alert), payload: alertDraft(alert) }
}

// ---- 监控规则 ----

const METRICS: readonly HealthRule['metric'][] = ['errors', 'latencyP95']
const TIERS: readonly HealthRule['tier'][] = ['action', 'notice', 'record']
export type RuleInput = Omit<HealthRule, 'id'>

export function ruleEntry(rule: RuleInput): Omit<ExistingEntry, 'ref'> {
  const metric = rule.metric === 'errors' ? t`错误数` : t`延迟 P95`
  return {
    key: rule.name.trim(),
    label: rule.name,
    detail: `${rule.target} · ${metric} ≥ ${rule.threshold}`,
    fingerprint: stableJson({ target: rule.target, metric: rule.metric, threshold: rule.threshold, tier: rule.tier }),
  }
}

function ruleRow(item: unknown): IncomingRow {
  const label = isRecord(item) ? textOr(item.name, t`监控规则`) : t`监控规则`
  if (
    !isRecord(item) ||
    typeof item.name !== 'string' ||
    !item.name.trim() ||
    typeof item.target !== 'string' ||
    !METRICS.includes(item.metric as HealthRule['metric']) ||
    typeof item.threshold !== 'number' ||
    !Number.isFinite(item.threshold) ||
    !TIERS.includes(item.tier as HealthRule['tier'])
  )
    return invalid(label)
  const rule: RuleInput = {
    name: item.name,
    target: item.target,
    metric: item.metric as HealthRule['metric'],
    threshold: item.threshold,
    tier: item.tier as HealthRule['tier'],
  }
  return { kind: 'entry', ...ruleEntry(rule), payload: rule }
}

// ---- 无人值守任务 ----

export const taskInput = (task: TaskInput): TaskInput => ({
  name: task.name,
  prompt: task.prompt,
  credential: task.credential,
  tools: task.tools,
  writes: task.writes,
  trigger: task.trigger,
  missed: task.missed,
  caps: task.caps,
  push: task.push,
  enabled: task.enabled,
})

export function taskEntry(task: TaskInput): Omit<ExistingEntry, 'ref'> {
  // 触发方式的说法跟运行中心的任务表同一份（task-runs-model.ts）。
  return {
    key: task.name.trim(),
    label: task.name,
    detail: triggerName(task.trigger),
    fingerprint: stableJson(taskInput(task)),
  }
}

function taskRow(item: unknown): IncomingRow {
  const label = isRecord(item) ? textOr(item.name, t`任务`) : t`任务`
  // 备份里的任务带着原来的 id 与建立时刻；parseTask 要它们才认，写入时只用 TaskInput 那几项。
  const task = parseTask(isRecord(item) ? { id: 'imported', createdAt: 0, ...item } : item)
  if (!task || !task.name.trim()) return invalid(label)
  const input = taskInput(task)
  return { kind: 'entry', ...taskEntry(input), payload: input }
}

// ---- 数据源（按配置接的自定义数据源，配置原文） ----

/** 配置原文里的 id 与 name（顶层的 `id:`、`name:` 两行）；服务存的、导出的 .yaml 都是这样写的。 */
export function sourceHead(text: string): { id: string | null; name: string | null } {
  const line = (key: string) => {
    const match = new RegExp(`^${key}:[ \\t]*(.+?)[ \\t]*$`, 'm').exec(text)
    return match ? match[1].replace(/^(['"])(.*)\1$/, '$2') : null
  }
  return { id: line('id'), name: line('name') }
}

export function sourceEntry(text: string): Omit<ExistingEntry, 'ref'> | null {
  const { id, name } = sourceHead(text)
  if (!id) return null
  return { key: id, label: name ?? id, detail: id, fingerprint: text.trim() }
}

function sourceRow(item: unknown): IncomingRow {
  const text = isRecord(item) && typeof item.text === 'string' ? item.text : null
  const entry = text === null ? null : sourceEntry(text)
  if (!entry || text === null) return invalid(t`数据源`)
  return { kind: 'entry', ...entry, payload: { text } }
}

// ---- 交易台账 ----

const toTradeInput = (trade: Trade): TradeInput => ({
  instrument: trade.instrument,
  side: trade.side,
  qty: trade.qty,
  price: trade.price,
  time: trade.time,
  kind: trade.kind,
  execId: trade.execId,
  orderId: trade.orderId,
  fees: trade.fees,
  liquidity: trade.liquidity,
  positionSide: trade.positionSide,
  effectHint: trade.effectHint,
  note: trade.note,
})

const toInstrumentInput = (spec: InstrumentSpec): InstrumentInput => ({
  ref: spec.ref,
  kind: spec.kind,
  base: spec.base,
  quote: spec.quote,
  tickSize: spec.tickSize,
  contractSize: spec.contractSize,
  qtyStep: spec.qtyStep,
  ...(spec.dustBelow ? { dustBelow: spec.dustBelow } : {}),
  allowShort: spec.allowShort,
})

/** 整库备份（@katanaview/ledger 的 backup.ts）拆成按账户的条目：只拆手工与导入的账户，交易所、回放、模拟账户的记录由适配器写，不从文件导。 */
export function ledgerRows(records: LedgerRecords): IncomingRow[] {
  const live = <T extends { deletedAt: number | null }>(list: T[]) => list.filter((item) => item.deletedAt === null)
  const specs = new Map(live(records.instruments).map((spec) => [spec.ref, spec]))
  return live(records.accounts).map((account): IncomingRow => {
    if (account.source !== 'manual' && account.source !== 'import')
      return {
        kind: 'skip',
        reason: 'adapterAccount',
        label: account.name,
        detail: t`${account.source} 账户的记录由适配器写，不从文件导入`,
      }
    const trades = live(records.trades)
      .filter((trade) => trade.accountId === account.id)
      .sort((a, b) => a.time - b.time || a.seq - b.seq)
    const refs = [...new Set(trades.map((trade) => trade.instrument))]
    const item: LedgerAccountItem = {
      name: account.name,
      currency: account.currency,
      positionMode: account.positionMode,
      costMethod: account.costMethod,
      trades: trades.map(toTradeInput),
      instruments: refs.flatMap((ref) => (specs.has(ref) ? [toInstrumentInput(specs.get(ref)!)] : [])),
      left: {
        orders: live(records.orders).filter((order) => order.accountId === account.id).length,
        cashflows: live(records.cashflows).filter((flow) => flow.accountId === account.id).length,
      },
    }
    const count = item.trades.length
    return {
      kind: 'entry',
      key: account.name.trim(),
      label: account.name,
      detail: t`${count} 笔成交 · ${account.currency}`,
      fingerprint: null,
      payload: item,
    }
  })
}

export function ledgerAccountEntry(account: Account, trades: number): Omit<ExistingEntry, 'ref'> {
  return {
    key: account.name.trim(),
    label: account.name,
    detail: t`${trades} 笔成交 · ${account.currency}`,
    fingerprint: null,
  }
}

function ledgerItemRows(item: unknown): IncomingRow[] {
  const parsed = parseBackup(JSON.stringify(item))
  if (!parsed.ok) return [invalid(t`交易台账`)]
  return ledgerRows(parsed.records)
}

// ---- 偏好 ----

/**
 * 偏好按组导（个人偏好存档 katana.console.prefs.v1 的键，加各面板的模板 katana.console.templates.v1）：一组一条，同名就是同一组。
 * 不进备份的：连接（在本机服务里）、自选（单独一类）、Agent 的授权（授不授权是人当场定的，不从文件来，决策记录 0018）、
 * 最近用过的、教程看没看过、检查模式这些只跟这台电脑这会儿有关的。
 */
export const PREF_GROUPS = {
  appearance: ['appearance', 'language', 'translate', 'translations', 'agentReplyLanguage', 'displayZone'],
  hotkeys: ['hotkeys'],
  sound: ['sound', 'soundEvents', 'voice', 'alertPrefs'],
  library: [
    'indicatorFavorites',
    'symbolFavorites',
    'timeframeFolds',
    'customIntervals',
    'replayTemplates',
    'indicatorTemplates',
    'workspaceTemplates',
    'templateFavorites',
    'drawingTools',
    'myTools',
    'userPages',
    'scripts',
    'screens',
  ],
  trading: ['confirmAbove', 'nativeBracketAttach', 'tradeAccount', 'viewAccount', 'targets', 'closeMute'],
  notes: ['symbolNotes'],
  datasets: ['datasetSources'],
  panelTemplates: [],
} as const
export type PrefGroup = keyof typeof PREF_GROUPS
export const PREF_GROUP_IDS = Object.keys(PREF_GROUPS) as PrefGroup[]
/** 一组偏好：values 是这一组的键与值；panelTemplates 一组的值是整份面板模板库。 */
export type PrefItem = { group: PrefGroup; values: Record<string, unknown> }

export const prefGroupName = (group: PrefGroup): string =>
  ({
    appearance: t`外观、语言与时区`,
    hotkeys: t`快捷键`,
    sound: t`声音与提醒`,
    library: t`收藏、模板与脚本`,
    trading: t`交易`,
    notes: t`品种笔记`,
    datasets: t`数据集来源`,
    panelTemplates: t`面板模板`,
  })[group]

export function prefEntry(item: PrefItem): Omit<ExistingEntry, 'ref'> {
  const count = Object.keys(item.values).length
  return {
    key: item.group,
    label: prefGroupName(item.group),
    detail: item.group === 'panelTemplates' ? t`${count} 类面板` : t`${count} 项`,
    fingerprint: stableJson(item.values),
    single: true,
  }
}

function prefRow(item: unknown): IncomingRow {
  if (!isRecord(item) || !PREF_GROUP_IDS.includes(item.group as PrefGroup) || !isRecord(item.values))
    return invalid(t`偏好`)
  const group = item.group as PrefGroup
  const allowed: readonly string[] = PREF_GROUPS[group]
  const values = Object.fromEntries(
    Object.entries(item.values).filter(([key]) => group === 'panelTemplates' || allowed.includes(key)),
  )
  const prefs: PrefItem = { group, values }
  return { kind: 'entry', ...prefEntry(prefs), payload: prefs }
}

// ---- 扩展（只有清单） ----

export type ExtensionItem = { id: string; name: string; version: string | null }

export function extensionEntry(item: ExtensionItem): Omit<ExistingEntry, 'ref'> {
  return { key: item.id, label: item.name, detail: item.version ?? '', fingerprint: item.version ?? '' }
}

function extensionRow(item: unknown): IncomingRow {
  if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string') return invalid(t`扩展`)
  const extension: ExtensionItem = {
    id: item.id,
    name: item.name,
    version: typeof item.version === 'string' ? item.version : null,
  }
  return { kind: 'entry', ...extensionEntry(extension), payload: extension }
}

/** 一类导入的东西 → 一行一条（台账整库拆成按账户的多行）。 */
export function incomingRows(category: CategoryId, items: readonly unknown[]): IncomingRow[] {
  switch (category) {
    case 'workspaces':
      return items.map(workspaceRow)
    case 'prefs':
      return items.map(prefRow)
    case 'extensions':
      return items.map(extensionRow)
    case 'watchlists':
      return items.map(watchlistRow)
    case 'alerts':
      return items.map(alertRow)
    case 'monitorRules':
      return items.map(ruleRow)
    case 'tasks':
      return items.map(taskRow)
    case 'sources':
      return items.map(sourceRow)
    case 'ledger':
      return items.flatMap(ledgerItemRows)
    case 'secrets':
      // 密钥的条目在信封里，要口令由本机服务解开才看得到名字（import-session.ts 的 previewSecrets）。
      return []
  }
}
