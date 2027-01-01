// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_USER_PAGES, pageHasSecret } from '../../analysis/user-page'
import { t } from '@lingui/core/macro'
import type { AlertAction, AlertBook, AlertDraft } from '@katanaview/alerts'
import type { ActionResult } from '../../panels/kit/types'
import type { Account, Trade } from '@katanaview/ledger'
import { customSourceStore } from '../../connections/sources/custom-source-state'
import { customSourcesClient, type CustomSourcesClient } from '../../connections/sources/custom-sources'
import { alertMirror } from '../../connections/service/alerts-mirror'
import { secretsClient, type SecretsClient } from '../../connections/service/backup-secrets'
import { packsClient, type PacksView } from '../../connections/service/packs'
import { localService } from '../../connections/service/local-service'
import { monitorClient, type HealthRule } from '../../connections/service/monitor'
import { tasksClient, type Task, type TaskInput } from '../../connections/sources/tasks'
import type { Watchlist } from '../../panels/kit/symbol/watchlists'
import { workspaceName } from '../../panels/kit/workspace-name'
import { decodeIndicatorTemplates } from '../../panels/kit/settings/indicator-templates'
import {
  MAX_WORKSPACES,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type ConsoleWorkspace,
  type StoragePort,
} from '../model'
import { PREFS_STORAGE_KEY, TEMPLATE_STORAGE_KEY, type ConsoleController } from '../store'
import { readLibrary, SCRIPT_STORAGE_KEY, writeLibrary, editLibrary } from '../script-storage'
import { decodeSavedScripts, MAX_SAVED_SCRIPTS, type SavedScript } from '../../analysis/script/library'
import { textHash } from '../../analysis/text-hash'
import {
  alertDraft,
  alertEntry,
  extensionEntry,
  ledgerAccountEntry,
  PREF_GROUP_IDS,
  PREF_GROUPS,
  prefEntry,
  ruleEntry,
  sourceEntry,
  stableJson,
  taskEntry,
  taskInput,
  watchlistEntry,
  workspaceEntry,
  type ExistingEntry,
  type LedgerAccountItem,
  type PrefItem,
  type RuleInput,
} from './backup-entries'
import type { CategoryId } from './backup-format'
import type { BatchEntry, RevertStep } from './import-batches'
import type { ImportStep } from './import-plan'

// 备份与导入中心跟本机各处状态打交道的那一层（#2925）：每类从哪读（备份、预览要的现状）、怎么写（新建、换掉）、怎么撤。
// 写入一律走已有的唯一入口：工作区走控制器的 importWorkspaceTab / removeWorkspace / restoreWorkspace，自选走 watchlistAction，
// 告警走 alertAction，台账走 ledgerAction（import.commit 只追加），任务、监控规则、数据源走本机服务各自的接口。不另开旁路。
// 偏好直接读写个人偏好的存档，写完让控制器重读（receivePrefs / receiveTemplates，跟别的标签页改了偏好同一条路）。
// 密钥的值只在本机服务里：备份时服务用口令封成信封，导入时服务解开、写进保险箱（connections/service/backup-secrets.ts）。
// 服务那几类（告警、任务、监控规则、数据源、扩展、密钥）没连上服务就读不到：备份时那类不能勾，导入时那类整类不导，界面写原因。

export type BackupServices = {
  tasks: Pick<typeof tasksClient, 'list' | 'create' | 'update' | 'remove'>
  monitor: Pick<typeof monitorClient, 'viewOrAbsent' | 'addRule' | 'removeRule'>
  secrets: Pick<SecretsClient, 'export' | 'inspect' | 'apply' | 'undo'>
  /** 装着的扩展；读不到是 null。 */
  packs: () => Promise<PacksView | null>
  /** 自定义数据源的客户端；服务没连上是 null。 */
  sources: () => CustomSourcesClient | null
  /** 数据源清单变了：让连接列表重新对一遍（use-custom-sources.ts）。 */
  sourcesChanged: () => void
  /**
   * 价格告警（簿在本机服务里，#2936 之后页面只有镜像）：book 现读一次，连不上是 null；
   * act 是写入口，正式就是控制器的 alertAction（UI 与 Agent 共用的唯一入口），测试换成假服务。
   */
  alerts: {
    book: () => Promise<AlertBook | null>
    act: (controller: ConsoleController, action: AlertAction, idempotencyKey?: string) => Promise<ActionResult>
  }
}

export const liveServices: BackupServices = {
  tasks: tasksClient,
  monitor: monitorClient,
  secrets: secretsClient,
  packs: () => packsClient.view(),
  sources: () => {
    const endpoint = localService.endpoint()
    return endpoint ? customSourcesClient(endpoint) : null
  },
  sourcesChanged: () => customSourceStore.reload(),
  alerts: {
    book: async () => {
      await alertMirror.refresh()
      const state = alertMirror.get()
      return state.link === 'online' ? state.book : null
    },
    act: (controller, action, idempotencyKey) =>
      controller.alertAction(action, idempotencyKey ? { idempotencyKey } : undefined),
  },
}

export type Collected =
  | {
      ok: true
      items: unknown[]
      count?: number
      envelope?: { format: string; version: number }
      /** 网址里带密钥、没写进备份的自建页名字。 */
      skippedPages?: string[]
    }
  | { ok: false; reason: 'offline' | 'absent' | 'locked'; error?: string }

type Context = { controller: ConsoleController; services: BackupServices; storage: StoragePort }

const readJsonKey = (storage: StoragePort, key: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? '{}')
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

/** 本机现在的偏好，按组；一组里一个键都没存过的不算（新装、清空过的本机）。 */
function localPrefs(storage: StoragePort): PrefItem[] {
  const prefs = readJsonKey(storage, PREFS_STORAGE_KEY)
  const hasScriptStore = storage.getItem(SCRIPT_STORAGE_KEY) !== null
  const hasCompactTemplates =
    Array.isArray(prefs.indicatorTemplates) && JSON.stringify(prefs.indicatorTemplates).includes('"scriptVersion":')
  if (hasScriptStore || hasCompactTemplates) {
    const library = readLibrary(storage, PREFS_STORAGE_KEY)
    if (hasScriptStore) prefs.scripts = library.scripts
    if (hasCompactTemplates) {
      prefs.indicatorTemplates = decodeIndicatorTemplates(prefs.indicatorTemplates, library.sources)
    }
  }
  const templates = readJsonKey(storage, TEMPLATE_STORAGE_KEY)
  return PREF_GROUP_IDS.flatMap((group): PrefItem[] => {
    if (group === 'panelTemplates') return Object.keys(templates).length > 0 ? [{ group, values: templates }] : []
    const values = Object.fromEntries(PREF_GROUPS[group].filter((key) => key in prefs).map((key) => [key, prefs[key]]))
    return Object.keys(values).length > 0 ? [{ group, values }] : []
  })
}

type StoredPage = { id?: unknown; definition?: { name?: unknown } }

const storedPages = (value: unknown): StoredPage[] => (Array.isArray(value) ? (value as StoredPage[]) : [])

/** 带出本机的偏好：网址里有密钥的自建页留下不写。本机的读与撤回仍用原样（localPrefs）。 */
function shareablePrefs(items: PrefItem[]): { items: PrefItem[]; skippedPages: string[] } {
  const skippedPages: string[] = []
  const kept = items.map((item) => {
    if (!('userPages' in item.values)) return item
    const userPages = storedPages(item.values.userPages).filter((page) => {
      if (!pageHasSecret(page?.definition)) return true
      skippedPages.push(String(page.definition?.name ?? page.id))
      return false
    })
    return { ...item, values: { ...item.values, userPages } }
  })
  return { items: kept, skippedPages }
}

/**
 * 正向导入后本机该有的自建页：带密钥的页没进任何备份，留在本机，排在清单前面。
 * 合起来超过上限回 null：读偏好时多出的页会被截掉，下一次写回就真丢了。
 */
function mergeImportedPages(local: unknown, incoming: unknown): StoredPage[] | null {
  const imported = storedPages(incoming)
  const ids = new Set(imported.map((page) => page.id))
  const kept = storedPages(local).filter((page) => pageHasSecret(page?.definition) && !ids.has(page.id))
  const merged = [...kept, ...imported]
  return merged.length > MAX_USER_PAGES ? null : merged
}

/** 正向导入一组偏好：收藏组要先并上本机留下的页。 */
function importPrefs(context: Context, item: PrefItem) {
  return writePrefs(context, item, {
    prepare: (values, prefs) => {
      if (item.group !== 'library') return values
      const userPages = mergeImportedPages(prefs.userPages, values.userPages)
      if (!userPages) return { error: t`合起来超过 ${MAX_USER_PAGES} 张自建页面，先删几张再导入` }
      return userPages.length > 0 || 'userPages' in values ? { ...values, userPages } : values
    },
  })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const RECORD_PREF_KEYS = new Set([
  'hotkeys',
  'symbolNotes',
  'datasetSources',
  'translations',
  'translate',
  'soundEvents',
])

const DEFAULT_DRAWING_TOOLS: Record<string, unknown> = {
  customColors: [],
  barPos: null,
  favoritesPos: null,
  favoritesVertical: false,
  templates: {},
  kindDefaults: {},
}

function itemIdentity(item: unknown): string | null {
  if (!isRecord(item)) return null
  if (typeof item.id === 'string' && item.id !== '') return `id:${item.id}`
  if (typeof item.name === 'string' && item.name !== '') return `name:${item.name}`
  if (typeof item.ref === 'string' && item.ref !== '') return `ref:${item.ref}`
  return null
}

/** 撤回数组型偏好：收回导入带来且未改动的项，留住导入后新增或改过的项，并恢复原稿里的项。 */
function revertList(current: unknown[], imported: unknown[], previous: unknown[] | undefined): unknown[] | undefined {
  const remaining = new Map<string, number>()
  for (const item of imported) {
    const key = stableJson(item)
    remaining.set(key, (remaining.get(key) ?? 0) + 1)
  }
  const extra: unknown[] = []
  for (const item of current) {
    const key = stableJson(item)
    const count = remaining.get(key) ?? 0
    if (count > 0) remaining.set(key, count - 1)
    else extra.push(item)
  }
  if (previous === undefined) return extra.length > 0 ? extra : undefined
  if (extra.length === 0) return previous
  const extraIds = new Set<string>()
  for (const item of extra) {
    const id = itemIdentity(item)
    if (id) extraIds.add(id)
  }
  const prevKeys = new Set<string>()
  const keptPrev: unknown[] = []
  for (const item of previous) {
    const id = itemIdentity(item)
    if (id && extraIds.has(id)) continue
    prevKeys.add(stableJson(item))
    keptPrev.push(item)
  }
  const keptExtra = extra.filter((item) => !prevKeys.has(stableJson(item)))
  return [...keptPrev, ...keptExtra]
}

/** 撤回字典型偏好：逐键收回未改动的导入值，留住导入后新增或改过的键，并恢复原稿的键序与旧值。 */
function revertRecord(
  current: Record<string, unknown>,
  imported: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
  mergeValue?: (current: unknown, imported: unknown, previous: unknown) => unknown,
): Record<string, unknown> | undefined {
  const keys = [...new Set([...Object.keys(previous ?? {}), ...Object.keys(current)])]
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const hasCur = key in current
    const hasImp = key in imported
    const hasPrev = previous !== undefined && key in previous
    if (hasCur && hasImp && stableJson(current[key]) === stableJson(imported[key])) {
      if (hasPrev) out[key] = previous[key]
      continue
    }
    if (!hasCur) {
      if (!hasImp && hasPrev) out[key] = previous[key]
      continue
    }
    if (mergeValue) {
      const merged = mergeValue(current[key], hasImp ? imported[key] : undefined, hasPrev ? previous[key] : undefined)
      if (merged !== undefined) out[key] = merged
      continue
    }
    out[key] = current[key]
  }
  return previous === undefined && Object.keys(out).length === 0 ? undefined : out
}

function revertDrawingTools(
  current: unknown,
  imported: unknown,
  previous: unknown,
): { keep: true; value: unknown } | { keep: false } {
  const cur = isRecord(current) ? current : null
  const imp = isRecord(imported) ? imported : DEFAULT_DRAWING_TOOLS
  if (!cur) return { keep: true, value: current }
  if (stableJson(cur) === stableJson(imp)) {
    return previous !== undefined ? { keep: true, value: previous } : { keep: false }
  }
  const prev = isRecord(previous) ? previous : undefined
  const curColors = Array.isArray(cur.customColors) ? cur.customColors : []
  const impColors = Array.isArray(imp.customColors) ? imp.customColors : []
  const prevColors = prev && Array.isArray(prev.customColors) ? prev.customColors : undefined
  const customColors = revertList(curColors, impColors, prevColors) ?? []

  const curTemplates = isRecord(cur.templates) ? cur.templates : {}
  const impTemplates = isRecord(imp.templates) ? imp.templates : {}
  const prevTemplates = prev && isRecord(prev.templates) ? prev.templates : undefined
  const templates =
    revertRecord(curTemplates, impTemplates, prevTemplates, (c, i, p) =>
      Array.isArray(c) ? revertList(c, Array.isArray(i) ? i : [], Array.isArray(p) ? p : undefined) : c,
    ) ?? {}

  const curDefaults = isRecord(cur.kindDefaults) ? cur.kindDefaults : {}
  const impDefaults = isRecord(imp.kindDefaults) ? imp.kindDefaults : {}
  const prevDefaults = prev && isRecord(prev.kindDefaults) ? prev.kindDefaults : undefined
  const kindDefaults = revertRecord(curDefaults, impDefaults, prevDefaults) ?? {}

  const atomic = (field: 'barPos' | 'favoritesPos' | 'favoritesVertical', fallback: unknown) => {
    const curVal = field in cur ? cur[field] : fallback
    const impVal = field in imp ? imp[field] : fallback
    if (stableJson(curVal) === stableJson(impVal)) return prev && field in prev ? prev[field] : fallback
    return curVal
  }
  const next: Record<string, unknown> = {
    customColors,
    barPos: atomic('barPos', null),
    favoritesPos: atomic('favoritesPos', null),
    favoritesVertical: atomic('favoritesVertical', false),
    templates,
    kindDefaults,
  }
  if (prev === undefined && stableJson(next) === stableJson(DEFAULT_DRAWING_TOOLS)) return { keep: false }
  return { keep: true, value: next }
}

function revertPanelTemplates(
  current: Record<string, unknown>,
  imported: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const keys = [...new Set([...Object.keys(previous ?? {}), ...Object.keys(current)])]
  const out: Record<string, unknown> = {}
  for (const kind of keys) {
    const hasCur = kind in current
    const hasImp = kind in imported
    const hasPrev = previous !== undefined && kind in previous
    if (hasCur && hasImp && stableJson(current[kind]) === stableJson(imported[kind])) {
      if (hasPrev) out[kind] = previous[kind]
      continue
    }
    if (!hasCur) {
      if (!hasImp && hasPrev) out[kind] = previous[kind]
      continue
    }
    const cur = current[kind]
    const imp = hasImp ? imported[kind] : undefined
    const prev = hasPrev ? previous[kind] : undefined
    if (isRecord(cur) && isRecord(cur.items)) {
      const impItems = isRecord(imp) && isRecord(imp.items) ? imp.items : {}
      const prevItems = isRecord(prev) && isRecord(prev.items) ? prev.items : undefined
      const items = revertRecord(cur.items, impItems, prevItems)
      if (items !== undefined) {
        const curDef = cur.defaultName
        const impDef = isRecord(imp) ? imp.defaultName : null
        const prevDef = isRecord(prev) ? prev.defaultName : null
        const chosen = curDef === impDef ? prevDef : curDef
        out[kind] = { items, defaultName: typeof chosen === 'string' && chosen in items ? chosen : null }
      }
      continue
    }
    out[kind] = cur
  }
  return out
}

/** 指标模板存盘时脚本正文压成了版本引用；要跟导入时的内容比，先还原成带正文的。 */
function withInlineTemplates(
  values: Record<string, unknown>,
  sources?: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const list = values.indicatorTemplates
  if (!Array.isArray(list)) return values
  // 认不出的那条原样留着，不能因为撤回把它丢了
  return { ...values, indicatorTemplates: list.map((item) => decodeIndicatorTemplates([item], sources)[0] ?? item) }
}

/** 撤回一组偏好：导入带来且没动过的收回（有原稿则换回原稿），导入后新增或改过的保留。 */
function revertPrefValues(
  group: PrefItem['group'],
  prefs: Record<string, unknown>,
  written: Record<string, unknown>,
  previous: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const imported = withInlineTemplates(written)
  const allowed = new Set<string>(PREF_GROUPS[group].filter((key) => key !== 'scripts'))
  const keys = [
    ...new Set([
      ...Object.keys(previous ?? {}).filter((key) => allowed.has(key)),
      ...Object.keys(prefs).filter((key) => allowed.has(key)),
    ]),
  ]
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const hasCur = key in prefs
    const hasImp = key in imported
    const hasPrev = previous !== undefined && key in previous
    if (hasCur && hasImp && stableJson(prefs[key]) === stableJson(imported[key])) {
      if (hasPrev) out[key] = previous[key]
      continue
    }
    if (!hasCur) {
      if (!hasImp && hasPrev) out[key] = previous[key]
      continue
    }
    if (key === 'drawingTools') {
      const merged = revertDrawingTools(
        prefs[key],
        hasImp ? imported[key] : DEFAULT_DRAWING_TOOLS,
        hasPrev ? previous[key] : undefined,
      )
      if (merged.keep) out[key] = merged.value
      continue
    }
    if (Array.isArray(prefs[key])) {
      const merged = revertList(
        prefs[key],
        hasImp && Array.isArray(imported[key]) ? imported[key] : [],
        hasPrev && Array.isArray(previous[key]) ? previous[key] : undefined,
      )
      if (merged !== undefined) out[key] = merged
      continue
    }
    if (RECORD_PREF_KEYS.has(key) && isRecord(prefs[key])) {
      const merged = revertRecord(
        prefs[key],
        hasImp && isRecord(imported[key]) ? imported[key] : {},
        hasPrev && isRecord(previous[key]) ? previous[key] : undefined,
      )
      if (merged !== undefined) out[key] = merged
      continue
    }
    out[key] = prefs[key]
  }
  return out
}

/** 撤回：有 imported 快照时只收回未改动的导入值、保住之后新增与改过的；早先没记快照的沿用原稿写回。脚本另由 merge 保住之后改过的。 */
function restorePrefs(
  context: Context,
  item: PrefItem,
  options: {
    imported?: Record<string, unknown>
    previous?: Record<string, unknown>
    merge: (current: SavedScript[]) => SavedScript[]
  },
) {
  return writePrefs(context, item, {
    merge: options.merge,
    prepare:
      options.imported === undefined
        ? undefined
        : (_values, prefs) =>
            item.group === 'panelTemplates'
              ? revertPanelTemplates(prefs, options.imported!, options.previous)
              : revertPrefValues(item.group, prefs, options.imported!, options.previous),
  })
}

/** 写一组偏好（values 里没有的键删掉）；写完让控制器重读。只给上面两个入口用。 */
const localPref = (storage: StoragePort, group: PrefItem['group']) =>
  localPrefs(storage).find((item) => item.group === group) ?? null

/** 回写之前那一刻的内容与实际写入的非脚本键值；没写成回 error。`merge` 在脚本库的锁里算最终要写的脚本。 */
async function writePrefs(
  { controller, storage }: Context,
  item: PrefItem,
  options: {
    prepare?: (values: PrefItem['values'], prefs: Record<string, unknown>) => PrefItem['values'] | { error: string }
    merge?: (current: SavedScript[]) => SavedScript[]
  },
): Promise<{ previous: PrefItem | null; written: Record<string, unknown> } | { error: string }> {
  const { merge, prepare = (values: PrefItem['values']) => values } = options
  const unwritable = { error: t`本机存储写不进去` }
  let previous = localPref(storage, item.group)
  try {
    if (item.group === 'panelTemplates') {
      const current = readJsonKey(storage, TEMPLATE_STORAGE_KEY)
      const next = prepare(item.values, current)
      if ('error' in next && typeof next.error === 'string') return { error: next.error }
      storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(next))
      controller.receiveTemplates()
      return { previous, written: next }
    }
    const { scripts, ...values } = item.values
    let written: Record<string, unknown> = values
    // 落盘前算好要写的内容：算不出来（超上限）就什么都不动。
    const plan = () => {
      const prefs = readJsonKey(storage, PREFS_STORAGE_KEY)
      const next = prepare(values, withInlineTemplates(prefs, readLibrary(storage, PREFS_STORAGE_KEY).sources))
      if ('error' in next && typeof next.error === 'string') return { error: next.error }
      written = next
      return () => {
        // 留着原来就有的键的位置，撤回后跟原稿一字不差。
        for (const key of Object.keys(previous?.values ?? {})) if (!(key in next)) delete prefs[key]
        storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ ...prefs, ...next }))
      }
    }
    if (item.group === 'library') {
      const result = await editLibrary(() => {
        // 等锁的时候别处可能刚保存过，撤回要用的原稿到这里才读。
        previous = localPref(storage, item.group)
        const library = readLibrary(storage, PREFS_STORAGE_KEY)
        const next = merge ? merge(library.scripts) : decodeSavedScripts(scripts)
        if (next.length > MAX_SAVED_SCRIPTS) return { ok: false, message: unwritable.error }
        const savePrefs = plan()
        if (typeof savePrefs !== 'function') return { ok: false, message: savePrefs.error }
        const old = storage.getItem(SCRIPT_STORAGE_KEY) ?? JSON.stringify({ scripts: library.scripts })
        writeLibrary(
          storage,
          library,
          next,
          (storage.getItem(WORKSPACE_STORAGE_KEY) ?? '') + (storage.getItem(PREFS_STORAGE_KEY) ?? ''),
        )
        try {
          savePrefs()
        } catch (error) {
          storage.setItem(SCRIPT_STORAGE_KEY, old)
          throw error
        }
        return { ok: true }
      })
      if (!result.ok) return { error: result.message || unwritable.error }
    } else {
      const savePrefs = plan()
      if (typeof savePrefs !== 'function') return savePrefs
      savePrefs()
    }
    controller.receivePrefs()
    return { previous, written }
  } catch {
    return unwritable
  }
}

const importedKey = (file: SavedScript) => JSON.stringify([file.id, file.name, textHash(file.script)])

/** 撤回脚本库的导入：只收回这一批带来、之后没动过的；导入后新建或改过的留着，跟原稿撞了标识就另起一份。 */
function withoutImport(current: SavedScript[], imported: readonly string[], previous: SavedScript[]): SavedScript[] {
  const kept = current.filter((file) => !imported.includes(importedKey(file)))
  const old = new Map(previous.map((file) => [file.id, file]))
  const extra = kept.flatMap((file) => {
    const original = old.get(file.id)
    if (!original) return [file]
    if (original.script === file.script && original.name === file.name) return []
    return [{ ...file, id: `s-${crypto.randomUUID().slice(0, 8)}` }]
  })
  return [...previous, ...extra]
}

const accounts = (controller: ConsoleController) =>
  (controller.ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (account) => account.deletedAt === null && account.archivedAt === null,
  )

/** 读一类现在本机有的，作为备份的内容。服务那几类读不到回原因。 */
export async function collectCategory(
  { controller, services, storage }: Context,
  id: CategoryId,
  options: { passphrase?: string } = {},
): Promise<Collected> {
  const state = controller.store.state
  switch (id) {
    case 'prefs':
      return { ok: true, ...shareablePrefs(localPrefs(storage)) }
    case 'extensions': {
      const view = await services.packs()
      if (!view) return { ok: false, reason: 'offline' }
      return {
        ok: true,
        items: view.packs.flatMap((pack) =>
          !pack.builtin && pack.name !== null ? [{ id: pack.id, name: pack.name, version: pack.version }] : [],
        ),
      }
    }
    case 'workspaces': {
      // 走存档的序列化（跟「工作区管理 › 导出」同一份），存档里不该有的临时字段不进包。
      const saved = JSON.parse(serializeWorkspaceState(state.workspace)) as { workspaces: unknown[] }
      return { ok: true, items: saved.workspaces }
    }
    case 'watchlists':
      return { ok: true, items: structuredClone(state.prefs.watchlists) }
    case 'alerts': {
      const book = await services.alerts.book()
      return book ? { ok: true, items: structuredClone(book.alerts) } : { ok: false, reason: 'offline' }
    }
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
    case 'secrets': {
      if (!options.passphrase) return { ok: false, reason: 'locked' }
      const sealed = await services.secrets.export(options.passphrase)
      if (!sealed.ok) return { ok: false, reason: 'offline', error: sealed.error }
      return {
        ok: true,
        items: [JSON.parse(sealed.value.file) as unknown],
        count: sealed.value.count,
        envelope: sealed.value.envelope,
      }
    }
  }
}

/** 备份页上每类写的条数：台账是账户数（整库一份文件），其余是条目数。 */
export function collectedCount(id: CategoryId, items: readonly unknown[]): number {
  if (id !== 'ledger') return items.length
  const first = items[0] as { records?: { accounts?: { deletedAt?: unknown }[] } } | undefined
  return (first?.records?.accounts ?? []).filter((account) => account.deletedAt === null).length
}

/** 本机这一类现在有的（预览比同名用）；读不到是 null，这一类整类不导。密钥类不跟本机比。 */
export async function existingEntries(
  { controller, services, storage }: Context,
  id: CategoryId,
): Promise<ExistingEntry[] | null> {
  const state = controller.store.state
  switch (id) {
    case 'prefs':
      return localPrefs(storage).map((item) => ({ ...prefEntry(item), ref: item.group }))
    case 'extensions': {
      const view = await services.packs()
      return view
        ? view.packs.map((pack) => ({
            ...extensionEntry({ id: pack.id, name: pack.name ?? pack.id, version: pack.version }),
            ref: pack.id,
          }))
        : null
    }
    case 'workspaces':
      return state.workspace.workspaces.map((workspace) => ({ ...workspaceEntry(workspace), ref: workspace.id }))
    case 'watchlists':
      return state.prefs.watchlists.map((list) => ({ ...watchlistEntry(list), ref: list.id }))
    case 'alerts': {
      const book = await services.alerts.book()
      return book ? book.alerts.map((alert) => ({ ...alertEntry(alert), ref: alert.id })) : null
    }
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
          : { replaceBlocked: t`这个账户不是导入来的（${account.source}），不收导入的成交；可以选「都留」` }),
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

async function applyAlert({ controller, services }: Context, step: ImportStep): Promise<Applied> {
  const draft = step.row.payload as AlertDraft
  const label = `${draft.symbol} · ${step.row.detail}`
  if (step.op === 'replace') {
    const previous = (await services.alerts.book())?.alerts.find((alert) => alert.id === step.ref)
    if (!previous) return failed(t`本机那条告警已经不在了`)
    const result = await services.alerts.act(controller, { type: 'edit', id: previous.id, patch: draft })
    if (!result.ok) return failed(result.message ?? '')
    return {
      ok: true,
      entry: { category: 'alerts', op: 'replaced', ref: previous.id, label, previous: alertDraft(previous) },
    }
  }
  // 「两个都留」的告警不用改名：同样的条件再建一条。
  const result = await services.alerts.act(controller, { type: 'create', ...draft })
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

async function applyPrefs(context: Context, step: ImportStep): Promise<Applied> {
  const item = step.row.payload as PrefItem
  const written = await importPrefs(context, item)
  if ('error' in written) return failed(written.error)
  const { previous } = written
  const scripts = item.group === 'library' ? { scripts: decodeSavedScripts(item.values.scripts).map(importedKey) } : {}
  const entry = {
    category: 'prefs',
    ref: item.group,
    label: step.row.label,
    imported: written.written,
    ...scripts,
  } as const
  return { ok: true, entry: previous ? { ...entry, op: 'replaced', previous } : { ...entry, op: 'created' } }
}

/** 做一步写入。失败不抛，回原因（整批里别的照常写）。 */
export async function applyStep(context: Context, step: ImportStep, file: string): Promise<Applied> {
  const { controller, services } = context
  switch (step.row.category) {
    case 'prefs':
      return applyPrefs(context, step)
    case 'extensions':
      return failed(t`扩展要在「扩展」页里装`)
    case 'workspaces':
      return applyWorkspace(controller, step)
    case 'watchlists':
      return applyWatchlist(controller, step)
    case 'alerts':
      return applyAlert(context, step)
    case 'monitorRules':
      return applyRule(services, step)
    case 'tasks':
      return applyTask(services, step)
    case 'sources':
      return applySource(services, step)
    case 'ledger':
      return applyLedger(controller, step, file)
    case 'secrets':
      return failed(t`密钥要整批交给本机服务写`)
  }
}

// ---- 撤回 ----

type Reverted = { ok: true } | { ok: false; message: string }
const done: Reverted = { ok: true }
const notOk = (message: string): Reverted => ({ ok: false, message })
/** 早先的导入记录没有脚本指纹，分不出哪些是带来的，宁可留着也不误删。 */
const UNLISTED_SCRIPTS = () => t`这次导入较早，没记下带来了哪些脚本。脚本都留着，多余的请自己删`

type UndoRef = { batchId: string; entryIndex: number }

const undoKey = (undo: UndoRef | undefined, part?: string) =>
  undo ? `backup-undo:${undo.batchId}:${undo.entryIndex}${part ? `:${part}` : ''}` : undefined

async function removeCreated(
  context: Context,
  entry: Extract<BatchEntry, { op: 'created' }>,
  undo?: UndoRef,
): Promise<Reverted> {
  const { controller, services } = context
  switch (entry.category) {
    case 'prefs': {
      const group = entry.ref as PrefItem['group']
      if (!localPref(context.storage, group)) return done
      const cleared: PrefItem = { group, values: {} }
      const merge = (current: SavedScript[]) => withoutImport(current, entry.scripts ?? [], [])
      const written = await restorePrefs(context, cleared, { imported: entry.imported, merge })
      if ('error' in written) return notOk(written.error)
      return group === 'library' && !entry.scripts ? notOk(UNLISTED_SCRIPTS()) : done
    }
    case 'extensions':
      return done
    case 'workspaces':
      // 导入后用户自己删掉了：要撤的已经没了，算撤成
      if (!controller.store.state.workspace.workspaces.some((item) => item.id === entry.ref)) return done
      return controller.removeWorkspace(entry.ref) === null
        ? notOk(t`删不掉：它是最后一个工作区，或在另一个窗口里开着`)
        : done
    case 'watchlists': {
      const result = controller.watchlistAction({ type: 'delete', list: entry.ref })
      return result.ok ? done : notOk(result.message ?? '')
    }
    case 'alerts': {
      const result = await services.alerts.act(controller, { type: 'delete', id: entry.ref }, undoKey(undo))
      return result.ok ? done : notOk(result.message ?? '')
    }
    case 'monitorRules': {
      const result = await services.monitor.removeRule(entry.ref, undoKey(undo))
      return result.ok ? done : notOk(result.error)
    }
    case 'tasks': {
      const result = await services.tasks.remove(entry.ref, undoKey(undo))
      return result.ok ? done : notOk(taskFailure(result))
    }
    case 'sources': {
      const client = services.sources()
      if (!client) return notOk(OFFLINE())
      const result = await client.remove(entry.ref, undoKey(undo))
      services.sourcesChanged()
      return result.ok ? done : notOk('message' in result ? result.message : '')
    }
    case 'ledger':
    case 'secrets':
      return done
  }
}

async function restoreReplaced(
  context: Context,
  entry: Extract<BatchEntry, { op: 'replaced' }>,
  undo?: UndoRef,
): Promise<Reverted> {
  const { controller, services } = context
  switch (entry.category) {
    case 'prefs': {
      const previous = entry.previous as PrefItem
      const { scripts: _scripts, ...previousValues } = previous.values
      const merge = (current: SavedScript[]) =>
        withoutImport(current, entry.scripts ?? [], decodeSavedScripts(previous.values.scripts))
      const written = await restorePrefs(context, previous, {
        imported: entry.imported,
        previous: previous.group === 'panelTemplates' ? previous.values : previousValues,
        merge,
      })
      if ('error' in written) return notOk(written.error)
      return previous.group === 'library' && !entry.scripts ? notOk(UNLISTED_SCRIPTS()) : done
    }
    case 'extensions':
      return done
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
      const result = await services.alerts.act(
        controller,
        {
          type: 'edit',
          id: entry.ref,
          patch: entry.previous as AlertDraft,
        },
        undoKey(undo),
      )
      return result.ok ? done : notOk(result.message ?? '')
    }
    case 'monitorRules': {
      const removed = await services.monitor.removeRule(entry.ref, undoKey(undo, 'remove'))
      if (!removed.ok && removed.error !== 'not_found') return notOk(removed.error)
      const result = await services.monitor.addRule(entry.previous as RuleInput, undoKey(undo, 'add'))
      return result.ok ? done : notOk(result.error)
    }
    case 'tasks': {
      const result = await services.tasks.update(entry.ref, entry.previous as TaskInput, undoKey(undo))
      return result.ok ? done : notOk(taskFailure(result))
    }
    case 'sources': {
      const client = services.sources()
      if (!client) return notOk(OFFLINE())
      const result = await client.update(entry.ref, entry.previous as string, undefined, undoKey(undo))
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

export async function revertStep(context: Context, step: RevertStep, undo?: UndoRef): Promise<Reverted> {
  if (step.do === 'remove') return removeCreated(context, step.entry, undo)
  if (step.do === 'restore') return restoreReplaced(context, step.entry, undo)
  if (step.do === 'secrets') {
    const undone = await context.services.secrets.undo(step.entry.ref, undoKey(undo))
    return undone.ok && undone.value.failed.length === 0
      ? done
      : notOk(undone.ok ? undone.value.failed.join(', ') : undone.error)
  }
  return revertLedger(context.controller, step.entry)
}
