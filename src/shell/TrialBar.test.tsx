// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, it } from 'vite-plus/test'

// 点按钮要真的 DOM：跟 ToolCard.test.tsx 一样起一页内存里的夹具。试穿里画一条线再关掉唯一的图，这条线没处放。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { TrialBar } from '/src/shell/TrialBar.tsx'
import { createConsoleController } from '/src/workspace/store.ts'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '/src/workspace/model.ts'

const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
const controller = createConsoleController({
  getItem: key => data.get(key) ?? null,
  setItem: (key, value) => data.set(key, value),
})
const workspaceId = controller.store.get().workspace.activeWorkspaceId
const chart = controller.addWidget(workspaceId, 'p1', 'chart')
controller.panelAction(chart, { type: 'drawingSync', mode: 'global' })
controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId }, () => ({ ok: true }))
controller.panelAction(chart, {
  type: 'drawings',
  symbol: 'SIM1USDT-PERP.SIM',
  drawings: [{ id: 'z', style: { color: '#fff' }, kind: 'horizontal', points: [{ time: 1, price: 1 }] }],
})
const pane = controller.activeWorkspace().layout.panes[0]
controller.closeWidgetTab(workspaceId, pane.id, pane.widgets.findIndex(widget => widget.id === chart))
createRoot(document.getElementById('root')).render(h(I18nProvider, { i18n }, h(TrialBar, { controller })))
`

let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  server = await createServer({
    root,
    // 全套并跑时另有测试在同一个根上起开发服务器：共用预构建缓存会互相作废。
    cacheDir: fileURLToPath(new URL('../../node_modules/.vite-trial-bar-test', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'trial-bar-test-fixture',
        resolveId: (id) => (id === '/__trial_bar_test__.js' ? '\0trial-bar-test.js' : undefined),
        load: (id) => (id === '\0trial-bar-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__trial_bar_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__trial_bar_test__',
                '<div id="root"></div><script type="module" src="/__trial_bar_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]
  // Windows 上单独的 headless_shell 可能在创建进程时返回 EFTYPE。使用同版 Playwright 完整 Chromium 的无头模式。
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('接受不了时把原因显示出来，还原后提示条收起', async () => {
  const page = await browser.newPage()
  try {
    // 依赖预构建期间开发服务器可能让模块请求失败，页面停在空白：没画出来就重新打开。
    await expectPage(async () => {
      await page.goto(`${origin}__trial_bar_test__`)
      await page.getByRole('button', { name: '接受' }).waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    await expectPage(page.getByRole('alert')).toHaveCount(0)
    await page.getByRole('button', { name: '接受' }).click()
    await expectPage(page.getByRole('alert')).toHaveText('这个工作区没有图可以放新画的线，先加一张图再接受')
    await page.getByRole('button', { name: '还原' }).click()
    await expectPage(page.getByRole('region', { name: 'Agent 试穿' })).toHaveCount(0)
  } finally {
    await page.close()
  }
}, 120_000)
