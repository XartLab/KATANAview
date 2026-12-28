// SPDX-License-Identifier: AGPL-3.0-only
import { workspaceName } from '../../panels/kit/workspace-name'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { StoragePort } from '../../workspace/model'
import { createConsoleController, PREFS_STORAGE_KEY, TEMPLATE_STORAGE_KEY } from '../../workspace/store'
import { MyStuff } from './MyStuff'
import { currentChartId, deleteChartTemplate, myStuffRows, removeWorkspaceFromMine } from './my-stuff'
import type { WindowLocks } from '../../workspace/window-locks'

// 「我的」（#724）：三个标签各自列出对应存储里的条目（我的脚本在个人偏好、图表模板在模板簿、工作区在存档），不另存一份。

const script = (title: string, overlay: boolean) =>
  JSON.stringify({
    title,
    overlay,
    outputs: [{ title: 'X', kind: 'line', color: '#00ff00' }],
    source:
      'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { out(0, close) }',
  })

const snapshot = { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [] }

const memory = (seed: Record<string, unknown>): StoragePort => {
  const data = new Map(Object.entries(seed).map(([key, value]) => [key, JSON.stringify(value)]))
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

const controller = () =>
  createConsoleController(
    memory({
      [PREFS_STORAGE_KEY]: {
        scripts: [
          { id: 's-1', name: '我的快线', script: script('EMA', true) },
          { id: 's-2', name: '动量', script: script('MOM', false) },
        ],
      },
      [TEMPLATE_STORAGE_KEY]: {
        chart: { items: { 日内: snapshot, 波段: snapshot }, defaultName: '波段' },
        dom: { items: { 盘口模板: snapshot }, defaultName: null },
      },
    }),
  )

const render = (tab: 'scripts' | 'templates' | 'workspaces') => {
  const app = controller()
  const workspaceId = app.activeWorkspace().id
  return {
    app,
    html: renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <MyStuff
          controller={app}
          workspaceId={workspaceId}
          initialTab={tab}
          onLoad={() => {}}
          onRemoveWorkspace={() => Promise.resolve({ ok: true })}
        />
      </I18nProvider>,
    ),
  }
}

beforeAll(() => activateLocale('zh-CN'))

describe('「我的」', () => {
  it('三个标签：脚本、图表模板、工作区', () => {
    const { html } = render('scripts')
    // KatanaUI 的标签页把 aria-label 写在 role 前面：两个属性在同一个标签上就行，不管次序。
    expect(html).toMatch(/<div(?=[^>]*role="tablist")(?=[^>]*aria-label="我的东西")[^>]*>/)
    for (const name of ['脚本', '图表模板', '工作区']) expect(html).toMatch(new RegExp(`role="tab"[^>]*>${name}<`))
  })

  it('表头只有名字、类型（存储没记来源与改动时间，不放全是「—」的空列，#155）', () => {
    for (const tab of ['scripts', 'templates', 'workspaces'] as const) {
      const { html } = render(tab)
      const headers = [...html.matchAll(/role="columnheader"[^>]*>(.*?)<\/span>/g)].map((match) => match[1])
      expect(headers.slice(0, 2)).toEqual(['名字', '类型'])
      expect(html).not.toContain('来源')
      expect(html).not.toContain('改动时间')
    }
  })

  it('脚本：列出个人偏好里我的脚本，类型照脚本的声明（叠主图 / 副图）', () => {
    const { html } = render('scripts')
    expect(html).toContain('aria-label="脚本"')
    expect(html).toContain('<b>我的快线</b>')
    expect(html).toContain('<b>动量</b>')
    expect(html).toContain('指标 · 叠主图')
    expect(html).toContain('指标 · 副图')
    expect(html).toContain('aria-label="删除：动量"')
    expect(html).not.toContain('<b>日内</b>')
  })

  it('图表模板：列出图表的模板簿（别的面板的模板不列），新建默认的那份写出来', () => {
    const { html } = render('templates')
    expect(html).toContain('aria-label="图表模板"')
    expect(html).toContain('<b>日内</b>')
    expect(html).toContain('<b>波段</b>')
    expect(html).toContain('图表 · 新建默认')
    expect(html).not.toContain('盘口模板')
    expect(html).not.toContain('<b>我的快线</b>')
  })

  it('工作区：列出存档里的工作区，正在看的那个亮灯、不能「打开」', () => {
    const { app, html } = render('workspaces')
    const current = app.activeWorkspace()
    expect(html).toContain('aria-label="工作区"')
    expect(html).toContain(`<b>${workspaceName(current)}</b>`)
    expect(html).toContain('正在看')
    expect(html).toMatch(new RegExp(`aria-label="打开：${workspaceName(current)}"[^>]*disabled`))
  })

  it('改名经我的脚本的唯一入口：表跟着存储变', async () => {
    const app = controller()
    expect((await app.scriptLibraryAction({ type: 'rename', id: 's-1', name: '新名字' })).ok).toBe(true)
    const rows = myStuffRows('scripts', {
      scripts: app.store.state.prefs.scripts,
      chartTemplates: app.store.state.templates.chart,
      workspaces: app.store.state.workspace.workspaces,
      workspaceId: app.activeWorkspace().id,
    })
    expect(rows.map((row) => row.name)).toEqual(['新名字', '动量'])
  })

  it('撤销删除工作区：原样（同一个 id、名字、面板）放回原来的位置', () => {
    const app = controller()
    const second = app.createWorkspace('ws-second')
    expect(second).toBe('ws-second')
    const before = app.store.state.workspace.workspaces
    const first = before[0]
    expect(app.removeWorkspace(first.id)).not.toBeNull()
    expect(app.store.state.workspace.workspaces.map((item) => item.id)).toEqual(['ws-second'])
    expect(app.restoreWorkspace(first, 0).ok).toBe(true)
    expect(app.store.state.workspace.workspaces).toEqual(before)
    expect(app.restoreWorkspace(first, 0).ok).toBe(false)
  })

  it('撤销删除图表模板：模板放回（还是新建默认），原来引用它的图（含别的工作区里的）接回去，设置不动', () => {
    const app = controller()
    const charts = () =>
      app.store.state.workspace.workspaces
        .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
        .filter((widget) => widget.kind === 'chart')
    const first = currentChartId(app.activeWorkspace())!
    expect(app.panelAction(first, { type: 'template', op: 'load', name: '波段' }).ok).toBe(true)
    const other = app.createWorkspace('ws-other')!
    const pane = app.store.state.workspace.workspaces.find((item) => item.id === other)!.layout.panes[0].id
    const second = app.addWidget(other, pane, 'chart')!
    expect(app.panelAction(second, { type: 'template', op: 'load', name: '波段' }).ok).toBe(true)
    const linkedBefore = charts().map((widget) => [widget.id, widget.config.template])
    expect(linkedBefore).toEqual([
      [first, '波段'],
      [second, '波段'],
    ])

    const deleted = deleteChartTemplate(app, first, '波段')
    if (!deleted.ok) throw new Error(deleted.message)
    expect(Object.keys(app.store.state.templates.chart!.items)).toEqual(['日内'])
    expect(charts().map((widget) => widget.config.template)).toEqual([null, null])

    expect(deleted.undo().ok).toBe(true)
    expect(Object.keys(app.store.state.templates.chart!.items).sort()).toEqual(['日内', '波段'].sort())
    expect(app.store.state.templates.chart!.defaultName).toBe('波段')
    expect(charts().map((widget) => [widget.id, widget.config.template])).toEqual(linkedBefore)
  })

  it('撤销删除图表模板时已经有别的模板叫这个名字：不放回、说原因，引用它的图不指向别人的模板', () => {
    const app = controller()
    const chart = currentChartId(app.activeWorkspace())!
    expect(app.panelAction(chart, { type: 'template', op: 'load', name: '波段' }).ok).toBe(true)
    const deleted = deleteChartTemplate(app, chart, '波段')
    if (!deleted.ok) throw new Error(deleted.message)
    expect(app.panelAction(chart, { type: 'template', op: 'rename', name: '日内', newName: '波段' }).ok).toBe(true)
    const before = app.store.state.templates.chart
    const undone = deleted.undo()
    expect(undone).toEqual({ ok: false, message: '放不回去：已经有一个叫「波段」的模板，先把它改个名' })
    expect(app.store.state.templates.chart).toBe(before)
    expect(Object.keys(app.store.state.templates.chart!.items)).toEqual(['波段'])
    const widget = app.store.state.workspace.workspaces[0].layout.panes
      .flatMap((pane) => pane.widgets)
      .find((item) => item.id === chart)!
    expect(widget.config.template).toBeNull()
  })

  it('当前的图：默认工作区里有图表就是它，没有图表是 null', () => {
    const app = controller()
    const workspace = app.activeWorkspace()
    const chart = workspace.layout.panes.flatMap((pane) => pane.widgets).find((widget) => widget.kind === 'chart')
    expect(currentChartId(workspace)).toBe(chart?.id ?? null)
    expect(currentChartId({ ...workspace, layout: { ...workspace.layout, panes: [] } })).toBeNull()
  })
})

/** 别的窗口占着 taken 里的工作区：拿不到它们的锁（同 window-locks.ts 的语义，只是不经浏览器）。 */
const fakeLocks = (taken: Set<string>): WindowLocks => {
  const held = new Set<string>()
  return {
    supported: true,
    claim: (id) => {
      if (taken.has(id)) return Promise.resolve(false)
      held.add(id)
      return Promise.resolve(true)
    },
    release: (id) => {
      held.delete(id)
    },
    held: () => held,
    elsewhere: () => taken,
    refresh: () => Promise.resolve(),
    subscribe: () => () => {},
    dispose: () => {},
  }
}

describe('「我的」里删正在看的工作区', () => {
  const setup = (taken: string[]) => {
    const app = createConsoleController(memory({}), undefined, undefined, { locks: fakeLocks(new Set(taken)) })
    const first = app.activeWorkspace().id
    app.createWorkspace('ws-b')
    app.createWorkspace('ws-c')
    app.activateWorkspace(first)
    const went: string[] = []
    const go = (id: string) => {
      went.push(id)
      return Promise.resolve()
    }
    return { app, first, went, go }
  }

  it('旁边那个在别的窗口里开着：跳过它，切到拿得到锁的那个，切成了才删', async () => {
    const { app, first, went, go } = setup(['ws-b'])
    expect(await removeWorkspaceFromMine(app, first, first, go)).toEqual({ ok: true })
    expect(went).toEqual(['ws-c'])
    expect(app.locks.held().has('ws-c')).toBe(true)
    expect(app.store.state.workspace.activeWorkspaceId).toBe('ws-c')
    expect(app.store.state.workspace.workspaces.map((item) => item.id)).toEqual(['ws-b', 'ws-c'])
  })

  it('别的工作区都在别的窗口里开着：不切、不删，说原因', async () => {
    const { app, first, went, go } = setup(['ws-b', 'ws-c'])
    expect(await removeWorkspaceFromMine(app, first, first, go)).toEqual({
      ok: false,
      message: '没删：别的工作区都在另一个窗口里打开，这个窗口切不过去',
    })
    expect(went).toEqual([])
    expect(app.store.state.workspace.workspaces.map((item) => item.id)).toEqual([first, 'ws-b', 'ws-c'])
    expect(app.store.state.workspace.activeWorkspaceId).toBe(first)
  })

  it('要删的那个在别的窗口里开着：不切、不删', async () => {
    const { app, first, went, go } = setup(['ws-b'])
    const result = await removeWorkspaceFromMine(app, 'ws-b', first, go)
    expect(result.ok).toBe(false)
    expect(went).toEqual([])
    expect(app.store.state.workspace.workspaces).toHaveLength(3)
  })
})
