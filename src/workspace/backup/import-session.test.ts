// SPDX-License-Identifier: AGPL-3.0-only
import { decodeIndicatorTemplates } from '../../panels/kit/settings/indicator-templates'
import { unzipSync, strFromU8 } from 'fflate'
import { createLedger, createMemoryPort, type Trade } from '@katanaview/ledger'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import type { Task, TaskInput } from '../../connections/sources/tasks'
import type { PackEntry } from '../../connections/service/packs'
import { createFakeAlertService } from '../../connections/service/test-alert-service'
import { activateLocale } from '../../i18n/i18n'
import { alertActionResult } from '../../panels/kit/alerts/alert-result'
import { workspaceName } from '../../panels/kit/workspace-name'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY, type StoragePort } from '../model'
import { createConsoleController, PREFS_STORAGE_KEY } from '../store'
import { applyStep, revertStep, type BackupServices } from './backup-sources'
import { CATEGORY_IDS } from './backup-format'
import { loadBatches, type RevertStep } from './import-batches'
import type { ImportStep } from './import-plan'
import { commitImport, createBackup, previewImport, revertBatch, type Context } from './import-session'

// 备份 → 换一台空的本机 → 导入同一个包 → 东西都回来；再导一次是冲突；按批次撤回只撤那一批（#2925）。
// 用真的控制器（存储在内存里）与真的台账（内存库）；本机服务那几类换成内存里的假服务（任务），监控在这里「没有」（同测试车道）。

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

function fakeTasks() {
  const tasks: Task[] = []
  let n = 0
  return {
    tasks,
    list: () => Promise.resolve({ tasks: structuredClone(tasks), runs: [] }),
    create: (input: TaskInput) => {
      const task: Task = { ...structuredClone(input), id: `t${++n}`, createdAt: n }
      tasks.push(task)
      return Promise.resolve({ ok: true as const, value: task })
    },
    update: (id: string, input: TaskInput) => {
      const index = tasks.findIndex((task) => task.id === id)
      if (index < 0) return Promise.resolve({ ok: false as const, status: 404 })
      tasks[index] = { ...tasks[index], ...structuredClone(input) }
      return Promise.resolve({ ok: true as const, value: tasks[index] })
    },
    remove: (id: string) => {
      const index = tasks.findIndex((task) => task.id === id)
      if (index >= 0) tasks.splice(index, 1)
      return Promise.resolve(index >= 0 ? { ok: true as const, value: true } : { ok: false as const, status: 404 })
    },
  }
}

type Machine = Context & {
  tasks: ReturnType<typeof fakeTasks>
  alerts: ReturnType<typeof createFakeAlertService>
  packs: { packs: PackEntry[] }
}

const fakeSecrets: BackupServices['secrets'] = {
  export: () => Promise.resolve({ ok: false, error: 'offline' }),
  inspect: () => Promise.resolve({ ok: false, error: 'offline' }),
  apply: () => Promise.resolve({ ok: false, error: 'offline' }),
  undo: () => Promise.resolve({ ok: false, error: 'offline' }),
}

async function machine(): Promise<Machine> {
  const packs = {
    revision: 1,
    installable: true,
    packs: [] as PackEntry[],
    items: {},
  }
  const storage = memory()
  storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const controller = createConsoleController(storage, ledger)
  const tasks = fakeTasks()
  const alerts = createFakeAlertService(() => 1)
  const services: BackupServices = {
    alerts: {
      book: () => Promise.resolve(alerts.book),
      act: async (_controller, action) => {
        const reply = await alerts.act(action)
        if (!reply.ok) return { ok: false, message: reply.error }
        return alertActionResult(reply.value as Parameters<typeof alertActionResult>[0])
      },
    },
    tasks: tasks as unknown as BackupServices['tasks'],
    monitor: {
      viewOrAbsent: () => Promise.resolve('absent' as const),
      addRule: () => Promise.resolve({ ok: false as const, error: 'absent' }),
      removeRule: () => Promise.resolve({ ok: false as const, error: 'absent' }),
    },
    secrets: fakeSecrets,
    packs: () => Promise.resolve(packs),
    sources: () => null,
    sourcesChanged: () => {},
  }
  return { controller, services, storage, tasks, alerts, packs }
}

const TASK: TaskInput = {
  name: '盘后复盘',
  prompt: '收盘后写复盘',
  credential: null,
  tools: [],
  writes: false,
  trigger: { kind: 'afterClose' },
  missed: 'skip',
  caps: { maxSteps: 8, maxTokens: 20000, maxDurationSec: 300 },
  push: { mode: 'off', channels: [] },
  enabled: true,
}

async function seeded() {
  const source = await machine()
  const { controller } = source
  source.storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ viewAccount: 'view-only' }))
  controller.receivePrefs()
  const id = controller.createWorkspace('ws-review')!
  controller.renameWorkspaceTab(id, '复盘台')
  controller.setConfirmAbove('5000')
  const list = controller.store.state.prefs.watchlists[0].id
  controller.watchlistAction({ type: 'add', list, symbols: ['600519.XSHG', '300750.XSHE'] })
  await source.services.alerts.act(controller, {
    type: 'create',
    symbol: '600519.XSHG',
    condition: 'above',
    price: 1800,
  })
  await source.services.tasks.create(TASK)
  const account = controller.ledgerAction({
    type: 'account.create',
    name: '券商导入',
    currency: 'CNY',
    source: 'import',
  })
  controller.ledgerAction(
    {
      type: 'import.commit',
      account: account.ok ? account.id! : '',
      rows: [
        { instrument: '600519@xshg', side: 'buy', qty: '100', price: '1700', time: Date.UTC(2026, 10, 2, 2) },
        { instrument: '600519@xshg', side: 'sell', qty: '100', price: '1750', time: Date.UTC(2026, 10, 3, 2) },
      ],
      file: { name: 'broker.csv', rows: 2, profile: 'generic', timeZone: 'UTC' },
      instruments: [{ ref: '600519@xshg', kind: 'stock', base: '600519', quote: 'CNY' }],
    },
    'import',
  )
  return source
}

const liveTrades = (context: Context) =>
  (context.controller.ledger.queryAll({ kind: 'trades' }) as Trade[]).filter((trade) => trade.deletedAt === null)
const names = (context: Context) => context.controller.store.state.workspace.workspaces.map(workspaceName)

describe('备份与导入中心', () => {
  const libraryStep = (scripts: { id: string; name: string; script: string }[]) =>
    ({
      op: 'replace',
      ref: 'library',
      row: {
        id: 'prefs:1',
        category: 'prefs',
        label: 'library',
        detail: '',
        key: 'library',
        state: { status: 'new' },
        payload: { group: 'library', values: { scripts: scripts.map((item) => ({ ...item, language: 'pine' })) } },
      },
    }) as const
  const saved = (storage: Parameters<typeof createConsoleController>[0]) =>
    createConsoleController(storage).store.state.prefs.scripts.map((file) => [file.name, file.script])

  it.each([false, true])('撤回导入：之后新建、改过的脚本都留着（原来有脚本：%s）', async (hadScript) => {
    const target = await machine()
    const { controller, storage } = target
    let original = 'o'
    if (hadScript) {
      const made = await controller.scriptLibraryAction({ type: 'create', language: 'pine', name: 'O', script: 'O' })
      if (made.ok) original = made.id!
    }
    const imported = [
      { id: 'a', name: 'A', script: 'A' },
      { id: original, name: 'O2', script: 'O2' },
    ]
    const applied = await applyStep(target, libraryStep(imported), 'backup.zip')
    if (!applied.ok) throw new Error(applied.message)
    await controller.scriptLibraryAction({ type: 'create', language: 'pine', name: 'B', script: 'B' })
    await controller.scriptLibraryAction({ type: 'edit', id: original, previous: 'O2', script: 'O3' })
    expect(
      await revertStep(target, {
        do: applied.entry.op === 'replaced' ? 'restore' : 'remove',
        entry: applied.entry,
      } as Parameters<typeof revertStep>[1]),
    ).toEqual({ ok: true })
    const rest = [
      ['O2', 'O3'],
      ['B', 'B'],
    ]
    expect(saved(storage)).toEqual(hadScript ? [['O', 'O'], ...rest] : rest)
  })

  it('早先的导入记录没记脚本：撤回一份不删，并且说清楚', async () => {
    const target = await machine()
    const applied = await applyStep(target, libraryStep([{ id: 'a', name: 'A', script: 'A' }]), 'backup.zip')
    if (!applied.ok || applied.entry.op !== 'created') throw new Error('导入应当新建')
    const { scripts: _none, ...entry } = applied.entry
    const undone = await revertStep(target, { do: 'remove', entry })
    expect(undone).toMatchObject({ ok: false, message: expect.stringContaining('多余的请自己删') })
    expect(saved(target.storage)).toEqual([['A', 'A']])
  })

  it('撤回新建的偏好组导入：导入带来且未动的收回，之后新增或改过的收藏、模板、周期、工具、筛选都还在（#3298）', async () => {
    const target = await machine()
    const { controller, storage } = target
    const importedStep = {
      op: 'create',
      rename: null,
      row: {
        id: 'prefs:1',
        category: 'prefs',
        label: 'library',
        detail: '',
        key: 'library',
        state: { status: 'new' },
        payload: {
          group: 'library',
          values: {
            indicatorFavorites: ['EMA'],
            customIntervals: ['3m'],
            indicatorTemplates: [
              { id: 'tpl-imp', name: '导入模板', indicators: [] },
              { id: 'tpl-edit', name: '待改模板', indicators: [] },
            ],
            drawingTools: {
              customColors: ['#111111'],
              barPos: null,
              favoritesPos: null,
              favoritesVertical: false,
              templates: { line: [{ name: '导样', style: { color: '#111111' } }] },
              kindDefaults: { line: { color: '#111111' } },
            },
            myTools: [{ id: 'tool-imp', name: '导入工具', kind: 'formula', expr: 'close > 0' }],
            screens: [{ id: 'scr-imp', name: '导入筛选', market: 'cn', expr: 'close > 0' }],
            scripts: [{ id: 's-imp', name: 'Imp', language: 'pine', script: 'indicator("Imp")' }],
          },
        },
      },
    } as const
    const applied = await applyStep(target, importedStep, 'backup.zip')
    if (!applied.ok || applied.entry.op !== 'created') throw new Error('导入应当新建')

    // 导入后自己新增或改过同组各项设置（含直接通过控制器触发 commitPrefs 写盘）。
    controller.toggleIndicatorFavorite('MA')
    const prefsAfter = JSON.parse(storage.getItem(PREFS_STORAGE_KEY) ?? '{}') as Record<string, unknown>
    storage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        ...prefsAfter,
        customIntervals: ['3m', '7m'],
        indicatorTemplates: [
          { id: 'tpl-imp', name: '导入模板', indicators: [] },
          { id: 'tpl-edit', name: '已改模板', indicators: [] },
          { id: 'tpl-new', name: '新建模板', indicators: [] },
        ],
        drawingTools: {
          customColors: ['#111111', '#222222'],
          barPos: { left: 40, top: 12 },
          favoritesPos: null,
          favoritesVertical: false,
          templates: {
            line: [
              { name: '导样', style: { color: '#111111' } },
              { name: '自建样', style: { color: '#222222' } },
            ],
          },
          kindDefaults: { line: { color: '#111111' }, rect: { color: '#333333' } },
        },
        myTools: [
          { id: 'tool-imp', name: '导入工具', kind: 'formula', expr: 'close > 0' },
          { id: 'tool-new', name: '自建工具', kind: 'formula', expr: 'close > 10' },
        ],
        screens: [
          { id: 'scr-imp', name: '导入筛选', market: 'cn', expr: 'close > 0' },
          { id: 'scr-new', name: '自建筛选', market: 'cn', expr: 'close > 10' },
        ],
      }),
    )

    expect(await revertStep(target, { do: 'remove', entry: applied.entry })).toEqual({ ok: true })
    const after = JSON.parse(storage.getItem(PREFS_STORAGE_KEY) ?? '{}') as Record<string, unknown>
    expect(after.indicatorFavorites).toEqual(['MA'])
    expect(after.customIntervals).toEqual(['7m'])
    expect(after.indicatorTemplates).toEqual([
      { id: 'tpl-edit', name: '已改模板', indicators: [] },
      { id: 'tpl-new', name: '新建模板', indicators: [] },
    ])
    expect(after.drawingTools).toEqual({
      customColors: ['#222222'],
      barPos: { left: 40, top: 12 },
      favoritesPos: null,
      favoritesVertical: false,
      templates: { line: [{ name: '自建样', style: { color: '#222222' } }] },
      kindDefaults: { rect: { color: '#333333' } },
    })
    expect(after.myTools).toEqual([{ id: 'tool-new', name: '自建工具', kind: 'formula', expr: 'close > 10' }])
    expect(after.screens).toEqual([{ id: 'scr-new', name: '自建筛选', market: 'cn', expr: 'close > 10' }])
    expect(saved(storage)).toEqual([])
  })

  it('导入的指标模板存盘后脚本正文压成了引用，撤回仍认得是没动过的', async () => {
    const target = await machine()
    const script = '//@version=6\nindicator("Imp")\nplot(close)'
    const template = { name: '导入模板', layers: [{ ref: 'script:s-imp', hidden: false, script, scriptId: 's-imp' }] }
    const step = {
      op: 'create',
      rename: null,
      row: {
        id: 'prefs:1',
        category: 'prefs',
        label: 'library',
        detail: '',
        key: 'library',
        state: { status: 'new' },
        payload: {
          group: 'library',
          values: {
            indicatorTemplates: decodeIndicatorTemplates([template]),
            scripts: [{ id: 's-imp', name: 'Imp', language: 'pine', script }],
          },
        },
      },
    } as const
    const applied = await applyStep(target, step, 'backup.zip')
    if (!applied.ok || applied.entry.op !== 'created') throw new Error('导入应当新建')
    target.controller.toggleIndicatorFavorite('MA')
    const raw = () => target.storage.getItem(PREFS_STORAGE_KEY) ?? ''
    expect(raw()).toContain('scriptVersion')
    expect(await revertStep(target, { do: 'remove', entry: applied.entry })).toEqual({ ok: true })
    expect(raw()).not.toContain('导入模板')
    expect(raw()).toContain('MA')
  })

  it('撤回替换的偏好组导入：恢复原有设置，收回未改动的导入项，留住之后新增的设置（#3298）', async () => {
    const target = await machine()
    const { controller } = target
    controller.toggleIndicatorFavorite('RSI')
    const applied = await applyStep(
      target,
      {
        op: 'replace',
        ref: 'library',
        row: {
          id: 'prefs:1',
          category: 'prefs',
          label: 'library',
          detail: '',
          key: 'library',
          state: { status: 'new' },
          payload: {
            group: 'library',
            values: {
              indicatorFavorites: ['EMA'],
              scripts: [{ id: 's-imp', name: 'Imp', language: 'pine', script: 'indicator("Imp")' }],
            },
          },
        },
      },
      'backup.zip',
    )
    if (!applied.ok || applied.entry.op !== 'replaced') throw new Error('导入应当替换')
    controller.toggleIndicatorFavorite('MA')
    expect(await revertStep(target, { do: 'restore', entry: applied.entry })).toEqual({ ok: true })
    expect(controller.store.state.prefs.indicatorFavorites).toEqual(['RSI', 'MA'])
  })

  it('等锁时别处先保存了，撤回导入恢复的是刚保存的那版', async () => {
    const target = await machine()
    const { controller, storage } = target
    const made = await controller.scriptLibraryAction({ type: 'create', language: 'pine', name: 'O', script: 'O' })
    if (!made.ok) throw new Error(made.message)
    // 真浏览器里锁要排队，保存先排上，导入随后。
    let queue: Promise<unknown> = new Promise((free) => setTimeout(free, 5))
    const request = (_name: string, run: () => unknown) => (queue = queue.then(run))
    vi.stubGlobal('navigator', { locks: { request } })
    const save = controller.scriptLibraryAction({ type: 'edit', id: made.id!, previous: 'O', script: 'S' })
    const applied = await applyStep(target, libraryStep([{ id: 'a', name: 'A', script: 'A' }]), 'backup.zip')
    expect((await save).ok).toBe(true)
    if (!applied.ok) throw new Error(applied.message)
    await revertStep(target, {
      do: applied.entry.op === 'replaced' ? 'restore' : 'remove',
      entry: applied.entry,
    } as Parameters<typeof revertStep>[1])
    vi.unstubAllGlobals()
    expect(saved(storage)).toEqual([['O', 'S']])
  })

  it('偏好拒写时，导入失败保留原脚本库', async () => {
    const target = await machine()
    const { controller, storage } = target
    await controller.scriptLibraryAction({ type: 'create', language: 'pine', name: 'A', script: 'strategy("A")' })
    const write = storage.setItem
    storage.setItem = (key, value) => {
      if (key === PREFS_STORAGE_KEY) throw Error('quota')
      write(key, value)
    }
    const payload = {
      group: 'library',
      values: { scripts: [{ id: 'b', name: 'B', language: 'pine', script: 'strategy("B")' }] },
    }
    const result = await applyStep(
      target,
      {
        op: 'replace',
        ref: 'library',
        row: {
          id: 'prefs:1',
          category: 'prefs',
          label: 'library',
          detail: '',
          key: 'library',
          state: { status: 'new' },
          payload,
        },
      },
      'backup.zip',
    )
    expect(result.ok).toBe(false)
    expect(createConsoleController(storage).store.state.prefs.scripts.map((f) => f.name)).toEqual(['A'])
  })

  it('备份 → 空的本机导入同一个包：工作区、自选、告警、任务、台账都回来；撤回这一批又都没了', async () => {
    const source = await seeded()
    const all = CATEGORY_IDS.filter((id) => id !== 'secrets')
    const backup = await createBackup(source, all, Date.UTC(2026, 11, 7), { appVersion: 'test' })
    // 监控在这台本机上没有（同测试车道）：那一类不进包
    expect(backup.missing).toEqual([{ id: 'monitorRules' }, { id: 'sources' }])
    expect(backup.counts).toEqual([
      { id: 'workspaces', count: 2 },
      { id: 'prefs', count: 7 },
      { id: 'watchlists', count: 1 },
      { id: 'alerts', count: 1 },
      { id: 'tasks', count: 1 },
      { id: 'extensions', count: 0 },
      { id: 'ledger', count: 1 },
    ])

    const target = await machine()
    const shown = await previewImport(target, 'katana-backup.zip', backup.zip)
    if (!shown.ok) throw new Error(shown.reason)
    // 预览不写任何东西
    expect(names(target)).toEqual(['工作区 1'])
    expect(target.tasks.tasks).toEqual([])
    const counts = Object.fromEntries(shown.preview.categories.map((item) => [item.id, item.counts]))
    expect(counts).toEqual({
      // 两边都有一个自动名「工作区 1」的工作区：同名，算冲突
      workspaces: { added: 1, conflicts: 1, skipped: 0 },
      // 默认的那张「自选」同名、内容不同：冲突
      watchlists: { added: 0, conflicts: 1, skipped: 0 },
      alerts: { added: 1, conflicts: 0, skipped: 0 },
      tasks: { added: 1, conflicts: 0, skipped: 0 },
      ledger: { added: 1, conflicts: 0, skipped: 0 },
      // 空的本机没存过偏好：七组都是新增
      prefs: { added: 7, conflicts: 0, skipped: 0 },
      extensions: { added: 0, conflicts: 0, skipped: 0 },
    })

    // 本机那张默认的「自选」是空的：不用选，默认就换成导入的
    const { batch } = await commitImport(target, shown.preview, {}, 1000)
    expect(batch.failed).toEqual([])
    expect(names(target)).toEqual(['工作区 1', '复盘台'])
    expect(
      target.controller.store.state.prefs.watchlists[0].items.map((item) => (item.type === 'symbol' ? item.ref : '')),
    ).toEqual(['600519.XSHG', '300750.XSHE'])
    expect(target.alerts.book.alerts).toMatchObject([{ symbol: '600519.XSHG', price: 1800 }])
    expect(target.tasks.tasks).toMatchObject([{ name: '盘后复盘', trigger: { kind: 'afterClose' } }])
    expect(liveTrades(target)).toHaveLength(2)
    expect(target.controller.store.state.prefs.confirmAbove).toBe('5000')
    expect(target.controller.store.state.prefs.viewAccount).toBe('view-only')
    expect(loadBatches(target.storage).map((item) => item.id)).toEqual([batch.id])

    const reverted = await revertBatch(target, batch.id, 2000)
    expect(reverted?.revertFailed).toEqual([])
    expect(names(target)).toEqual(['工作区 1'])
    // 换掉的那张列表换回原样（默认的空列表）
    expect(target.controller.store.state.prefs.watchlists[0].items).toEqual([])
    expect(target.alerts.book.alerts).toEqual([])
    expect(target.tasks.tasks).toEqual([])
    expect(target.controller.store.state.prefs.confirmAbove).toBe('')
    expect(target.controller.store.state.prefs.viewAccount).toBe('')
    // 台账：成交撤掉（行还在，盖了删除时刻），这一批建的账户归档
    expect(liveTrades(target)).toHaveLength(0)
    expect(loadBatches(target.storage)[0].revertedAt).toBe(2000)
    // 撤过的不再撤
    expect(await revertBatch(target, batch.id, 3000)).toBeNull()
  })

  it('同一个包导第二次：内容一样的跳过，同名的冲突逐条选；「两个都留」另起名字', async () => {
    const source = await seeded()
    const backup = await createBackup(source, ['workspaces', 'alerts', 'tasks'], Date.UTC(2026, 11, 7), {
      appVersion: 'test',
    })
    const target = await machine()
    const first = await previewImport(target, 'a.zip', backup.zip)
    if (!first.ok) throw new Error(first.reason)
    await commitImport(target, first.preview, {}, 1)
    const again = await previewImport(target, 'a.zip', backup.zip)
    if (!again.ok) throw new Error(again.reason)
    const counts = Object.fromEntries(again.preview.categories.map((item) => [item.id, item.counts]))
    expect(counts).toEqual({
      workspaces: { added: 0, conflicts: 2, skipped: 0 },
      alerts: { added: 0, conflicts: 0, skipped: 1 },
      tasks: { added: 0, conflicts: 0, skipped: 1 },
    })
    const review = again.preview.categories[0].rows.find((row) => row.label === '复盘台')!
    const { batch } = await commitImport(target, again.preview, { [review.id]: 'both' }, 2)
    expect(batch.entries).toMatchObject([{ category: 'workspaces', op: 'created', label: '复盘台 (2)' }])
    expect(names(target)).toEqual(['工作区 1', '复盘台', '复盘台 (2)'])
  })

  it('哈希对不上的包：坏的那一类不导，别的照常', async () => {
    const source = await seeded()
    const backup = await createBackup(source, ['alerts', 'tasks'], Date.UTC(2026, 11, 7), { appVersion: 'test' })
    const { unzipSync, zipSync, strToU8 } = await import('fflate')
    const files = unzipSync(backup.zip)
    files['tasks.json'] = strToU8(new TextDecoder().decode(files['tasks.json']).replace('盘后复盘', '改过的'))
    const target = await machine()
    const shown = await previewImport(target, 'bad.zip', zipSync(files))
    if (!shown.ok) throw new Error(shown.reason)
    expect(shown.preview.categories.find((item) => item.id === 'tasks')!.problem).toMatchObject({
      kind: 'hashMismatch',
    })
    await commitImport(target, shown.preview, {}, 1)
    expect(target.tasks.tasks).toEqual([])
    expect(target.alerts.book.alerts).toHaveLength(1)
  })

  it('密钥：备份要口令，包里是服务封好的信封；导入前要口令才看得到名字，口令错有说法；撤回交给服务的那一批', async () => {
    const calls: string[] = []
    const secrets: BackupServices['secrets'] = {
      export: (passphrase) => {
        calls.push(`export ${passphrase}`)
        return Promise.resolve({
          ok: true,
          value: {
            file: '{"format":"katana-secrets","version":1}',
            count: 2,
            envelope: { format: 'katana-secrets', version: 1 },
          },
        })
      },
      inspect: (_file, passphrase) =>
        Promise.resolve(
          passphrase === null
            ? { ok: true, value: { locked: true as const } }
            : passphrase === 'correct horse'
              ? {
                  ok: true,
                  value: {
                    items: [
                      { name: 'source-a', state: 'new' as const },
                      { name: 'source-b', state: 'changed' as const },
                    ],
                  },
                }
              : { ok: false, error: 'bad_passphrase' },
        ),
      apply: (_file, passphrase, names) => {
        calls.push(`apply ${passphrase} ${names.join(',')}`)
        return Promise.resolve({
          ok: true,
          value: { batch: 'svc-1', written: names.map((name) => ({ name, op: 'created' as const })), failed: [] },
        })
      },
      undo: (batch) => {
        calls.push(`undo ${batch}`)
        return Promise.resolve({ ok: true, value: { restored: 1, failed: [] } })
      },
    }
    const source = await machine()
    source.services.secrets = secrets
    const locked = await createBackup(source, ['secrets'], Date.UTC(2026, 11, 20), { appVersion: 'test' })
    expect(locked.missing).toEqual([{ id: 'secrets' }])
    const backup = await createBackup(source, ['secrets'], Date.UTC(2026, 11, 20), {
      appVersion: 'test',
      passphrase: 'correct horse',
    })
    expect(backup.counts).toEqual([{ id: 'secrets', count: 2 }])

    const target = await machine()
    target.services.secrets = secrets
    const closed = await previewImport(target, 'a.zip', backup.zip)
    if (!closed.ok) throw new Error(closed.reason)
    expect(closed.preview.categories[0]!.problem).toEqual({ kind: 'locked' })
    const wrong = await previewImport(target, 'a.zip', backup.zip, 'wrong horse')
    if (!wrong.ok) throw new Error(wrong.reason)
    expect(wrong.preview.categories[0]!.problem).toEqual({ kind: 'badPassphrase' })

    const open = await previewImport(target, 'a.zip', backup.zip, 'correct horse')
    if (!open.ok) throw new Error(open.reason)
    expect(open.preview.categories[0]!.counts).toEqual({ added: 1, conflicts: 1, skipped: 0 })
    const [, changed] = open.preview.categories[0]!.rows
    // 保险箱里同一个名字只有一份：「两个都留」按保留处理
    await commitImport(target, open.preview, { [changed!.id]: 'both' }, 1, { passphrase: 'correct horse' })
    const { batch } = await commitImport(target, open.preview, { [changed!.id]: 'replace' }, 2, {
      passphrase: 'correct horse',
    })
    expect(batch.entries).toEqual([{ category: 'secrets', op: 'secrets', ref: 'svc-1', label: 'source-a, source-b' }])
    await revertBatch(target, batch.id, 3)
    expect(calls).toEqual([
      'export correct horse',
      'apply correct horse source-a',
      'apply correct horse source-a,source-b',
      'undo svc-1',
    ])
  })

  it('扩展只列清单：没装的标「要装」，不写；没勾的类不写', async () => {
    const source = await machine()
    source.packs.packs.push({
      id: 'news',
      version: '1.0.0',
      state: 'active',
      builtin: false,
      name: '@acme/news',
      markets: [],
      permissions: { network: [], runner: [] },
      contributes: {},
      error: null,
      needsConfirmation: null,
      disabledAt: null,
    })
    source.controller.setConfirmAbove('5000')
    const backup = await createBackup(source, ['extensions', 'prefs'], Date.UTC(2026, 11, 20), { appVersion: 'test' })
    const target = await machine()
    const shown = await previewImport(target, 'a.zip', backup.zip)
    if (!shown.ok) throw new Error(shown.reason)
    const extensions = shown.preview.categories.find((item) => item.id === 'extensions')!
    expect(extensions.rows.map((row) => [row.label, row.state])).toEqual([
      ['@acme/news', { status: 'skip', reason: 'install' }],
    ])
    const { batch } = await commitImport(target, shown.preview, {}, 1, { excluded: new Set(['prefs']) })
    expect(batch.entries).toEqual([])
    expect(target.controller.store.state.prefs.confirmAbove).toBe('')
  })
})

describe('带密钥的旧自建页（#2783：密钥不外流）', () => {
  const page = (id: string, name: string, url: string) => ({
    id,
    enabled: true,
    definition: { name, template: 'embed', dataset: '', url, columns: [], filters: [] },
  })
  const pages = [
    page('pg-aaaa', '旧页', 'https://example.org/report?api_key=FAKE_MARKER'),
    page('pg-bbbb', '行情页', 'https://example.org/q?symbol={code}&session=regular'),
  ]
  const stored = (storage: StoragePort) =>
    (JSON.parse(storage.getItem(PREFS_STORAGE_KEY)!) as { userPages: { id: string }[] }).userPages.map((p) => p.id)
  const seed = () => {
    const storage = memory()
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ userPages: pages }))
    return storage
  }

  it('改一个无关偏好再写回，两张页都还在', () => {
    const storage = seed()
    createConsoleController(storage).toggleTimeframeFold('minutes')
    expect(stored(storage)).toEqual(['pg-aaaa', 'pg-bbbb'])
  })

  it('备份里没有密钥、说出跳过了哪页；再导回本机，那页还在', async () => {
    const source = await machine()
    source.storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ userPages: pages }))
    const backup = await createBackup(source, ['prefs'], Date.UTC(2026, 11, 7), { appVersion: 'test' })
    const text = Object.values(unzipSync(backup.zip))
      .map((bytes) => strFromU8(bytes))
      .join('')
    expect(text).not.toContain('FAKE_MARKER')
    expect(text).toContain('行情页')
    expect(backup.skippedPages).toEqual(['旧页'])

    source.storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ userPages: [pages[0]] }))
    const shown = await previewImport(source, 'katana-backup.zip', backup.zip)
    if (!shown.ok) throw new Error(shown.reason)
    const rows = shown.preview.categories.flatMap((item) => item.rows)
    const choices = Object.fromEntries(rows.map((row) => [row.id, 'replace' as const]))
    await commitImport(source, shown.preview, choices, Date.UTC(2026, 11, 8))
    expect(stored(source.storage)).toEqual(['pg-aaaa', 'pg-bbbb'])
  })
})

describe('自建页导入与撤回（张数上限 50）', () => {
  const page = (n: number, url = 'https://example.org/') => ({
    id: `pg-${String(n).padStart(4, '0')}`,
    enabled: true,
    definition: { name: `页${n}`, template: 'embed', dataset: '', url, columns: [], filters: [] },
  })
  const secret = page(0, 'https://example.org/?api_key=FAKE_MARKER')
  const many = (count: number, from = 1) => Array.from({ length: count }, (_, i) => page(from + i))
  const seed = (machineOf: Machine, userPages: unknown[]) =>
    machineOf.storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ userPages }))
  const raw = (machineOf: Machine) => machineOf.storage.getItem(PREFS_STORAGE_KEY)
  const pagesOf = (machineOf: Machine) =>
    (JSON.parse(raw(machineOf) ?? '{}') as { userPages?: { id: string }[] }).userPages ?? []

  async function load(target: Machine, incoming: unknown[]) {
    const source = await machine()
    seed(source, incoming)
    const backup = await createBackup(source, ['prefs'], Date.UTC(2026, 11, 7), { appVersion: 'test' })
    const shown = await previewImport(target, 'katana-backup.zip', backup.zip)
    if (!shown.ok) throw new Error(shown.reason)
    const rows = shown.preview.categories.flatMap((item) => item.rows)
    const choices = Object.fromEntries(rows.map((row) => [row.id, 'replace' as const]))
    return (await commitImport(target, shown.preview, choices, 2000)).batch
  }

  it('本机留着 1 张旧页，再导 50 张：说超了，原组一字不动', async () => {
    const target = await machine()
    seed(target, [secret, page(99)])
    const before = raw(target)
    const batch = await load(target, many(50))
    expect(batch.failed).toHaveLength(1)
    expect(JSON.stringify(batch.failed)).toContain('50')
    expect(raw(target)).toBe(before)
  })

  it('合起来刚好 50 张照常导入', async () => {
    const target = await machine()
    seed(target, [secret])
    const batch = await load(target, many(49))
    expect(batch.failed).toEqual([])
    expect(pagesOf(target)).toHaveLength(50)
  })

  it('空库导入再撤回：什么页都不剩', async () => {
    const target = await machine()
    const batch = await load(target, [page(1)])
    // 备份里混进带密钥的页（旧版本打的包）也一样撤干净。
    expect((await revertBatch(target, batch.id, 3000))?.revertFailed).toEqual([])
    expect(pagesOf(target)).toEqual([])
  })

  it.each([
    ['带密钥的旧页与普通页', [secret, page(99)]],
    ['原来就有 50 张', many(50, 100)],
  ])('替换再撤回等于原稿（%s）', async (_name, original) => {
    const target = await machine()
    seed(target, original)
    const before = raw(target)
    const batch = await load(target, original.length === 50 ? many(50) : [page(1)])
    expect(batch.failed).toEqual([])
    expect((await revertBatch(target, batch.id, 3000))?.revertFailed).toEqual([])
    expect(raw(target)).toBe(before)
    target.controller.toggleTimeframeFold('minutes')
    expect(pagesOf(target)).toEqual(original)
  })

  it.each([
    ['新建', []],
    ['替换', [page(1)]],
  ])('撤回旧版本打的、带密钥页的包（%s）：那张页一并撤掉', async (_name, original) => {
    const target = await machine()
    if (original.length > 0) seed(target, original)
    const before = raw(target)
    const base = {
      row: {
        id: 'prefs:1',
        category: 'prefs',
        label: 'library',
        detail: '',
        key: 'library',
        state: { status: 'new' },
        payload: { group: 'library', values: { userPages: [secret] } },
      },
    } as const
    const step: ImportStep =
      original.length > 0 ? { op: 'replace', ref: 'library', ...base } : { op: 'create', rename: null, ...base }
    const applied = await applyStep(target, step, 'backup.zip')
    if (!applied.ok) throw new Error(applied.message)
    const { entry } = applied
    if (entry.op !== 'created' && entry.op !== 'replaced') throw new Error(entry.op)
    const undo: RevertStep = entry.op === 'created' ? { do: 'remove', entry } : { do: 'restore', entry }
    await revertStep(target, undo)
    expect(pagesOf(target)).toEqual(original)
    if (before !== null) expect(raw(target)).toBe(before)
  })
})

describe('撤回顺序与失败重试（#3477）', () => {
  it('只允许按倒序撤回最近一批，时钟回拨也不乱序', async () => {
    const sourceA = await machine()
    const idA = sourceA.controller.createWorkspace('ws-a')!
    sourceA.controller.renameWorkspaceTab(idA, '批次A')
    const backupA = await createBackup(sourceA, ['workspaces'], Date.UTC(2026, 11, 7), { appVersion: 'test' })

    const sourceB = await machine()
    const idB = sourceB.controller.createWorkspace('ws-b')!
    sourceB.controller.renameWorkspaceTab(idB, '批次B')
    const backupB = await createBackup(sourceB, ['workspaces'], Date.UTC(2026, 11, 7), { appVersion: 'test' })

    const target = await machine()
    const pA = await previewImport(target, 'a.zip', backupA.zip)
    if (!pA.ok) throw new Error(pA.reason)
    const { batch: batchA } = await commitImport(target, pA.preview, {}, 2000)

    const pB = await previewImport(target, 'b.zip', backupB.zip)
    if (!pB.ok) throw new Error(pB.reason)
    // 系统时钟回拨（now 更小），单调序号仍保证 batchB 在 batchA 之后
    const { batch: batchB } = await commitImport(target, pB.preview, {}, 1000)
    expect(batchA.seq).toBe(1)
    expect(batchB.seq).toBe(2)

    // 先撤旧批次被拒绝，两批数据都还在
    expect(await revertBatch(target, batchA.id, 3000)).toBeNull()
    expect(names(target)).toEqual(['工作区 1', '批次A', '批次B'])

    // 先撤最新批次，再撤前一批次
    expect((await revertBatch(target, batchB.id, 3000))?.revertedAt).toBe(3000)
    expect(names(target)).toEqual(['工作区 1', '批次A'])
    expect((await revertBatch(target, batchA.id, 4000))?.revertedAt).toBe(4000)
    expect(names(target)).toEqual(['工作区 1'])
  })

  it('撤不掉的那一批不挡更早的；导入后自己删掉的算撤成', async () => {
    const target = await machine()
    const load = async (name: string, now: number) => {
      const source = await machine()
      source.controller.renameWorkspaceTab(source.controller.createWorkspace(`ws-${now}`)!, name)
      const backup = await createBackup(source, ['workspaces'], Date.UTC(2026, 11, 7), { appVersion: 'test' })
      const shown = await previewImport(target, `${name}.zip`, backup.zip)
      if (!shown.ok) throw new Error(shown.reason)
      const { batch } = await commitImport(target, shown.preview, {}, now)
      expect(batch.entries).toHaveLength(1)
      return batch
    }
    const a = await load('批次A', 1000)
    const b = await load('批次B', 2000)
    const c = await load('批次C', 3000)
    // C 带来的工作区自己先删了：撤回照样撤完
    const gone = c.entries[0]
    if (gone.op !== 'created') throw new Error(gone.op)
    target.controller.removeWorkspace(gone.ref)
    expect((await revertBatch(target, c.id, 4000))?.revertedAt).toBe(4000)
    // B 一直撤不掉：撤过一次后，A 可以撤，B 也还能再试
    const remove = target.controller.removeWorkspace
    const stuck = b.entries[0]
    if (stuck.op !== 'created') throw new Error(stuck.op)
    target.controller.removeWorkspace = (id) => (id === stuck.ref ? null : remove(id))
    expect((await revertBatch(target, b.id, 5000))?.revertedAt).toBeNull()
    expect((await revertBatch(target, a.id, 6000))?.revertedAt).toBe(6000)
    target.controller.removeWorkspace = remove
    expect((await revertBatch(target, b.id, 7000))?.revertedAt).toBe(7000)
    expect(names(target)).toEqual(['工作区 1'])
  })

  it('部分失败不标已撤回，重试只补失败条目并复用同一个幂等键', async () => {
    const source = await seeded()
    const backup = await createBackup(source, ['workspaces', 'tasks'], Date.UTC(2026, 11, 7), { appVersion: 'test' })
    const target = await machine()
    const shown = await previewImport(target, 'a.zip', backup.zip)
    if (!shown.ok) throw new Error(shown.reason)
    const { batch } = await commitImport(target, shown.preview, {}, 1000)
    expect(batch.entries.map((entry) => entry.category)).toEqual(['workspaces', 'tasks'])

    const removeKeys: (string | undefined)[] = []
    let failTask = true
    const origRemove = target.tasks.remove
    target.services.tasks = {
      ...target.tasks,
      remove: (id: string, idempotencyKey?: string) => {
        removeKeys.push(idempotencyKey)
        if (failTask) return Promise.resolve({ ok: false as const, status: 503 })
        return origRemove(id)
      },
    } as unknown as BackupServices['tasks']

    const first = await revertBatch(target, batch.id, 2000)
    expect(first?.revertedAt).toBeNull()
    expect(first?.revertFailed).toHaveLength(1)
    expect(first?.entries[0]?.reverted).toBe(true)
    expect(first?.entries[1]?.reverted).toBeUndefined()
    expect(names(target)).toEqual(['工作区 1'])
    expect(target.tasks.tasks).toHaveLength(1)

    // 第一次已撤掉的工作区不会在重试时被重复动到，只用同一个 Idempotency-Key 重试失败的任务
    failTask = false
    const second = await revertBatch(target, batch.id, 3000)
    expect(second?.revertedAt).toBe(3000)
    expect(second?.revertFailed).toEqual([])
    expect(second?.entries.every((entry) => entry.reverted === true)).toBe(true)
    expect(target.tasks.tasks).toEqual([])
    expect(removeKeys).toEqual([`backup-undo:${batch.id}:1`, `backup-undo:${batch.id}:1`])
  })
})
