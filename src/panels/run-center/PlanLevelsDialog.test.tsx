// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 和 TrialBar 一样，在真实输入框上操作。由测试决定引擎何时回执。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { PlanLevelsDialog } from '/src/panels/run-center/PlanLevelsDialog.tsx'

const opened = { id: 'btc', stop: location.hash === '#no-stop' ? null : '68000', takeProfit: '75000' }
const snapshot = { instances: [], positions: [], orders: [], strategies: [{ strategyId: opened.id, planLevels: opened }] }
const root = createRoot(document.getElementById('root'))
const store = { setPlanLevels: (id, input) => {
  const { promise, resolve } = Promise.withResolvers()
  window.reply = resolve
  window.sent = input
  return promise
} }
root.render(h(I18nProvider, { i18n }, h(PlanLevelsDialog, {
  opened, snapshot, store, current: true, live: false, locked: false,
  onClose: () => root.render(null), onDone: notice => root.render(h('output', null, notice)),
})))
`

let server: ViteDevServer
let browser: Browser
beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('../../../', import.meta.url)),
    cacheDir: 'node_modules/.vite-plan-levels-test',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'plan-levels-test',
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__levels__') return next()
            res.setHeader('Content-Type', 'text/html')
            const html = `<div id="root"></div><script type="module">${fixture}</script>`
            res.end(await vite.transformIndexHtml('/__levels__', html))
          })
        },
      },
    ],
  })
  await server.listen()
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__levels__')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('计划持仓没有止损时，补止损被拒不能让人误以为仍有保护', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${server.resolvedUrls!.local[0]}__levels__#no-stop`)
    await expectPage(page.getByText(/现在的计划价：止损 无/)).toBeVisible()
    await page.getByLabel('止损价', { exact: true }).fill('69000')
    await page.getByRole('button', { name: '改价', exact: true }).click()
    await page.evaluate('window.reply({ ok: false, outcome: "refused", message: "场上没有本计划的止损单" })')
    const alert = page.getByRole('alert')
    await expectPage(alert).toContainText('场上没有本计划的止损单')
    await expectPage(alert).not.toContainText('原单还在')
  } finally {
    await page.close()
  }
}, 120_000)

it.each(['loosens', 'partial', 'unsaved'])(
  '改价等待回执及收到 %s 后的编辑权限',
  async (outcome) => {
    const page = await browser.newPage()
    try {
      await page.goto(`${server.resolvedUrls!.local[0]}__levels__`)
      const stop = page.getByLabel('止损价', { exact: true })
      const profit = page.getByLabel('止盈价', { exact: true })
      const send = page.getByRole('button', { name: '改价', exact: true })
      await stop.fill('67000')
      await send.click()
      if (outcome === 'loosens') {
        await expectPage(stop).toBeDisabled()
        await expectPage(profit).toBeDisabled()
        await page.evaluate('window.reply({ ok: false, message: "请核对", loosens: ["stop", "other"] })')
        await expectPage(page.getByRole('alert')).toContainText('other')
        await expectPage(page.getByRole('button', { name: '确认放宽' })).toBeVisible()
        await stop.fill('66000')
        await send.click()
        expect(await page.evaluate('window.sent')).toEqual({ stop: '66000', confirmed: false })
      } else {
        await page.evaluate(`window.reply({ ok: false, message: "请核对", outcome: "${outcome}" })`)
        const acknowledge = page.getByRole('button', { name: '知道了' })
        await expectPage(acknowledge).toBeVisible()
        await expectPage(stop).toBeDisabled()
        await expectPage(profit).toBeDisabled()
        await page.keyboard.press('Escape')
        await acknowledge.click()
        await expectPage(page.locator('output')).toContainText('请核对')
      }
    } finally {
      await page.close()
    }
  },
  120_000,
)
