// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 和 TrialBar 一样在浏览器里挂真实组件。只改变面板宽度，工作台窗口始终够宽。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { inboxClient } from '/src/connections/agent/inbox.ts'
import { PanelHostContext } from '/src/panels/kit/host.ts'
import { InboxBody } from '/src/panels/inbox/InboxBody.tsx'
import { createConsoleController } from '/src/workspace/store.ts'
const host = createConsoleController({ getItem: () => null, setItem: () => {} })
inboxClient.list = async () => ({
  entries: ['甲', '乙'].map(id => ({
    id, title: id, ts: 1, source: 'service', body: id + '的正文', files: [], readAt: 2, origin: { kind: 'headless', runId: id },
  })),
  sources: [], unreadCount: 0, hasMore: false,
})
createRoot(document.querySelector('main')).render(h(I18nProvider, { i18n }, h(PanelHostContext.Provider, { value: host }, h(InboxBody))))
`

let server: ViteDevServer
let browser: Browser

beforeAll(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-inbox-test',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'inbox-test',
        resolveId: (id) => (id === '/__inbox.js' ? '\0inbox.js' : undefined),
        load: (id) => (id === '\0inbox.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__inbox') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__inbox',
                '<main style="width:424px"></main><script type="module" src="/__inbox.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__inbox')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('窄栏先看列表，打开报告可导出、可返回，宽栏同时显示列表和正文', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${server.resolvedUrls!.local[0]}__inbox`)
    const item = page.getByRole('button', { name: /乙/ })
    const article = page.getByRole('article')
    await item.waitFor({ timeout: 60_000 })
    await expectPage(article).toBeHidden()
    await item.click()
    await expectPage(item).toBeHidden()
    await expectPage(article).toContainText('乙的正文')
    await page.getByRole('button', { name: '导出' }).click()
    const pending = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: '下载 .md', exact: true }).click()
    const download = await pending
    expectPage(download.suggestedFilename()).toBe('乙.md')
    expectPage(await readFile(await download.path(), 'utf8')).toBe('乙的正文')
    await page.getByRole('button', { name: '导出' }).click()
    const htmlPending = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: '下载 .html', exact: true }).click()
    const html = await htmlPending
    expectPage(html.suggestedFilename()).toMatch(/^乙-\d+\.html$/)
    expectPage(await readFile(await html.path(), 'utf8')).toContain('乙的正文')
    const back = page.getByRole('button', { name: '返回列表' })
    await back.click()
    await expectPage(item).toBeVisible()
    await expectPage(article).toBeHidden()
    await page.locator('main').evaluate((panel) => {
      panel.style.width = '900px'
    })
    await item.click()
    await expectPage(item).toBeVisible()
    await expectPage(article).toContainText('乙的正文')
    await expectPage(back).toBeHidden()
  } finally {
    await page.close()
  }
}, 120_000)
