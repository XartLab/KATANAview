// SPDX-License-Identifier: AGPL-3.0-only
import { writeFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { openApp, runCommand } from './enter-app.ts'
import { addSimFeed, connectionDialog, openPaperForm } from './paper-setup.ts'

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
  await openApp(page, '/', { firstScreen: symbol !== 'TALOS' })
  if (symbol === 'TALOS') {
    await runCommand(page, '运行中心')
    const center = page.getByRole('region', { name: /^运行中心/ })
    await center.locator('[data-instance="cn-core"]').click()
    await center.getByRole('button', { name: '执行分析', exact: true }).click()
    await expect(center.locator('.kc-analytics')).toContainText('25/25', { timeout: 30_000 })
  } else {
    await page.getByRole('button', { name: /个连接/ }).click()
    await page.getByRole('button', { name: '管理连接…' }).click()
    const dialog = connectionDialog(page)
    // 新数据目录自带几条行情。先逐条断开（行尾菜单里），再只开模拟行情。
    const rows = dialog.getByRole('region', { name: '行情数据' }).getByRole('listitem')
    await expect(dialog.getByRole('region', { name: '行情数据' })).toBeVisible()
    for (const row of await rows.all()) {
      await row.getByRole('button', { name: /的更多操作$/ }).click()
      await page.getByRole('menuitem', { name: '断开', exact: true }).click()
      await expect(row).toContainText('已断开')
    }
    await addSimFeed(dialog)
    const paper = await openPaperForm(dialog)
    await paper.getByRole('textbox', { name: '模拟账户名' }).fill('练习')
    if (symbol.startsWith('SIM')) await paper.getByRole('button', { name: '加密', exact: true }).click()
    await paper.getByRole('button', { name: '开户', exact: true }).click()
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
    if (symbol === 'SIM3') {
      await page.getByRole('button', { name: '模拟智能路由' }).click()
      const route = page.getByRole('region', { name: '模拟智能路由' })
      await route.getByRole('button', { name: '开通隔离模拟场所' }).click()
      await expect(route.getByRole('checkbox')).toHaveCount(3)
      await route.getByRole('button', { name: '获取可执行报价' }).click()
      await expect(
        route.getByRole('table', { name: '模拟场所报价' }).getByRole('row').filter({ hasText: 'SOR · ' }),
      ).toHaveCount(3)
    }
  }
  // Bombadil 自己创建浏览器。只带入本轮刚在界面生成的工作区，交易库留在本轮服务里。
  const state = await page.evaluate(() => JSON.stringify(localStorage))
  await writeFile(
    output,
    `<meta charset="utf-8"><script>Object.assign(localStorage,${state.replaceAll('<', '\\u003c')});location.replace('/?explore=${encodeURIComponent(symbol)}')</script>`,
  )
} finally {
  await browser.close()
}
