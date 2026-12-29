// SPDX-License-Identifier: AGPL-3.0-only
import { writeFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { openApp } from './enter-app.ts'

// 与 e2e/paper-auction-orders.spec.ts、J06 一样，经工作台开户和选品种。
const [symbol, output] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const page = await browser.newPage({
    locale: 'zh-CN',
    baseURL: 'http://127.0.0.1:5341',
    viewport: { width: 1600, height: 900 },
  })
  page.on('pageerror', (error) => console.error(error.message))
  await openApp(page, '/', { firstScreen: true })
  await page.getByRole('button', { name: /个连接/ }).click()
  await page.getByRole('button', { name: '管理连接…' }).click()
  const dialog = page.getByRole('dialog', { name: '连接管理' })
  await dialog.getByRole('navigation', { name: '连接分类' }).getByRole('button', { name: '连接' }).click()
  // 新数据目录也会预置公开行情连接。先从连接管理断开，再只开模拟行情。
  const disconnect = dialog.getByRole('listitem').getByRole('button', { name: /^断开 / })
  for (let remaining = await disconnect.count(); remaining > 0; remaining--) {
    await disconnect.first().click()
    await expect(disconnect).toHaveCount(remaining - 1)
  }
  await dialog.getByRole('button', { name: '添加连接', exact: true }).click()
  await dialog.getByRole('button', { name: '模拟行情', exact: true }).click()
  await expect(dialog.getByRole('listitem', { name: '模拟行情', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '添加连接', exact: true }).click()
  await dialog.getByRole('button', { name: '模拟盘账户', exact: true }).click()
  const paper = dialog.getByRole('region', { name: '模拟盘' })
  await paper.getByRole('textbox', { name: '模拟盘账户名' }).fill('练习')
  if (symbol.startsWith('SIM')) await paper.getByRole('button', { name: '加密', exact: true }).click()
  await paper.getByRole('button', { name: '开模拟盘账户' }).click()
  await expect(dialog.getByRole('listitem', { name: '练习', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page
    .getByRole('button', { name: /^品种：|^选择品种$/ })
    .first()
    .click()
  await expect(page.getByRole('textbox', { name: '搜索品种' })).toBeFocused()
  await page.keyboard.type(symbol)
  await page
    .getByRole('dialog', { name: '品种搜索' })
    .getByRole('button', { name: new RegExp(`^${symbol}`) })
    .first()
    .click()
  await page.keyboard.press('Escape')
  const ticket = page.getByRole('region', { name: /^下单(?:面板|（窗格)/ })
  await expect(ticket).toContainText('练习')
  await expect(page.getByRole('button', { name: new RegExp(`^品种：.*${symbol}`) }).first()).toBeVisible()
  await page.reload()
  await expect(ticket).toContainText('练习', { timeout: 30000 })
  await expect(page.getByRole('button', { name: new RegExp(`^品种：.*${symbol}`) }).first()).toBeVisible()
  console.log(await ticket.innerText())
  // Bombadil 自己创建浏览器。只带入本轮刚在界面生成的工作区，交易库留在本轮服务里。
  const state = await page.evaluate(() => JSON.stringify(localStorage))
  await writeFile(
    output,
    `<script>Object.assign(localStorage,${state.replaceAll('<', '\\u003c')});location.replace('/')</script>`,
  )
} finally {
  await browser.close()
}
