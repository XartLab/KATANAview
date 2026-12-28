// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Drawing } from '@katanaview/chart'
import { decodeWorkspaceState, emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from './model'
import { createWindowsEnv } from './windows-test-env'

/** 锁是浏览器在回调的 Promise 结束后才放的：放掉以后等一拍，别的窗口才拿得到。 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

// 多窗口第 1 步（决策记录 0028）：一个窗口一个工作区，窗口之间不互相覆盖。窗口是共用存储 / 锁 / 通道的几个控制器（windows-test-env.ts）。

const saved = (env: ReturnType<typeof createWindowsEnv>) => decodeWorkspaceState(env.data.get(WORKSPACE_STORAGE_KEY)!)!
const widgetsOf = (window: { controller: { store: { state: { workspace: ReturnType<typeof saved> } } } }, id: string) =>
  window.controller.store.state.workspace.workspaces
    .find((item) => item.id === id)!
    .layout.panes.flatMap((pane) => pane.widgets)

/** 重新打开时读到的工作区（脚本正文从库里取回）。 */
const createWorkspaceReader = (env: ReturnType<typeof createWindowsEnv>) =>
  env.openWindow().controller.store.state.workspace.workspaces

/** 两个窗口各开一个工作区：a 窗口看 ws-a（原来的那个），b 窗口看新建的 ws-b。 */
async function twoWindows() {
  const env = createWindowsEnv()
  // 从空工作区起步：第一次打开给的默认版面里已有面板，会混进下面按格子数的断言。
  env.data.set(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
  const a = env.openWindow()
  const first = a.controller.store.state.workspace.activeWorkspaceId
  await a.controller.claimWorkspace(first)
  a.controller.createWorkspace('ws-b')
  await env.flush()
  const b = env.openWindow()
  expect(await b.controller.claimWorkspace('ws-b')).toBe(true)
  return { env, a, b, first }
}

describe('同一个工作区只在一个窗口打开', () => {
  it('拿不到锁就不激活，也不写存档', async () => {
    const { env, a, b, first } = await twoWindows()
    await env.flush()
    const before = env.data.get(WORKSPACE_STORAGE_KEY)
    expect(await b.controller.claimWorkspace(first)).toBe(false)
    expect(b.controller.store.state.workspace.activeWorkspaceId).toBe('ws-b')
    expect([...b.locks.held()]).toEqual(['ws-b'])
    expect(env.data.get(WORKSPACE_STORAGE_KEY)).toBe(before)
    expect([...a.locks.held()]).toEqual([first])
  })

  it('切到另一个工作区时放掉原来的，别的窗口就拿得到了', async () => {
    const { a, b, first } = await twoWindows()
    expect(await a.controller.claimWorkspace('ws-b')).toBe(false)
    // 被挡下时原来的不放，窗口还能回去。
    expect([...a.locks.held()]).toEqual([first])
    expect(await b.controller.claimWorkspace(first)).toBe(false)
    a.controller.createWorkspace('ws-c')
    expect(await a.controller.claimWorkspace('ws-c')).toBe(true)
    expect([...a.locks.held()]).toEqual(['ws-c'])
    await tick()
    expect(await b.controller.claimWorkspace(first)).toBe(true)
    expect([...b.locks.held()]).toEqual([first])
  })

  it('连着快速切换只认最后一次，不会拿着没在看的锁', async () => {
    const env = createWindowsEnv()
    const a = env.openWindow()
    a.controller.createWorkspace('ws-b')
    a.controller.createWorkspace('ws-c')
    const results = await Promise.all([a.controller.claimWorkspace('ws-b'), a.controller.claimWorkspace('ws-c')])
    expect(results).toEqual([false, true])
    expect([...a.locks.held()]).toEqual(['ws-c'])
  })

  it('命令搜索与 Agent 请切工作区：先拿锁，「别处占着」还没刷新时拿不到也不切、回失败（PR #2298 审查）', async () => {
    const env = createWindowsEnv()
    env.data.set(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const a = env.openWindow()
    const first = a.controller.store.state.workspace.activeWorkspaceId
    await a.controller.claimWorkspace(first)
    a.controller.createWorkspace('ws-b')
    await env.flush()
    // b 是后开的窗口，还没问过浏览器谁占着哪些：它眼里 a 开着的那个还是空闲的。
    const b = env.openWindow()
    const seen: string[] = []
    b.controller.onWorkspaceRequest((id) => seen.push(id))
    expect([...b.locks.elsewhere()]).toEqual([])
    expect(await b.controller.requestWorkspace(first)).toMatchObject({ ok: false })
    expect(seen).toEqual([])
    expect([...b.locks.held()]).toEqual([])
    expect(await b.controller.requestWorkspace('ws-b')).toEqual({ ok: true })
    expect(seen).toEqual(['ws-b'])
    // 界面照 Ctrl+数字 导航过去，路由再拿锁是本窗口已经持有的，一定成。
    expect(await b.controller.claimWorkspace('ws-b')).toBe(true)
    expect([...b.locks.held()]).toEqual(['ws-b'])
  })

  it('别的窗口开着的工作区不让删；自己的删了就放锁', async () => {
    const { a, b, first } = await twoWindows()
    await a.locks.refresh()
    expect(a.controller.removeWorkspace('ws-b')).toBeNull()
    expect(a.controller.store.state.workspace.workspaces.map((item) => item.id)).toContain('ws-b')
    expect(b.controller.removeWorkspace('ws-b')).not.toBeNull()
    expect([...b.locks.held()]).toEqual([])
    await tick()
    await a.locks.refresh()
    expect(await a.controller.claimWorkspace(first)).toBe(true)
  })

  it('直接打开应用：不选被别的窗口占着的，全被占着就新建一个', async () => {
    const { env, a, b, first } = await twoWindows()
    await env.flush()
    const c = env.openWindow()
    const picked = await c.controller.freeWorkspaceId()
    expect(picked).not.toBeNull()
    expect([first, 'ws-b']).not.toContain(picked)
    expect(a.controller.store.state.workspace.workspaces.length).toBeGreaterThanOrEqual(2)
    expect(b.locks.held().has('ws-b')).toBe(true)
  })
})

describe('窗口之间不互相覆盖存档', () => {
  it('两个窗口各改自己的工作区，存档里两边的改动都在，刷新（重新读存档）后也在', async () => {
    const { env, a, b, first } = await twoWindows()
    const idA = a.controller.addWidget(first, 'p1', 'chart')!
    const idB = b.controller.addWidget('ws-b', 'p1', 'dom')!
    a.controller.panelAction(idA, { type: 'set', key: 'timeframe', value: 'H1' })
    await env.flush()
    const stored = saved(env)
    const kinds = (id: string) =>
      stored.workspaces.find((item) => item.id === id)!.layout.panes[0].widgets.map((w) => w.kind)
    expect(kinds(first)).toEqual(['chart'])
    expect(kinds('ws-b')).toEqual(['dom'])
    // 两个窗口收到对方的改动以后，各自的内存里也都是两边的。
    expect(widgetsOf(a, 'ws-b').map((w) => w.id)).toEqual([idB])
    expect(widgetsOf(b, first).map((w) => w.id)).toEqual([idA])
    expect(widgetsOf(b, first)[0].config.settings).toEqual({ timeframe: 'H1' })
    // 刷新 = 新窗口读存档：看到的是合并后的存档。
    const reloaded = env.openWindow()
    expect(widgetsOf(reloaded, first).map((w) => w.id)).toEqual([idA])
    expect(widgetsOf(reloaded, 'ws-b').map((w) => w.id)).toEqual([idB])
  })

  it('写之前对方刚写的、本窗口还没收到：写的时候读最新的合并，不盖掉', async () => {
    const { env, a, b, first } = await twoWindows()
    // 窗口 a 收不到事件（模拟事件还在路上）时，b 先写，a 再写。
    const idB = b.controller.addWidget('ws-b', 'p1', 'dom')!
    const idA = a.controller.addWidget(first, 'p1', 'chart')!
    const stored = saved(env)
    const kinds = (id: string) =>
      stored.workspaces.find((item) => item.id === id)!.layout.panes[0].widgets.map((w) => w.id)
    expect(kinds(first)).toEqual([idA])
    expect(kinds('ws-b')).toEqual([idB])
    await env.flush()
    expect(widgetsOf(a, 'ws-b').map((w) => w.id)).toEqual([idB])
  })

  it('收到的存档里本窗口持有的工作区被盖成了旧的，会把本地的写回去', async () => {
    const { env, a, first } = await twoWindows()
    const idA = a.controller.addWidget(first, 'p1', 'chart')!
    await env.flush()
    // 另一个窗口（读到的是旧存档）整份写了一份没有 idA 的存档，窗口 a 收到。
    const stale = saved(env)
    stale.workspaces = stale.workspaces.map((item) =>
      item.id === first
        ? {
            ...item,
            layout: {
              ...item.layout,
              panes: item.layout.panes.map((p) => ({ ...p, widgets: [], activeWidgetIndex: -1 })),
            },
          }
        : item,
    )
    const raw = JSON.stringify(stale)
    env.data.set(WORKSPACE_STORAGE_KEY, raw)
    a.controller.receiveArchive(raw)
    // 本地不被盖：窗口里还有 idA；存档被写回去。
    expect(widgetsOf(a, first).map((w) => w.id)).toEqual([idA])
    const repaired = saved(env)
      .workspaces.find((item) => item.id === first)!
      .layout.panes[0].widgets.map((w) => w.id)
    expect(repaired).toEqual([idA])
  })

  it('别的窗口新建、改名、删除工作区，这边照常跟上', async () => {
    const { env, a, b } = await twoWindows()
    b.controller.createWorkspace('ws-new')
    b.controller.renameWorkspaceTab('ws-new', '新的')
    await env.flush()
    const names = () => a.controller.store.state.workspace.workspaces.map((item) => item.name)
    expect(names()).toContain('新的')
    a.controller.renameWorkspaceTab('ws-b', '被改名')
    await env.flush()
    expect(b.controller.store.state.workspace.workspaces.find((item) => item.id === 'ws-b')!.name).toBe('被改名')
    // 窗口在看的工作区不被别的窗口带走。
    expect(a.controller.store.state.workspace.activeWorkspaceId).not.toBe('ws-new')
  })
})

describe('手动保存与没有 Web Locks 的环境', () => {
  it('手动保存只写本窗口拥有的工作区，别的窗口刚写的不被盖掉', async () => {
    const { env, a, b, first } = await twoWindows()
    // 窗口 a 没收到 b 的改动（事件还在路上）时手动保存。
    const idB = b.controller.addWidget('ws-b', 'p1', 'dom')!
    expect(a.controller.saveArchive()).toBe(true)
    const stored = saved(env)
    const kinds = (id: string) =>
      stored.workspaces.find((item) => item.id === id)!.layout.panes[0].widgets.map((w) => w.id)
    expect(kinds('ws-b')).toEqual([idB])
    expect(stored.workspaces.map((item) => item.id)).toContain(first)
  })

  it.each([false, true])(
    '两边图上都有长脚本时连着新建工作区：存档停得下来，一个不丢（在脚本库里：%s）',
    async (listed) => {
      const { env, a, b, first } = await twoWindows()
      for (const [window, id] of [
        [a, first],
        [b, 'ws-b'],
      ] as const) {
        const { controller } = window
        const chart = controller.addWidget(id, 'p1', 'chart')!
        const script = `indicator("${id}")\nx=input.int(1,"x")\n//${'x'.repeat(150)}`
        let scriptId: string | undefined = `gone-${id}`
        if (listed) {
          const made = await controller.scriptLibraryAction({ type: 'create', language: 'pine', name: id, script })
          if (made.ok) scriptId = made.id
        }
        const added = controller.panelAction(chart, { type: 'addLayer', ref: 'pine', scriptId, script })
        if (!added.ok) throw new Error(added.message)
        controller.panelAction(chart, { type: 'layer', id: added.id!, params: { x: 2 } })
      }
      await env.flush()
      for (const copy of ['c1', 'c2', 'c3']) b.controller.cloneWorkspaceTab(copy, 'ws-b')
      expect(await env.flush()).toBe(0)
      const stored = createWorkspaceReader(env)
      expect(stored.map((item) => item.id).sort()).toEqual([first, 'ws-b', 'c1', 'c2', 'c3'].sort())
      for (const item of stored) {
        const [layer] = item.layout.panes[0].widgets[0].config.layers
        const script = expect.stringMatching(
          item.id === first ? `^indicator\\("${first}"\\)[^]*x{150}$` : /^indicator\("ws-b"\)[^]*x{150}$/,
        )
        expect(layer).toMatchObject({ params: { x: 2 }, script, before: { script } })
      }
    },
  )

  it('没有 Web Locks 时两个窗口开着同一个工作区各改各的：不会来回写回去停不下来', async () => {
    const env = createWindowsEnv()
    const a = env.openWindow({ locks: false })
    const b = env.openWindow({ locks: false })
    const id = a.controller.activeWorkspace().id
    expect(await a.controller.claimWorkspace(id)).toBe(true)
    expect(await b.controller.claimWorkspace(id)).toBe(true)
    a.controller.addWidget(id, 'p1', 'chart')
    b.controller.addWidget(id, 'p1', 'dom')
    expect(await env.flush()).toBe(0)
  })
})

describe('全局同步的画图跨窗口（#694）', () => {
  const line = (id: string) => ({ id, kind: 'trend-line' }) as unknown as Drawing
  const ids = (widgets: { drawings?: Record<string, readonly Drawing[]> }[], symbol: string) =>
    widgets.map((widget) => widget.drawings?.[symbol]?.map((drawing) => drawing.id))

  it('一个窗口画了，另一个窗口拥有的全局工作区里的图跟着换成同一份，存档里也是', async () => {
    const { env, a, b, first } = await twoWindows()
    const chartA = a.controller.addWidget(first, 'p1', 'chart')!
    const chartB = b.controller.addWidget('ws-b', 'p1', 'chart')!
    b.controller.panelAction(chartB, { type: 'drawings', symbol: 'AAA', drawings: [line('dw_b')] })
    await env.flush()
    // b 先开全局：它这边的画图发给别的窗口，但 a 的工作区还没开全局，不收。
    expect(b.controller.panelAction(chartB, { type: 'drawingSync', mode: 'global' })).toEqual({ ok: true })
    await env.flush()
    expect(ids(widgetsOf(a, first), 'AAA')).toEqual([undefined])
    // a 开全局：合进 b 的那一份（a 本地读到的存档里有），也发给 b。
    expect(a.controller.panelAction(chartA, { type: 'drawingSync', mode: 'global' })).toEqual({ ok: true })
    await env.flush()
    expect(ids(widgetsOf(a, first), 'AAA')).toEqual([['dw_b']])
    // a 上画一条：b 拥有的 ws-b 由 b 改，b 的内存、存档、a 读到的都是同一份，不被写回成旧的。
    a.controller.panelAction(chartA, { type: 'drawings', symbol: 'AAA', drawings: [line('dw_b'), line('dw_a')] })
    await env.flush()
    expect(ids(widgetsOf(b, 'ws-b'), 'AAA')).toEqual([['dw_b', 'dw_a']])
    const stored = saved(env)
    const storedWidgets = (id: string) => stored.workspaces.find((item) => item.id === id)!.layout.panes[0].widgets
    expect(ids(storedWidgets('ws-b'), 'AAA')).toEqual([['dw_b', 'dw_a']])
    expect(ids(storedWidgets(first), 'AAA')).toEqual([['dw_b', 'dw_a']])
    expect(ids(widgetsOf(a, 'ws-b'), 'AAA')).toEqual([['dw_b', 'dw_a']])
  })
})
