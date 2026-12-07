// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type Trade } from '@katanaview/ledger'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Task, TaskInput } from '../../connections/tasks'
import { activateLocale } from '../../i18n/i18n'
import { workspaceName } from '../../panels/kit/workspace-name'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY, type StoragePort } from '../model'
import { createConsoleController } from '../store'
import type { BackupServices } from './backup-sources'
import { CATEGORY_IDS } from './backup-format'
import { loadBatches } from './import-batches'
import { commitImport, createBackup, previewImport, revertBatch, type Context } from './import-session'

// 备份 → 换一台空的本机 → 导入同一个包 → 东西都回来；再导一次是冲突；按批次撤回只撤那一批（#2777）。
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

async function machine(): Promise<Context & { tasks: ReturnType<typeof fakeTasks> }> {
  const storage = memory()
  storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const controller = createConsoleController(storage, ledger)
  const tasks = fakeTasks()
  const services: BackupServices = {
    tasks: tasks as unknown as BackupServices['tasks'],
    monitor: {
      viewOrAbsent: () => Promise.resolve('absent' as const),
      addRule: () => Promise.resolve({ ok: false as const, error: 'absent' }),
      removeRule: () => Promise.resolve({ ok: false as const, error: 'absent' }),
    },
    credentials: { list: () => Promise.resolve(null) },
    sources: () => null,
    sourcesChanged: () => {},
  }
  return { controller, services, storage, tasks }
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
  enabled: true,
}

async function seeded() {
  const source = await machine()
  const { controller } = source
  const id = controller.createWorkspace('ws-review')!
  controller.renameWorkspaceTab(id, '复盘台')
  const list = controller.store.state.prefs.watchlists[0].id
  controller.watchlistAction({ type: 'add', list, symbols: ['600519.XSHG', '300750.XSHE'] })
  controller.alertAction({ type: 'create', symbol: '600519.XSHG', condition: 'above', price: 1800 })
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
  it('备份 → 空的本机导入同一个包：工作区、自选、告警、任务、台账都回来；撤回这一批又都没了', async () => {
    const source = await seeded()
    const all = CATEGORY_IDS.filter((id) => id !== 'secrets')
    const backup = await createBackup(source, all, Date.UTC(2026, 11, 7))
    // 监控在这台本机上没有（同测试车道）：那一类不进包
    expect(backup.missing).toEqual(['monitorRules', 'sources'])
    expect(backup.counts).toEqual([
      { id: 'workspaces', count: 2 },
      { id: 'watchlists', count: 1 },
      { id: 'alerts', count: 1 },
      { id: 'tasks', count: 1 },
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
    })

    // 本机那张默认的「自选」是空的：不用选，默认就换成导入的
    const { batch } = await commitImport(target, shown.preview, {}, 1000)
    expect(batch.failed).toEqual([])
    expect(names(target)).toEqual(['工作区 1', '复盘台'])
    expect(
      target.controller.store.state.prefs.watchlists[0].items.map((item) => (item.type === 'symbol' ? item.ref : '')),
    ).toEqual(['600519.XSHG', '300750.XSHE'])
    expect(target.controller.store.state.prefs.alerts.alerts).toMatchObject([{ symbol: '600519.XSHG', price: 1800 }])
    expect(target.tasks.tasks).toMatchObject([{ name: '盘后复盘', trigger: { kind: 'afterClose' } }])
    expect(liveTrades(target)).toHaveLength(2)
    expect(loadBatches(target.storage).map((item) => item.id)).toEqual([batch.id])

    const reverted = await revertBatch(target, batch.id, 2000)
    expect(reverted?.revertFailed).toEqual([])
    expect(names(target)).toEqual(['工作区 1'])
    // 换掉的那张列表换回原样（默认的空列表）
    expect(target.controller.store.state.prefs.watchlists[0].items).toEqual([])
    expect(target.controller.store.state.prefs.alerts.alerts).toEqual([])
    expect(target.tasks.tasks).toEqual([])
    // 台账：成交撤掉（行还在，盖了删除时刻），这一批建的账户归档
    expect(liveTrades(target)).toHaveLength(0)
    expect(loadBatches(target.storage)[0].revertedAt).toBe(2000)
    // 撤过的不再撤
    expect(await revertBatch(target, batch.id, 3000)).toBeNull()
  })

  it('同一个包导第二次：内容一样的跳过，同名的冲突逐条选；「两个都留」另起名字', async () => {
    const source = await seeded()
    const backup = await createBackup(source, ['workspaces', 'alerts', 'tasks'], Date.UTC(2026, 11, 7))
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
    const backup = await createBackup(source, ['alerts', 'tasks'], Date.UTC(2026, 11, 7))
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
    expect(target.controller.store.state.prefs.alerts.alerts).toHaveLength(1)
  })
})
