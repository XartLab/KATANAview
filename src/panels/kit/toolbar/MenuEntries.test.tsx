// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import { it } from 'vite-plus/test'
import { warmUp } from '../../../ui/browser-test-support'

// 暂停计时器，让图型菜单已卸载、回焦还在排队时，覆盖层先拿到焦点。
const fixture = `
<div id="root"></div>
<script type="module">
  import { createElement as h } from 'react'
  import { createRoot } from 'react-dom/client'
  import { I18nProvider } from '@lingui/react'
  import { i18n } from '/src/i18n/i18n.ts'
  import { DropdownTool } from '/src/panels/kit/toolbar/MenuEntries.tsx'

  const root = createRoot(document.getElementById('root'))
  function tool(title, label) {
    const entries = [{ type: 'item', label, onSelect: () => {
      render(label)
      if (label === '线') setTimeout(() => render('线已更新'), 0)
    } }]
    return h(DropdownTool, { title, label: title, entries })
  }
  function render(value) {
    root.render(h(I18nProvider, { i18n }, tool('图表类型：' + value, '线'), tool('覆盖层', '叠加品种'), h('output', null, value)))
  }
  render('蜡烛')
</script>`

it('图型菜单退场时，已经打开的覆盖层菜单仍可选择，关闭后焦点回到覆盖层', async () => {
  const server = await createServer({
    cacheDir: 'node_modules/.vite-menu-entries-test',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'menu-entries-test',
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__menus__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(await vite.transformIndexHtml('/__menus__', fixture))
          })
        },
      },
    ],
  })
  try {
    await server.listen()
    const browser = await chromium.launch(
      process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {},
    )
    try {
      await warmUp(browser, server, '/__menus__')
      const page = await browser.newPage()
      await page.clock.install({ time: 0 })
      await page.goto(`${server.resolvedUrls!.local[0]}__menus__`)
      await page.getByRole('button', { name: '图表类型' }).click()
      await page.clock.pauseAt(60_000)
      await page.getByRole('menuitem', { name: '线' }).click()
      await expect(page.locator('output')).toHaveText('线')
      const overlays = page.getByRole('button', { name: '覆盖层' })
      await overlays.click()
      await expect(page.getByRole('menu', { name: '覆盖层' })).toBeFocused()
      await page.clock.resume()
      await expect(page.locator('output')).toHaveText('线已更新')
      await page.keyboard.press('ArrowDown')
      await expect(page.getByRole('menuitem', { name: '叠加品种' })).toBeFocused()
      await expect(overlays).toHaveAttribute('aria-expanded', 'true')
      await page.getByRole('menuitem', { name: '叠加品种' }).click()
      await expect(page.locator('output')).toHaveText('叠加品种')
      await expect(overlays).toBeFocused()
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
  }
}, 120_000)
