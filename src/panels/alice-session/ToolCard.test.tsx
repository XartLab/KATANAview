// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// Node tests have no DOM renderer: serve an in-memory fixture to the installed browser instead of mocking React hooks.
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { ToolCard } from '/src/panels/alice-session/ToolCard.tsx'
import { PlaceToolContext } from '/src/panels/alice-session/place-tool.ts'
import { PanelHostContext } from '/src/panels/kit/host.ts'
import { nodeElement } from '/src/panels/kit/whiteboard-model.ts'
import { createConsoleController } from '/src/workspace/store.ts'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '/src/workspace/model.ts'

const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
const controller = createConsoleController({
  getItem: key => data.get(key) ?? null,
  setItem: (key, value) => data.set(key, value),
})
const workspaceId = controller.store.get().workspace.activeWorkspaceId
const boardId = controller.addWidget(workspaceId, 'p1', 'whiteboard')
let failNext = false
const target = {
  workspaceId,
  place: () => ({ ok: true }),
  pin: (definition, title) => {
    if (failNext) {
      failNext = false
      return { ok: false, message: 'Cannot save board' }
    }
    const element = nodeElement({ kind: 'card', definition, title }, crypto.randomUUID(), { x: 0, y: 0 })
    return controller.panelAction(boardId, { type: 'whiteboard', op: 'append', elements: [element] })
  },
}
const definition = { title: 'Pin regression', components: [{ id: 'root', component: 'Text', text: 'Analysis' }] }
window.toolCardTest = {
  remove: () => controller.panelAction(boardId, { type: 'whiteboard', op: 'set', elements: [] }),
  failNext: () => { failNext = true },
  savedElements: () => JSON.parse(data.get(WORKSPACE_STORAGE_KEY)).workspaces
    .flatMap(workspace => workspace.layout.panes).flatMap(pane => pane.widgets)
    .find(widget => widget.id === boardId)?.board?.elements ?? [],
}
createRoot(document.getElementById('root')).render(
  h(I18nProvider, { i18n },
    h(PanelHostContext.Provider, { value: controller },
      h(PlaceToolContext.Provider, { value: target },
        h(ToolCard, { source: JSON.stringify(definition), check: { ok: true, definition } })))),
)
`

let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'tool-card-test-fixture',
        resolveId: (id) => (id === '/__tool_card_test__.js' ? '\0tool-card-test.js' : undefined),
        load: (id) => (id === '\0tool-card-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__tool_card_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__tool_card_test__',
                '<div id="root"></div><script type="module" src="/__tool_card_test__.js"></script>',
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
  await warmUp(browser, server, '/__tool_card_test__')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('re-enables the same mounted card after deleting its persisted board node and pins again', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__tool_card_test__`)
    const pin = page.getByRole('button', { name: /放到白板/ })
    const pinned = page.getByRole('button', { name: '已放到白板', exact: true })
    await expectPage(pin).toBeVisible()
    await expectPage(pin).toBeEnabled()
    await pin.click()
    await expectPage(pinned).toBeDisabled()
    expect(await page.evaluate('toolCardTest.savedElements()')).toHaveLength(1)

    expect(await page.evaluate('toolCardTest.remove()')).toEqual({ ok: true })
    expect(await page.evaluate('toolCardTest.savedElements()')).toEqual([])
    await expectPage(pin).toBeVisible()
    await expectPage(pin).toBeEnabled()
    await pin.click()
    await expectPage(pinned).toBeDisabled()
    expect(await page.evaluate('toolCardTest.savedElements()')).toHaveLength(1)
  } finally {
    await page.close()
  }
}, 120_000)

it('clears pin failure feedback after a successful retry', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__tool_card_test__`)
    const pin = page.getByRole('button', { name: '放到白板', exact: true })
    await expectPage(pin).toBeVisible()
    await page.evaluate('toolCardTest.failNext()')
    await pin.click()
    await expectPage(page.getByRole('alert')).toHaveText('Cannot save board')
    await expectPage(pin).toBeEnabled()
    expect(await page.evaluate('toolCardTest.savedElements()')).toEqual([])

    await pin.click()
    await expectPage(page.getByRole('button', { name: '已放到白板', exact: true })).toBeDisabled()
    await expectPage(page.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate('toolCardTest.savedElements()')).toHaveLength(1)
  } finally {
    await page.close()
  }
}, 120_000)
