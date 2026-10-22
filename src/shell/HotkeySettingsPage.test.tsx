// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { HotkeySettingsPage } from './HotkeySettingsPage'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

const row = (html: string, id: string) => {
  const start = html.indexOf(`data-hotkey="${id}"`)
  return html.slice(start, html.indexOf('role="row"', start + 1))
}

describe('设置 › 快捷键', () => {
  it('每个动作一行：名字、范围、现在的键；没改过的「恢复默认」是灰的，全部恢复也是灰的', () => {
    const controller = createConsoleController(memory())
    const html = renderToStaticMarkup(<HotkeySettingsPage controller={controller} show={() => true} />)
    const reset = row(html, 'chart.resetView')
    expect(reset).toContain('重置图表视图')
    expect(reset).toContain('图表面板')
    expect(reset).toContain('aria-label="Alt+R"')
    expect(reset).toMatch(/aria-label="恢复默认：重置图表视图" disabled=""/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>全部恢复默认/)
  })

  it('改过的标「已改」、显示新键；清除了显示「无」', () => {
    const controller = createConsoleController(memory())
    controller.setHotkey('chart.resetView', ['Alt+Y'])
    controller.setHotkey('chart.goToDate', [])
    const html = renderToStaticMarkup(<HotkeySettingsPage controller={controller} show={() => true} />)
    const reset = row(html, 'chart.resetView')
    expect(reset).toContain('已改')
    expect(reset).toContain('aria-label="Alt+Y"')
    expect(reset).not.toContain('aria-label="Alt+R"')
    expect(row(html, 'chart.goToDate')).toContain('>无<')
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>全部恢复默认/)
  })
})
