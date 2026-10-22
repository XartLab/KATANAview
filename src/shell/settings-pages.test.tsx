// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { SETTINGS_PAGES } from './settings-pages'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

describe('设置窗口的页表', () => {
  it('页 id 与每页的设置项 id 都不重复，标题和说明都写了', () => {
    expect(new Set(SETTINGS_PAGES.map((page) => page.id)).size).toBe(SETTINGS_PAGES.length)
    for (const page of SETTINGS_PAGES) {
      expect(page.title).not.toBe('')
      expect(new Set(page.items.map((item) => item.id)).size).toBe(page.items.length)
      for (const item of page.items) {
        expect(item.title).not.toBe('')
        expect(item.description).not.toBe('')
      }
    }
  })

  it('每一页按登记的设置项 id 画：全部显示时每项的标题都在，有几项的页只显示一项时比全部显示短', () => {
    const controller = createConsoleController(memory())
    for (const page of SETTINGS_PAGES) {
      const all = renderToStaticMarkup(<page.Page controller={controller} show={() => true} />)
      for (const item of page.items) expect(all).toContain(item.title)
      for (const item of page.items) {
        const one = renderToStaticMarkup(<page.Page controller={controller} show={(id) => id === item.id} />)
        expect(one).toContain(item.title)
        // 只有一项的页（时区）只显示这一项就是全部
        if (page.items.length > 1) expect(one.length).toBeLessThan(all.length)
      }
    }
  })
})
