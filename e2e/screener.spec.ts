// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { querySimDataset } from '../packages/market/src/sim/dataset'
import { openPanel, setTime } from './support'

// 筛选器（#705）：模拟行情的 crypto.tickers（四个模拟加密品种）。2026-10-08 08:00 UTC 这一刻有两个 24 小时涨幅超过 5%，
// 期望的个数从同一份模拟数据算，不写死。验收：加条件后行数对、导出的 CSV 行数相同、送进自选后自选里有这些品种、方案能存能选。

const AT = Date.UTC(2026, 9, 8, 8)
const lists = [{ id: 'w-main', name: '主力', items: [], sort: null }]

const rows = (page: Page) => page.locator('.kc-dt-rows [role="row"]')
const symbolsShown = (page: Page) => rows(page).locator('[role="gridcell"]:first-child').allTextContents()

async function expected(threshold: number) {
  const table = await querySimDataset({ now: () => AT }, 'crypto.tickers', {})
  return table.rows.filter((row) => (row.changePercent as number) > threshold).map((row) => String(row.symbol))
}

async function open(page: Page) {
  await openPanel(page, {
    kind: 'screener',
    symbol: null,
    time: AT,
    width: 900,
    height: 420,
    toolbar: true,
    watchlists: lists,
  })
  await expect(rows(page)).toHaveCount(4)
}

async function addCondition(page: Page) {
  await page.getByRole('button', { name: '条件', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '加筛选条件' })
  // 默认就是「24h 涨跌 > 5」。
  await dialog.getByRole('button', { name: '加', exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

test('screener-filter-export-send', async ({ page }) => {
  await open(page)
  const want = await expected(5)
  expect(want.length).toBeGreaterThan(0)
  expect(want.length).toBeLessThan(4)
  await addCondition(page)
  await expect(page.locator('.kc-scr-chip-text')).toHaveText('24h 涨跌 > 5%')
  await expect(rows(page)).toHaveCount(want.length)
  await expect(page.locator('.kc-scr-count')).toHaveText(`${want.length} / 4 个品种`)
  // 默认按 24h 涨跌从大到小。
  expect(new Set(await symbolsShown(page))).toEqual(new Set(want))

  // 导出：表头加同样多的行。
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 CSV' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('crypto-screener.csv')
  const lines = (await readFile((await file.path())!, 'utf8')).replace(/^﻿/, '').trimEnd().split(/\r?\n/)
  expect(lines).toHaveLength(want.length + 1)
  expect(lines[0]).toContain('24h 涨跌 (%)')
  expect(
    lines
      .slice(1)
      .map((line) => line.split(',')[0])
      .sort(),
  ).toEqual([...want].sort())
  // 表格自己的导出（快捷键）跟按钮是同一份：原始数值、带单位的表头。
  const fromTable = page.waitForEvent('download')
  await page.getByRole('grid', { name: '筛选结果' }).focus()
  await page.keyboard.press('Control+s')
  expect(await readFile((await (await fromTable).path())!, 'utf8')).toBe(await readFile((await file.path())!, 'utf8'))

  // 全部送进自选。
  await page.getByRole('button', { name: '把筛出来的结果全部送进自选' }).click()
  await page.getByRole('menuitem', { name: '主力' }).click()
  await expect(page.locator('.kc-scr-meta')).toContainText(`${want.length} 个品种送进了「主力」`)
  const items = await page.evaluate(() => window.panelHarness.watchlists().find((list) => list.id === 'w-main')!.items)
  expect(items.map((item) => (item.type === 'symbol' ? item.ref : '')).sort()).toEqual([...want].sort())

  // 重置：条件清空，四个都回来。
  await page.getByRole('button', { name: '重置' }).click()
  await expect(rows(page)).toHaveCount(4)
  await expect(page.locator('.kc-scr-chip')).toHaveCount(0)
})

test('screener-screens-columns', async ({ page }) => {
  await open(page)
  await addCondition(page)
  // 另存为：存进个人偏好，工具条上换成它的名字。
  await page.getByRole('button', { name: '筛选方案：未保存的方案' }).click()
  await page.getByRole('menuitem', { name: '另存为…' }).click()
  const dialog = page.getByRole('dialog', { name: '另存为筛选方案' })
  await dialog.getByRole('textbox', { name: '方案名字' }).fill('强势')
  await dialog.getByRole('button', { name: '存', exact: true }).click()
  await expect(page.getByRole('button', { name: '筛选方案：强势' })).toBeVisible()
  const saved = await page.evaluate(() => window.panelHarness.screens())
  expect(saved).toMatchObject([
    { name: '强势', conditions: [{ field: 'changePercent', op: 'gt', value: 5 }], sort: 'changePercent:desc' },
  ])

  // 复制、重命名。
  await page.getByRole('button', { name: '筛选方案：强势' }).click()
  await page.getByRole('menuitem', { name: '复制' }).click()
  await expect(page.getByRole('button', { name: '筛选方案：强势 副本' })).toBeVisible()
  await page.getByRole('button', { name: '筛选方案：强势 副本' }).click()
  await page.getByRole('menuitem', { name: '重命名…' }).click()
  const rename = page.getByRole('dialog', { name: '重命名筛选方案' })
  await rename.getByRole('textbox', { name: '方案名字' }).fill('强势 2')
  await rename.getByRole('button', { name: '存', exact: true }).click()
  expect((await page.evaluate(() => window.panelHarness.screens())).map((screen) => screen.name)).toEqual([
    '强势',
    '强势 2',
  ])

  // 重置后从菜单选回「强势」：条件回来。
  await page.getByRole('button', { name: '重置' }).click()
  await expect(rows(page)).toHaveCount(4)
  await page.getByRole('button', { name: '筛选方案：强势 2' }).click()
  await page.getByRole('menuitemcheckbox', { name: '强势', exact: true }).click()
  await expect(page.locator('.kc-scr-chip-text')).toHaveText('24h 涨跌 > 5%')

  // 列组合：「表现」有最高价、没有资金费率。
  const headers = page.locator('.kc-dt-head [role="columnheader"]')
  await expect(headers).toContainText(['资金费率'])
  await page.getByRole('button', { name: '列组合' }).click()
  await page.getByRole('menuitem', { name: '表现' }).click()
  await expect(headers).toContainText(['品种', '最新价', '24h 涨跌', '24h 最高', '24h 最低', '24h 成交额'])
  await expect(headers.filter({ hasText: '资金费率' })).toHaveCount(0)
})

test('screener-refresh', async ({ page }) => {
  await open(page)
  const meta = page.locator('.kc-scr-meta')
  await expect(meta).toContainText('08:00:00')
  await page.getByRole('button', { name: /^自动刷新/ }).click()
  await page.getByRole('menuitemcheckbox', { name: '10 秒' }).click()
  await setTime(page, AT + 30 * 60_000)
  // 十秒一次：下一轮取到的是新时刻的表。
  await expect(meta).toContainText('08:30:00', { timeout: 15_000 })
})

test('screener-empty', async ({ page }) => {
  await openPanel(page, { kind: 'screener', symbol: null, connect: false })
  await expect(page.getByRole('status')).toContainText('没有连接提供加密全市场行情')
  await expect(page.locator('.kc-dt')).toHaveCount(0)
})
