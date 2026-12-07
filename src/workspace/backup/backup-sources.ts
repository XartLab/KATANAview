// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AlertDraft } from '@katanaview/alerts'
import type { Account, Trade } from '@katanaview/ledger'
import { credentialsClient } from '../../connections/builtin-credentials'
import { customSourceStore } from '../../connections/custom-source-state'
import { customSourcesClient, type CustomSourcesClient } from '../../connections/custom-sources'
import { localService } from '../../connections/local-service'
import { monitorClient, type HealthRule } from '../../connections/monitor'
import { tasksClient, type Task, type TaskInput } from '../../connections/tasks'
import type { Watchlist } from '../../panels/kit/watchlists'
import { workspaceName } from '../../panels/kit/workspace-name'
import { MAX_WORKSPACES, serializeWorkspaceState, type ConsoleWorkspace } from '../model'
import type { ConsoleController } from '../store'
import {
  alertDraft,
  alertEntry,
  ledgerAccountEntry,
  ruleEntry,
  sourceEntry,
  taskEntry,
  taskInput,
  watchlistEntry,
  workspaceEntry,
  type ExistingEntry,
  type LedgerAccountItem,
  type RuleInput,
  type SecretItem,
} from './backup-entries'
import { SECRET_PLACEHOLDER, type CategoryId } from './backup-format'
import type { BatchEntry, RevertStep } from './import-batches'
import type { ImportStep } from './import-plan'

// 备份与导入中心跟本机各处状态打交道的那一层（#2777）：每类从哪读（备份、预览要的现状）、怎么写（新建、换掉）、怎么撤。
// 写入一律走已有的唯一入口：工作区走控制器的 importWorkspaceTab / removeWorkspace / restoreWorkspace，自选走 watchlistAction，
// 告警走 alertAction，台账走 ledgerAction（import.commit 只追加），任务、监控规则、数据源走本机服务各自的接口。不另开旁路。
// 服务那几类（任务、监控规则、数据源、密钥的名字）没连上服务就读不到：备份时那类不能勾，导入时那类整类不导，界面写原因。

export type BackupServices = {
  tasks: Pick<typeof tasksClient, 'list' | 'create' | 'update' | 'remove'>
  monitor: Pick<typeof monitorClient, 'viewOrAbsent' | 'addRule' | 'removeRule'>
  credentials: Pick<typeof credentialsClient, 'list'>
  /** 自定义数据源的客户端；服务没连上是 null。 */
  sources: () => CustomSourcesClient | null
  /** 数据源清单变了：让连接列表重新对一遍（use-custom-sources.ts）。 */
  sourcesChanged: () => void
}

export const liveServices: BackupServices = {
  tasks: tasksClient,
  monitor: monitorClient,
  credentials: credentialsClient,
  sources: () => {
    const endpoint = localService.endpoint()
    return endpoint ? customSourcesClient(endpoint) : null
  },
  sourcesChanged: () => customSourceStore.reload(),
}

export type Collected = { ok: true; items: unknown[] } | { ok: false; reason: 'offline' | 'absent' }

type Context = { controller: ConsoleController; services: BackupServices }

const accounts = (controller: ConsoleController) =>
  (controller.ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (account) => account.deletedAt === null && account.archivedAt === null,
  )

/** 读一类现在本机有的，作为备份的内容。服务那几类读不到回原因。 */
export async function collectCategory({ controller, services }: Context, id: CategoryId): Promise<Collected> {
  const state = controller.store.state
  switch (id) {
    case 'workspaces': {
      // 走存档的序列化（跟「工作区管理 › 导出」同一份），存档里不该有的临时字段不进包。
      const saved = JSON.parse(serializeWorkspaceState(state.workspace)) as { workspaces: unknown[] }
      return { ok: true, items: saved.workspaces }
    }
    case 'watchlists':
      return { ok: true, items: structuredClone(state.prefs.watchlists) }
    case 'alerts':
      return { ok: true, items: structuredClone(state.prefs.alerts.alerts) }
    case 'monitorRules': {
      const view = await services.monitor.viewOrAbsent()
      if (view === null) return { ok: false, reason: 'offline' }
      if (view === 'absent') return { ok: false, reason: 'absent' }
      return { ok: true, items: view.alerts.rules.map(({ id: _id, ...rule }) => rule) }
    }
    case 'tasks': {
      const view = await services.tasks.list()
      return view
        ? { ok: true, items: view.tasks.map((task) => ({ ...taskInput(task) })) }
        : { ok: false, reason: 'offline' }
    }
    case 'sources': {
      const list = await services.sources()?.list()
      return list?.ok
        ? { ok: true, items: list.value.map((item) => ({ text: item.text })) }
        : { ok: false, reason: 'offline' }
    }
    case 'ledger': {
      const exported = await controller.ledger.exportAll()
      return exported.ok
        ? { ok: true, items: [JSON.parse(exported.json) as unknown] }
        : { ok: false, reason: 'offline' }
    }
    case 'secrets':
      return collectSecrets(services)
  }
}

/** 密钥类只列名字：数据源存着的 token、自带助手的 API key、监控通知渠道的地址（地址里带着 token，照 TSP 的 SENSITIVE_PREFERENCE_KEYS 当密钥）。值一律是占位。 */
async function collectSecrets(services: BackupServices): Promise<Collected> {
  const [sources, credentials, monitor] = await Promise.all([
    services.sources()?.list() ?? null,
    services.credentials.list(),
    services.monitor.viewOrAbsent(),
  ])
  if (!sources?.ok && credentials === null && (monitor === null || monitor === 'absent'))
    return { ok: false, reason: 'offline' }
  const items: SecretItem[] = [
    ...(sources?.ok ? sources.value : [])
      .filter((source) => source.tokenStored)
      .map((source): SecretItem => ({
        kind: 'sourceToken',
        ref: source.id,
        name: source.name,
        value: SECRET_PLACEHOLDER,
      })),
    ...(credentials?.credentials ?? []).flatMap((row): SecretItem[] =>
      row.state === 'ok' && row.configured
        ? [{ kind: 'credential', ref: row.slug, name: row.label, value: SECRET_PLACEHOLDER }]
        : [],
    ),
    ...(monitor && monitor !== 'absent' ? monitor.alerts.destinations : []).map((destination): SecretItem => ({
      kind: 'destination',
      ref: destination.id,
      name: destination.name,
      value: SECRET_PLACEHOLDER,
    })),
  ]
  return { ok: true, items }
}

/** 备份页上每类写的条数：台账是账户数（整库一份文件），其余是条目数。 */
export function collectedCount(id: CategoryId, items: readonly unknown[]): number {
  if (id !== 'ledger') return items.length
  const first = items[0] as { records?: { accounts?: { deletedAt?: unknown }[] } } | undefined
  return (first?.records?.accounts ?? []).filter((account) => account.deletedAt === null).length
}

/** 本机这一类现在有的（预览比同名用）；读不到是 null，这一类整类不导。密钥类不跟本机比。 */
export async function existingEntries(
  { controller, services }: Context,
  id: CategoryId,
): Promise<ExistingEntry[] | null> {
  const state = controller.store.state
  switch (id) {
    case 'workspaces':
      return state.workspace.workspaces.map((workspace) => ({ ...workspaceEntry(workspace), ref: workspace.id }))
    case 'watchlists':
      return state.prefs.watchlists.map((list) => ({ ...watchlistEntry(list), ref: list.id }))
    case 'alerts':
      return state.prefs.alerts.alerts.map((alert) => ({ ...alertEntry(alert), ref: alert.id }))
    case 'monitorRules': {
      const view = await services.monitor.viewOrAbsent()
      if (view === null || view === 'absent') return null
      return view.alerts.rules.map((rule) => ({ ...ruleEntry(rule), ref: rule.id }))
    }
    case 'tasks': {
      const view = await services.tasks.list()
      return view ? view.tasks.map((task) => ({ ...taskEntry(task), ref: task.id })) : null
    }
    case 'sources': {
      const list = await services.sources()?.list()
      if (!list?.ok) return null
      return list.value.flatMap((item) => {
        const entry = sourceEntry(item.text)
        return entry ? [{ ...entry, key: item.id, ref: item.id }] : []
      })
    }
    case 'ledger': {
      const trades = controller.ledger.queryAll({ kind: 'trades' }) as Trade[]
      return accounts(controller).map((account) => ({
        ...ledgerAccountEntry(account, trades.filter((trade) => trade.accountId === account.id).length),
        ref: account.id,
        ...(account.source === 'import'
          ? {}
          : { replaceBlocked: t`这个账户不是导入来的（${account.source}），不收导入的成交；可以选「两个都留」` }),
      }))
    }
    case 'secrets':
      return []
  }
}

type Applied = { ok: true; entry: BatchEntry } | { ok: false; message: string }
const failed = (message: string): Applied => ({ ok: false, message })
const OFFLINE = () => t`本机服务没连上`

// ---- 写入 ----

function createWorkspace(controller: ConsoleController, source: ConsoleWorkspace, name: string): string | null {
  const active = controller.store.state.workspace.activeWorkspaceId
  const id = controller.importWorkspaceTab(`ws-${crypto.randomUUID()}`, source)
  if (!id) return null
  // 导入会切过去、名字加「导入」：恢复备份要原来的名字，留在原来那个工作区（批量导入时界面不来回跳）。
  controller.renameWorkspaceTab(id, name)
  controller.activateWorkspace(active)
  return id
}

const FULL_WORKSPACES = () => t`工作区满了（最多 ${MAX_WORKSPACES} 个），先关掉几个再导`

async function applyWorkspace(controller: ConsoleController, step: ImportStep): Promise<Applied> {
  const source = step.row.payload as ConsoleWorkspace
  const label = step.op === 'create' && step.rename ? step.rename : workspaceName(source)
  if (step.op === 'create') {
    const id = createWorkspace(controller, source, label)
    return id
      ? { ok: true, entry: { category: 'workspaces', op: 'created', ref: id, label } }
      : failed(FULL_WORKSPACES())
  }
  const workspaces = controller.store.state.workspace.workspaces
  const index = workspaces.findIndex((item) => item.id === step.ref)
  const previous = workspaces[index]
  if (!previous) return failed(t`本机那个工作区已经不在了`)
  // 先关掉原来的再导入：工作区开满了也换得了；导入失败就把原来的放回原位。
  if (controller.removeWorkspace(previous.id) === null) return failed(t`那个工作区在另一个窗口里开着，先在那边关掉`)
  const id = createWorkspace(controller, source, label)
  if (!id) {
    controller.restoreWorkspace(previous, index)
    return failed(FULL_WORKSPACES())
  }
  const after = controller.store.state.workspace.workspaces
  if (index < after.length - 1) controller.reorderWorkspaceTabs(id, after[index].id)
  return {
    ok: true,
    entry: { category: 'workspaces', op: 'replaced', ref: id, label, previous: { workspace: previous, index } },
  }
}

function applyWatchlist(controller: ConsoleController, step: ImportStep): Applied {
  const source = step.row.payload as Watchlist
  const lists = controller.store.state.prefs.watchlists
  if (step.op === 'replace') {
    const previous = lists.find((list) => list.id === step.ref)
    if (!previous) return failed(t`本机那个列表已经不在了`)
    const result = controller.watchlistAction({ type: 'put', list: { ...source, id: previous.id } })
    if (!result.ok) return failed(result.message ?? '')
    return {
      ok: true,
      entry: { category: 'watchlists', op: 'replaced', ref: previous.id, label: source.name, previous },
    }
  }
  const id = lists.some((list) => list.id === source.id) ? `w-${crypto.randomUUID().slice(0, 8)}` : source.id
  const { autoName: _auto, ...rest } = source
  const list: Watchlist = step.rename ? { ...rest, id, name: step.rename } : { ...source, id }
  const result = controller.watchlistAction({ type: 'put', list })
  if (!result.ok) return failed(result.message ?? '')
  return { ok: true, entry: { category: 'watchlists', op: 'created', ref: id, label: list.name } }
}

function applyAlert(controller: ConsoleController, step: ImportStep): Applied {
  const draft = step.row.payload as AlertDraft
  const label = `${draft.symbol} · ${step.row.detail}`
  if (step.op === 'replace') {
    const previous = controller.store.state.prefs.alerts.alerts.find((alert) => alert.id === step.ref)
    if (!previous) return failed(t`本机那条告警已经不在了`)
    const result = controller.alertAction({ type: 'edit', id: previous.id, patch: draft })
    if (!result.ok) return failed(result.message ?? '')
    return {
      ok: true,
      entry: { category: 'alerts', op: 'replaced', ref: previous.id, label, previous: alertDraft(previous) },
    }
  }
  // 「两个都留」的告警不用改名：同样的条件再建一条。
  const result = controller.alertAction({ type: 'create', ...draft })
  if (!result.ok || !result.id) return failed(result.message ?? '')
  return { ok: true, entry: { category: 'alerts', op: 'created', ref: result.id, label } }
}

async function applyRule(services: BackupServices, step: ImportStep): Promise<Applied> {
  const source = step.row.payload as RuleInput
  const rule = step.op === 'create' && step.rename ? { ...source, name: step.rename } : source
  let previous: HealthRule | undefined
  if (step.op === 'replace') {
    const view = await services.monitor.viewOrAbsent()
    previous = view && view !== 'absent' ? view.alerts.rules.find((item) => item.id === step.ref) : undefined
    if (!previous) return failed(t`本机那条监控规则已经不在了`)
    const removed = await services.monitor.removeRule(previous.id)
    if (!removed.ok) return failed(removed.error)
  }
  const added = await services.monitor.addRule(rule)
  const id = added.ok ? (added.value as { id?: unknown } | null)?.id : undefined
  if (typeof id !== 'string') {
    if (previous) {
      const { id: _old, ...back } = previous
      await services.monitor.addRule(back)
    }
    return failed(added.ok ? t`本机服务的回答形状不对` : added.error)
  }
  if (!previous) return { ok: true, entry: { category: 'monitorRules', op: 'created', ref: id, label: rule.name } }
  const { id: _old, ...back } = previous
  return { ok: true, entry: { category: 'monitorRules', op: 'replaced', ref: id, label: rule.name, previous: back } }
}

const taskFailure = (result: { ok: false; status: number; field?: string }) =>
  result.status === 0 ? OFFLINE() : t`本机服务不收（${result.status}${result.field ? ` · ${result.field}` : ''}）`

async function applyTask(services: BackupServices, step: ImportStep): Promise<Applied> {
  const source = step.row.payload as TaskInput
  const input = step.op === 'create' && step.rename ? { ...source, name: step.rename } : source
  if (step.op === 'replace') {
    const view = await services.tasks.list()
    const previous: Task | undefined = view?.tasks.find((task) => task.id === step.ref)
    if (!previous) return failed(t`本机那个任务已经不在了`)
    const result = await services.tasks.update(previous.id, input)
    if (!result.ok) return failed(taskFailure(result))
    return {
      ok: true,
      entry: { category: 'tasks', op: 'replaced', ref: previous.id, label: input.name, previous: taskInput(previous) },
    }
  }
  const result = await services.tasks.create(input)
  if (!result.ok) return failed(taskFailure(result))
  return { ok: true, entry: { category: 'tasks', op: 'created', ref: result.value.id, label: input.name } }
}

async function applySource(services: BackupServices, step: ImportStep): Promise<Applied> {
  const client = services.sources()
  if (!client) return failed(OFFLINE())
  let text = (step.row.payload as { text: string }).text
  if (step.op === 'replace') {
    const list = await client.list()
    const previous = list.ok ? list.value.find((item) => item.id === step.ref) : undefined
    if (!previous) return failed(t`本机那个数据源已经不在了`)
    const result = await client.update(previous.id, text)
    if (!result.ok) return failed('message' in result ? result.message : t`配置不对`)
    services.sourcesChanged()
    return {
      ok: true,
      entry: { category: 'sources', op: 'replaced', ref: previous.id, label: step.row.label, previous: previous.text },
    }
  }
  if (step.rename) {
    // 换标识让服务来改（导入预览会把原文里的 id 行换掉），不在这里拼 YAML。
    const preview = await client.importPreview({ text, id: step.rename })
    if (!preview.ok) return failed('message' in preview ? preview.message : t`配置不对`)
    text = preview.value.text
  }
  const result = await client.create(text)
  if (!result.ok) return failed('message' in result ? result.message : t`配置不对`)
  services.sourcesChanged()
  return { ok: true, entry: { category: 'sources', op: 'created', ref: result.value.id, label: result.value.name } }
}

function applyLedger(controller: ConsoleController, step: ImportStep, file: string): Applied {
  const item = step.row.payload as LedgerAccountItem
  const name = step.op === 'create' && step.rename ? step.rename : item.name
  let account = step.op === 'replace' ? step.ref : null
  let created: string | null = null
  if (account === null) {
    const made = controller.ledgerAction({
      type: 'account.create',
      name,
      source: 'import',
      currency: item.currency,
      positionMode: item.positionMode,
      costMethod: item.costMethod,
    })
    if (!made.ok || !made.id) return failed(made.message ?? t`建不了账户`)
    account = made.id
    created = made.id
  }
  if (item.trades.length === 0)
    return { ok: true, entry: { category: 'ledger', op: 'ledger', ref: null, label: name, account: created } }
  // 只追加（import.commit）：重复的成交由台账自己去重跳过，整批要么全进要么全不进。
  const outcome = controller.ledgerAction(
    {
      type: 'import.commit',
      account,
      rows: item.trades,
      file: { name: file, rows: item.trades.length, profile: 'katana-backup', timeZone: 'UTC' },
      instruments: item.instruments,
    },
    'import',
  )
  if (!outcome.ok) {
    // 账户是这一次刚建的而成交没进去：把空账户去掉（照台账导入窗的做法）
    if (created) controller.ledgerAction({ type: 'account.delete', account: created })
    return failed(outcome.message)
  }
  return {
    ok: true,
    entry: { category: 'ledger', op: 'ledger', ref: outcome.batchId ?? null, label: name, account: created },
  }
}

/** 做一步写入。失败不抛，回原因（整批里别的照常写）。 */
export async function applyStep({ controller, services }: Context, step: ImportStep, file: string): Promise<Applied> {
  switch (step.row.category) {
    case 'workspaces':
      return applyWorkspace(controller, step)
    case 'watchlists':
      return applyWatchlist(controller, step)
    case 'alerts':
      return applyAlert(controller, step)
    case 'monitorRules':
      return applyRule(services, step)
    case 'tasks':
      return applyTask(services, step)
    case 'sources':
      return applySource(services, step)
    case 'ledger':
      return applyLedger(controller, step, file)
    case 'secrets':
      return failed(t`密钥只有名字，要重填`)
  }
}

// ---- 撤回 ----

type Reverted = { ok: true } | { ok: false; message: string }
const done: Reverted = { ok: true }
const notOk = (message: string): Reverted => ({ ok: false, message })

async function removeCreated(
  { controller, services }: Context,
  entry: Extract<BatchEntry, { op: 'created' }>,
): Promise<Reverted> {
  switch (entry.category) {
    case 'workspaces':
      return controller.removeWorkspace(entry.ref) === null
        ? notOk(t`删不掉：它是最后一个工作区、已经不在了，或在另一个窗口里开着`)
        : done
    case 'watchlists': {
      const result = controller.watchlistAction({ type: 'delete', list: entry.ref })
      return result.ok ? done : notOk(result.message ?? '')
    }
    case 'alerts': {
      const result = controller.alertAction({ type: 'delete', id: entry.ref })
      return result.ok ? done : notOk(result.message ?? '')
    }
    case 'monitorRules': {
      const result = await services.monitor.removeRule(entry.ref)
      return result.ok ? done : notOk(result.error)
    }
    case 'tasks': {
      const result = await services.tasks.remove(entry.ref)
      return result.ok ? done : notOk(taskFailure(result))
    }
    case 'sources': {
      const client = services.sources()
      if (!client) return notOk(OFFLINE())
      const result = await client.remove(entry.ref)
      services.sourcesChanged()
      return result.ok ? done : notOk('message' in result ? result.message : '')
    }
    case 'ledger':
    case 'secrets':
      return done
  }
}

async function restoreReplaced(
  { controller, services }: Context,
  entry: Extract<BatchEntry, { op: 'replaced' }>,
): Promise<Reverted> {
  switch (entry.category) {
    case 'workspaces': {
      const { workspace, index } = entry.previous as { workspace: ConsoleWorkspace; index: number }
      if (controller.removeWorkspace(entry.ref) === null)
        return notOk(t`换不回去：导入的那个工作区删不掉（最后一个、已经不在了，或在另一个窗口里开着）`)
      return controller.restoreWorkspace(workspace, index) ? done : notOk(FULL_WORKSPACES())
    }
    case 'watchlists': {
      const result = controller.watchlistAction({ type: 'put', list: entry.previous as Watchlist })
      return result.ok ? done : notOk(result.message ?? '')
    }
    case 'alerts': {
      const result = controller.alertAction({ type: 'edit', id: entry.ref, patch: entry.previous as AlertDraft })
      return result.ok ? done : notOk(result.message ?? '')
    }
    case 'monitorRules': {
      await services.monitor.removeRule(entry.ref)
      const result = await services.monitor.addRule(entry.previous as RuleInput)
      return result.ok ? done : notOk(result.error)
    }
    case 'tasks': {
      const result = await services.tasks.update(entry.ref, entry.previous as TaskInput)
      return result.ok ? done : notOk(taskFailure(result))
    }
    case 'sources': {
      const client = services.sources()
      if (!client) return notOk(OFFLINE())
      const result = await client.update(entry.ref, entry.previous as string)
      services.sourcesChanged()
      return result.ok ? done : notOk('message' in result ? result.message : '')
    }
    case 'ledger':
    case 'secrets':
      return done
  }
}

/** 台账：撤这一批（记录盖删除时刻，行留着），这一批新建的账户归档（不删）。 */
function revertLedger(controller: ConsoleController, entry: Extract<BatchEntry, { op: 'ledger' }>): Reverted {
  if (entry.ref) {
    const undone = controller.ledgerAction({ type: 'batch.undo', batch: entry.ref })
    if (!undone.ok) return notOk(undone.message)
  }
  if (entry.account) {
    const archived = controller.ledgerAction({
      type: 'account.update',
      account: entry.account,
      patch: { archived: true },
    })
    if (!archived.ok) return notOk(archived.message)
  }
  return done
}

export async function revertStep(context: Context, step: RevertStep): Promise<Reverted> {
  if (step.do === 'remove') return removeCreated(context, step.entry)
  if (step.do === 'restore') return restoreReplaced(context, step.entry)
  return revertLedger(context.controller, step.entry)
}
