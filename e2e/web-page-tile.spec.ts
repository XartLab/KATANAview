// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 看板的「网页」格（#2746，TSP D13）：在看板里加「网页」格、填网址、看到页面载入、换联动品种网址跟着换。
// 嵌的是预览服务器自己的一页（应用的 public/llms.txt），用 localhost 这个主机名：测试台在 127.0.0.1，主机名不同就不同源
// （同源的网址网页格会拒），也不连外网。开发构建（测试的打包产物把 DEV 写成开发值）才收本机的 http。
// 断言的是用户看得见的：拒绝的原因、没选品种的说明、iframe 载入后的页面字、地址条的域名、换品种后 iframe 指向新网址。

const PORT = Number(process.env.E2E_PORT ?? 5330)
const PAGE = `http://localhost:${PORT}/llms.txt`

/** 只有一格（仓位计算器，不取数）的看板，网页格由用户从组件库加。 */
const BOARD = JSON.stringify({
  tiles: [{ id: 'calc', x: 0, y: 0, w: 20, h: 12, tools: ['position-calculator'], active: 0 }],
})

const setSymbol = (page: Page, symbol: string) => page.evaluate((ref) => window.panelHarness.panelSymbol(ref), symbol)

test('网页格：加格、拒非法网址、没选品种给说明、载入页面、换联动品种网址跟着换', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 1200,
    height: 760,
    toolbar: true,
    settings: { board: BOARD },
  })

  await page.getByRole('button', { name: '添加组件' }).click()
  await page.getByRole('textbox', { name: '搜索组件' }).fill('网页')
  await page
    .getByRole('complementary', { name: '组件库' })
    .getByRole('button', { name: /^网页/ })
    .click()
  const tile = page.locator('.kc-board-tile[aria-label="网页"]')
  await expect(tile.getByRole('form', { name: '网页格的网址' })).toBeVisible()

  // 非 https：拒，写出原因，不存。
  const url = tile.getByRole('textbox', { name: '网址' })
  await url.fill('javascript:alert(1)')
  await tile.getByRole('button', { name: '打开' }).click()
  await expect(tile.getByRole('alert')).toHaveText('只收 https 网址，不收 javascript: 开头的')
  await expect(tile.locator('iframe')).toHaveCount(0)

  // 带占位、联动组还没选品种：存下，格子写「还没选品种」，地址条照样写域名。
  await url.fill(`${PAGE}?code={code}&ex={exchange}`)
  await tile.getByRole('button', { name: '打开' }).click()
  await expect(tile.getByText('还没选品种')).toBeVisible()
  await expect(tile.locator('.kc-web-host')).toHaveText(`localhost:${PORT}`)
  await expect(tile.locator('iframe')).toHaveCount(0)

  // 选了沪市的票：占位换成 600519 与 sh，iframe 载入那一页（读得到页面里的字），sandbox 不给顶层跳转与弹框。
  await setSymbol(page, '600519.XSHG')
  const frame = tile.locator('iframe')
  await expect(frame).toHaveAttribute('src', `${PAGE}?code=600519&ex=sh`)
  await expect(tile.locator('.kc-web-stage')).toHaveAttribute('data-state', 'loaded')
  await expect(tile.frameLocator('iframe').locator('body')).toContainText('KATANA')
  const sandbox = (await frame.getAttribute('sandbox')) ?? ''
  expect(sandbox).not.toMatch(/allow-top-navigation|allow-modals/)
  await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
  await expect(tile.getByRole('link', { name: '在浏览器打开' })).toHaveAttribute('href', `${PAGE}?code=600519&ex=sh`)

  // 换成深市的票：网址跟着换，重新载入。
  await setSymbol(page, '000001.XSHE')
  await expect(frame).toHaveAttribute('src', `${PAGE}?code=000001&ex=sz`)
  await expect(tile.locator('.kc-web-stage')).toHaveAttribute('data-state', 'loaded')
  await expect(tile.getByRole('link', { name: '在浏览器打开' })).toHaveAttribute('href', `${PAGE}?code=000001&ex=sz`)
})
