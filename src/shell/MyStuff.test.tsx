// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import type { StoragePort } from '../workspace/model'
import { createConsoleController, PREFS_STORAGE_KEY, TEMPLATE_STORAGE_KEY } from '../workspace/store'
import { MyStuff } from './MyStuff'
import { currentChartId, myStuffRows } from './my-stuff'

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
          onRemoveWorkspace={() => true}
        />
      </I18nProvider>,
    ),
  }
}

beforeAll(() => activateLocale('zh-CN'))

describe('「我的」', () => {
  it('三个标签：脚本、图表模板、工作区', () => {
    const { html } = render('scripts')
    expect(html).toMatch(/role="tablist"[^>]*aria-label="我的东西"/)
    for (const name of ['脚本', '图表模板', '工作区']) expect(html).toMatch(new RegExp(`role="tab"[^>]*>${name}<`))
  })

  it('脚本：列出个人偏好里我的脚本，类型照脚本的声明（叠主图 / 副图），来源与改动时间没记写「—」', () => {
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
    expect(html).toContain(`<b>${current.name}</b>`)
    expect(html).toContain('正在看')
    expect(html).toMatch(new RegExp(`aria-label="打开：${current.name}"[^>]*disabled`))
  })

  it('改名经我的脚本的唯一入口：表跟着存储变', () => {
    const app = controller()
    expect(app.scriptLibraryAction({ type: 'rename', id: 's-1', name: '新名字' }).ok).toBe(true)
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
    expect(app.restoreWorkspace(first, 0)).toBe(true)
    expect(app.store.state.workspace.workspaces).toEqual(before)
    expect(app.restoreWorkspace(first, 0)).toBe(false)
  })

  it('当前的图：默认工作区里有图表就是它，没有图表是 null', () => {
    const app = controller()
    const workspace = app.activeWorkspace()
    const chart = workspace.layout.panes.flatMap((pane) => pane.widgets).find((widget) => widget.kind === 'chart')
    expect(currentChartId(workspace)).toBe(chart?.id ?? null)
    expect(currentChartId({ ...workspace, layout: { ...workspace.layout, panes: [] } })).toBeNull()
  })
})
