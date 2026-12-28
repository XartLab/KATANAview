// SPDX-License-Identifier: AGPL-3.0-only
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
import {
  decodeBatches,
  IMPORT_BATCHES_KEY,
  loadBatches,
  saveBatches,
  type BatchEntry,
  type RevertStep,
} from './import-batches'
import type { ImportStep } from './import-plan'
import {
  commitImport,
  createBackup,
  dismissBatch,
  previewImport,
  revertableBatch,
  revertBatch,
  type Context,
} from './import-session'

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

  const importPrefsZip = async (target: Machine, values: Record<string, unknown>, now: number, payload?: unknown) => {
    const source = await machine()
    source.storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(values))
    const backup = await createBackup(source, ['prefs'], Date.UTC(2026, 11, 7), { appVersion: 'test' })
    const shown = await previewImport(target, 'katana-backup.zip', backup.zip)
    if (!shown.ok) throw new Error(shown.reason)
    const rows = shown.preview.categories.flatMap((item) => item.rows)
    // 旧版本打的包里可能带着密钥页：直接改预览里要写的内容。
    for (const row of rows)
      if (payload && (row.payload as { group: string }).group === 'library')
        Object.assign(row, { payload: { group: 'library', values: { userPages: payload } } })
    const choices = Object.fromEntries(rows.map((row) => [row.id, 'replace' as const]))
    return (await commitImport(target, shown.preview, choices, now)).batch
  }
  const confirmOf = (target: Machine) => target.controller.store.state.prefs.confirmAbove
  const latest = (target: Machine) => revertableBatch(loadBatches(target.storage))

  it.each([
    ['A 新建', []],
    ['A 替换', [page(3)]],
  ])('只能从最近一次往前撤（%s）；更早的撤不动，倒序撤完回到原稿', async (_name, original) => {
    const target = await machine()
    if (original.length > 0) seed(target, original)
    const before = pagesOf(target)
    const a = await importPrefsZip(target, { userPages: [page(1)], confirmAbove: '100' }, 2000)
    // 系统时钟往回调过：后导入的那批时间更早，照样算较新。
    const b = await importPrefsZip(target, { userPages: [page(2)] }, 1000, [secret])
    const current = raw(target)
    expect(latest(target)).toBe(b.id)
    expect(await revertBatch(target, a.id, 4000)).toBeNull()
    expect(raw(target)).toBe(current)
    expect((await revertBatch(target, b.id, 5000))?.revertFailed).toEqual([])
    expect(pagesOf(target)).toEqual([page(1)])
    expect(latest(target)).toBe(a.id)
    expect((await revertBatch(target, a.id, 6000))?.revertFailed).toEqual([])
    expect(pagesOf(target)).toEqual(before)
  })

  it('撤回里有写不进去的：这批仍算没撤、继续挡住更早的，再点能撤成', async () => {
    const target = await machine()
    const a = await importPrefsZip(target, { userPages: [page(1)] }, 2000)
    const b = await importPrefsZip(target, { userPages: [page(2)], confirmAbove: '100' }, 3000)
    const write = target.storage.setItem
    let full = true
    target.storage.setItem = (key, value) => {
      if (full && key === PREFS_STORAGE_KEY && value.includes('pg-0001')) throw new Error('quota')
      write(key, value)
    }
    const failed = await revertBatch(target, b.id, 4000)
    expect(failed?.revertedAt).toBeNull()
    expect(failed?.revertFailed).toHaveLength(1)
    expect(latest(target)).toBe(b.id)
    expect(await revertBatch(target, a.id, 4500)).toBeNull()
    full = false
    const done = await revertBatch(target, b.id, 5000)
    expect(done?.revertFailed).toEqual([])
    expect(done?.revertedAt).toBe(5000)
    expect(pagesOf(target)).toEqual([page(1)])
  })

  it('「已撤」存不下算没撤成；再撤一次回到导入前原稿（之后的修改一起撤掉）', async () => {
    const target = await machine()
    await importPrefsZip(target, { confirmAbove: '50' }, 1000)
    const b = await importPrefsZip(target, { confirmAbove: '100' }, 2000)
    const write = target.storage.setItem
    let full = true
    target.storage.setItem = (key, value) => {
      if (full && key === IMPORT_BATCHES_KEY) throw new Error('quota')
      write(key, value)
    }
    const failed = await revertBatch(target, b.id, 3000)
    expect(failed?.revertedAt).toBeNull()
    expect(failed?.revertFailed.map((note) => note.message).join()).toContain('没存下')
    expect(latest(target)).toBe(b.id)
    full = false
    // 记不下进度就一步都不做。
    expect(confirmOf(target)).toBe('100')
    target.controller.setConfirmAbove('800')
    const again = await revertBatch(target, b.id, 4000)
    expect(confirmOf(target)).toBe('50')
    expect(again?.revertedAt).toBe(4000)
    expect(again?.revertFailed).toEqual([])
  })

  it('旧记录没有序号：按存着的顺序补，不按时间排', () => {
    const old = (id: string, at: number) => ({ id, at, file: id, kind: 'backup', entries: [], failed: [] })
    const decoded = decodeBatches(JSON.stringify([old('后写的', 1), old('先写的', 9)]))
    expect(decoded.map((item) => [item.id, item.seq])).toEqual([
      ['后写的', 2],
      ['先写的', 1],
    ])
  })
})

describe('撤回 = 恢复本批导入前的原稿、删掉本批新建的', () => {
  const record = (target: Machine, entries: BatchEntry[], id = 'imp-1', seq = 1) =>
    saveBatches(target.storage, [
      { id, seq, at: seq, file: `${id}.zip`, kind: 'backup', entries, failed: [], revertedAt: null, revertFailed: [] },
      ...loadBatches(target.storage),
    ])
  const workspaces = (target: Machine) => target.controller.store.state.workspace.workspaces
  const seen = (target: Machine) => workspaces(target).map((item) => [item.id, item.name])

  it.each(['新建', '替换'])('工作区（%s）之后改过也照撤，原工作区连同标识回来', async (kind) => {
    const target = await machine()
    const before = seen(target)
    const original = workspaces(target)[0]!
    expect(target.controller.restoreWorkspace({ ...original, id: 'ws-new', name: '导入的' }, 1)).toBe(true)
    if (kind === '替换') {
      target.controller.removeWorkspace(original.id)
      record(target, [
        {
          category: 'workspaces',
          op: 'replaced',
          ref: 'ws-new',
          label: '导入的',
          previous: { workspace: original, index: 0 },
        },
      ])
    } else record(target, [{ category: 'workspaces', op: 'created', ref: 'ws-new', label: '导入的' }])
    target.controller.renameWorkspaceTab('ws-new', '改过名')
    expect((await revertBatch(target, 'imp-1', 10))?.revertFailed).toEqual([])
    expect(seen(target)).toEqual(before)
  })

  it('导入的告警改过价位，撤回照样删掉', async () => {
    const target = await machine()
    await target.services.alerts.act(target.controller, {
      type: 'create',
      symbol: '600519.XSHG',
      condition: 'above',
      price: 1800,
    })
    const alert = (await target.services.alerts.book())!.alerts[0]!
    record(target, [{ category: 'alerts', op: 'created', ref: alert.id, label: '告警' }])
    await target.services.alerts.act(target.controller, { type: 'edit', id: alert.id, patch: { price: 1900 } })
    expect((await revertBatch(target, 'imp-1', 10))?.revertFailed).toEqual([])
    expect((await target.services.alerts.book())!.alerts).toEqual([])
  })

  it('空脚本库盖掉了原脚本，撤回把原脚本放回来', async () => {
    const target = await machine()
    await target.controller.scriptLibraryAction({ type: 'create', language: 'pine', name: 'O', script: 'O' })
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
          payload: { group: 'library', values: { scripts: [] } },
        },
      },
      'backup.zip',
    )
    if (!applied.ok) throw new Error(applied.message)
    record(target, [applied.entry])
    expect((await revertBatch(target, 'imp-1', 10))?.revertFailed).toEqual([])
    expect(target.controller.store.state.prefs.scripts.map((file) => file.name)).toEqual(['O'])
  })

  it('监控规则第一次没撤全、再点：同参数不同名的另一条不算原稿；不重复加', async () => {
    const target = await machine()
    const input = { name: '原规则', metric: 'cpu', threshold: 1 } as never
    const rules: { id: string; name: string }[] = [
      { ...(input as object), id: 'other', name: '另一条' } as never,
      { ...(input as object), id: 'imported', name: '导入的' } as never,
    ]
    let n = 0
    target.services.monitor = {
      viewOrAbsent: () => Promise.resolve({ alerts: { rules } } as never),
      addRule: (rule) => {
        rules.push({ ...(rule as object), id: `r${++n}` } as never)
        return Promise.resolve({ ok: true as const, value: true as never })
      },
      removeRule: (id) => {
        const index = rules.findIndex((rule) => rule.id === id)
        if (index >= 0) rules.splice(index, 1)
        return Promise.resolve({ ok: true as const, value: true as never })
      },
    }
    record(target, [
      { category: 'workspaces', op: 'created', ref: workspaces(target)[0]!.id, label: '删不掉的' },
      { category: 'monitorRules', op: 'replaced', ref: 'imported', label: '规则', previous: input },
    ])
    expect((await revertBatch(target, 'imp-1', 10))?.revertedAt).toBeNull()
    expect((await revertBatch(target, 'imp-1', 11))?.revertedAt).toBeNull()
    expect(rules.map((rule) => rule.name)).toEqual(['另一条', '原规则'])
  })

  it('密钥旧值丢了如实报；「不再撤这一批」后更早的能撤', async () => {
    const target = await machine()
    target.services.secrets = { ...fakeSecrets, undo: () => Promise.resolve({ ok: false, error: 'no_undo' }) }
    await target.services.alerts.act(target.controller, {
      type: 'create',
      symbol: '600519.XSHG',
      condition: 'above',
      price: 1800,
    })
    const alert = (await target.services.alerts.book())!.alerts[0]!
    record(target, [{ category: 'alerts', op: 'created', ref: alert.id, label: '告警' }], 'imp-a', 1)
    record(target, [{ category: 'secrets', op: 'secrets', ref: 'batch', label: 'source-test' }], 'imp-b', 2)
    const failed = await revertBatch(target, 'imp-b', 10)
    expect(failed?.revertedAt).toBeNull()
    expect(failed?.revertFailed.map((note) => note.message)).toEqual(['旧值已经没有了'])
    expect(await revertBatch(target, 'imp-a', 11)).toBeNull()
    expect(dismissBatch(target, 'imp-b', 12)?.revertedAt).toBe(12)
    expect((await revertBatch(target, 'imp-a', 13))?.revertedAt).toBe(13)
  })
})

describe('撤回换掉的监控规则：按导入前同内容的条数补', () => {
  const origin = { name: '原规则', metric: 'cpu', threshold: 1 }
  type Rule = typeof origin & { id: string }
  function monitor(target: Machine, ids: string[]) {
    const state = { rules: ids.map((id): Rule => ({ ...origin, id })), readable: true, addFails: false }
    let n = 0
    target.services.monitor = {
      viewOrAbsent: () =>
        Promise.resolve(state.readable ? ({ alerts: { rules: structuredClone(state.rules) } } as never) : null),
      addRule: (rule) => {
        if (state.addFails) return Promise.resolve({ ok: false as const, error: 'offline' })
        const id = `r${++n}`
        state.rules.push({ ...(rule as unknown as typeof origin), id })
        return Promise.resolve({ ok: true as const, value: { id } as never })
      },
      removeRule: (id) => {
        state.rules = state.rules.filter((rule) => rule.id !== id)
        return Promise.resolve({ ok: true as const, value: true as never })
      },
    }
    return state
  }
  const names = (rules: Rule[]) => rules.map((rule) => rule.name).sort()
  async function replaceOne(target: Machine) {
    const row = {
      id: 'monitorRules:1',
      category: 'monitorRules',
      label: '导入的',
      detail: '',
      key: 'k',
      state: { status: 'new' },
      payload: { ...origin, name: '导入的' },
    } as const
    const applied = await applyStep(target, { op: 'replace', ref: 'a', row }, 'backup.zip')
    if (!applied.ok) throw new Error(applied.message)
    saveBatches(target.storage, [
      {
        id: 'imp-1',
        seq: 1,
        at: 1,
        file: 'backup.zip',
        kind: 'backup',
        entries: [applied.entry],
        failed: [],
        revertedAt: null,
        revertFailed: [],
      },
    ])
  }

  it('另一条一字不差的规则不冒充原稿', async () => {
    const target = await machine()
    const state = monitor(target, ['a', 'b'])
    await replaceOne(target)
    // 导入的那条已经被删掉：剩下那条一字不差的是另一条，原稿还得补回来。
    state.rules = state.rules.filter((rule) => rule.name !== '导入的')
    expect((await revertBatch(target, 'imp-1', 2))?.revertFailed).toEqual([])
    expect(names(state.rules)).toEqual(['原规则', '原规则'])
  })

  it('读不到监控列表：算失败，什么都不删不加', async () => {
    const target = await machine()
    const state = monitor(target, ['a'])
    await replaceOne(target)
    const before = structuredClone(state.rules)
    state.readable = false
    expect((await revertBatch(target, 'imp-1', 2))?.revertedAt).toBeNull()
    expect(state.rules).toEqual(before)
    state.readable = true
    expect((await revertBatch(target, 'imp-1', 3))?.revertedAt).toBe(3)
    expect(names(state.rules)).toEqual(['原规则'])
  })

  it('加回失败后重试：补回一条', async () => {
    const target = await machine()
    const state = monitor(target, ['a', 'b'])
    await replaceOne(target)
    state.addFails = true
    expect((await revertBatch(target, 'imp-1', 2))?.revertedAt).toBeNull()
    state.addFails = false
    expect((await revertBatch(target, 'imp-1', 3))?.revertedAt).toBe(3)
    expect(names(state.rules)).toEqual(['原规则', '原规则'])
  })

  it('早先写下的记录（没有进度）：别的项撤不成再点，恢复过的规则不再加一条', async () => {
    const target = await machine()
    const state = monitor(target, ['a'])
    await replaceOne(target)
    const batch = loadBatches(target.storage)[0]!
    await target.services.tasks.create(TASK)
    const [made] = target.tasks.tasks
    const task = { category: 'tasks' as const, op: 'created' as const, ref: made!.id, label: '任务' }
    saveBatches(target.storage, [{ ...batch, entries: [task, ...batch.entries] }])
    const { remove } = target.services.tasks
    target.services.tasks = { ...target.services.tasks, remove: () => Promise.resolve({ ok: false, status: 500 }) }
    expect((await revertBatch(target, 'imp-1', 2))?.revertedAt).toBeNull()
    expect(names(state.rules)).toEqual(['原规则'])
    target.services.tasks = { ...target.services.tasks, remove }
    expect((await revertBatch(target, 'imp-1', 3))?.revertFailed).toEqual([])
    expect(names(state.rules)).toEqual(['原规则'])
  })

  it('导入后另建的同内容规则不算已恢复：第一次撤回照样补回被换掉的那条', async () => {
    const target = await machine()
    const state = monitor(target, ['a'])
    await replaceOne(target)
    state.rules.push({ ...origin, id: 'mine' })
    expect((await revertBatch(target, 'imp-1', 2))?.revertFailed).toEqual([])
    expect(names(state.rules)).toEqual(['原规则', '原规则'])
  })
})

describe('撤回新建的：已经被手动删掉的算撤成', () => {
  const revertGone = async (target: Machine, category: BatchEntry['category']) => {
    saveBatches(target.storage, [
      {
        id: 'imp-1',
        seq: 1,
        at: 1,
        file: 'backup.zip',
        kind: 'backup',
        entries: [{ category, op: 'created', ref: category === 'prefs' ? 'library' : 'gone', label: '删过的' }],
        failed: [],
        revertedAt: null,
        revertFailed: [],
      },
    ])
    return (await revertBatch(target, 'imp-1', 2))!
  }
  const missing = () => Promise.resolve({ ok: false as const, status: 404 })
  // 每类给一个读得到、删不存在的就报错的现场。
  const readable = async () => {
    const target = await machine()
    target.services.monitor = {
      viewOrAbsent: () => Promise.resolve({ alerts: { rules: [] } } as never),
      addRule: () => Promise.resolve({ ok: false as const, error: '404' }),
      removeRule: () => Promise.resolve({ ok: false as const, error: '404' }),
    }
    target.services.tasks = { ...target.services.tasks, remove: missing }
    target.services.sources = () =>
      ({
        list: () => Promise.resolve({ ok: true, value: [{ id: 'broken', text: '认不出的内容' }] }),
        remove: () => Promise.resolve({ ok: false, message: '404' }),
      }) as never
    return target
  }

  it.each(['workspaces', 'watchlists', 'alerts', 'monitorRules', 'tasks', 'sources', 'prefs'] as const)(
    '%s',
    async (category) => {
      const done = await revertGone(await readable(), category)
      expect(done.revertFailed).toEqual([])
      expect(done.revertedAt).toBe(2)
    },
  )

  it.each(['alerts', 'monitorRules', 'tasks', 'sources'] as const)('%s 读不到现状：算失败', async (category) => {
    const target = await readable()
    target.services.alerts = { ...target.services.alerts, book: () => Promise.resolve(null) }
    target.services.monitor = { ...target.services.monitor, viewOrAbsent: () => Promise.resolve(null) }
    target.services.tasks = { ...target.services.tasks, list: () => Promise.resolve(null) }
    target.services.sources = () => null
    expect((await revertGone(target, category)).revertedAt).toBeNull()
  })
})
