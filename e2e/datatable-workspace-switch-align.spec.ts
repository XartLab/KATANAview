// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { closeConnections, openConnections, openCryptoPaper } from './journeys/agent-kit'
import { chart, chartBar } from './journeys/app'
import { connectSim, expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'

// 切走工作区再切回、切标签、改窗口大小后，交易日志和全部委托的表头与首行格子左右边界对齐（#3880）。
// 回归场景：开模拟户平掉一笔 → 切到会按需加载 day-tape.css 的「A 股复盘」工作区 → 切回原工作区，
// 量每一列的 [role="columnheader"] 与首行对应 [role="gridcell"] 的 left / right，差超过 1 像素即失败。

type ColumnDelta = {
  col: string
  headLeft: number
  cellLeft: number
  headRight: number
  cellRight: number
  deltaLeft: number
  deltaRight: number
}

/** 量表头和第一条数据行每一列的左右边界，返回偏差超过 1px 的列及表头/滚动容器计算样式。 */
const measureAlignment = (grid: Locator) =>
  grid.evaluate((root) => {
    const head = root.querySelector<HTMLElement>('.kc-dt-head')
    const scroller = root.querySelector<HTMLElement>('.kc-dt-scroll')
    const headers = [...root.querySelectorAll<HTMLElement>('[role="columnheader"][data-col]')].filter(
      (node) => node.getClientRects().length > 0,
    )
    const firstRow = [...root.querySelectorAll<HTMLElement>('.kc-dt-row')].find(
      (row) => row.querySelectorAll('[role="gridcell"]').length > 0,
    )
    if (!head || !scroller || headers.length === 0 || !firstRow) {
      return {
        ready: false,
        headDisplay: head ? getComputedStyle(head).display : '',
        scrollOverflowX: scroller ? getComputedStyle(scroller).overflowX : '',
        checked: 0,
        mismatches: [] as ColumnDelta[],
      }
    }
    const cells = [...firstRow.querySelectorAll<HTMLElement>('[role="gridcell"]')]
    const mismatches: ColumnDelta[] = []
    let checked = 0
    for (let index = 0; index < headers.length; index++) {
      const col = headers[index].dataset.col ?? String(index)
      const cell =
        firstRow.querySelector<HTMLElement>(`[role="gridcell"][data-col="${CSS.escape(col)}"]`) ?? cells[index]
      if (!cell || cell.getClientRects().length === 0) continue
      const hb = headers[index].getBoundingClientRect()
      const cb = cell.getBoundingClientRect()
      const deltaLeft = Math.abs(hb.left - cb.left)
      const deltaRight = Math.abs(hb.right - cb.right)
      checked += 1
      if (deltaLeft > 1 || deltaRight > 1) {
        mismatches.push({
          col,
          headLeft: Math.round(hb.left * 10) / 10,
          cellLeft: Math.round(cb.left * 10) / 10,
          headRight: Math.round(hb.right * 10) / 10,
          cellRight: Math.round(cb.right * 10) / 10,
          deltaLeft: Math.round(deltaLeft * 10) / 10,
          deltaRight: Math.round(deltaRight * 10) / 10,
        })
      }
    }
    return {
      ready: checked > 0,
      headDisplay: getComputedStyle(head).display,
      scrollOverflowX: getComputedStyle(scroller).overflowX,
      checked,
      mismatches,
    }
  })

async function expectAligned(grid: Locator, label: string) {
  await expect
    .poll(async () => (await measureAlignment(grid)).ready, {
      message: `${label}：等待表头和首行渲染`,
      timeout: 20_000,
    })
    .toBe(true)
  const report = await measureAlignment(grid)
  expect(report.headDisplay, `${label}：表头应保持 grid 布局`).toBe('grid')
  expect(report.scrollOverflowX, `${label}：表格滚动区应保留横向滚动`).toBe('auto')
  expect(report.checked, `${label}：应量到至少 3 列`).toBeGreaterThanOrEqual(3)
  expect(report.mismatches, `${label}：表头与首行格子 x 边界偏差不应超过 1px`).toEqual([])
}

async function openAccountTab(page: Page, account: Locator, name: string) {
  const tab = account.getByRole('tab', { name })
  if (await tab.isVisible()) {
    await tab.click()
    return
  }
  await account.getByRole('button', { name: '更多' }).click()
  await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click()
}

async function setupPaperDesk(page: Page) {
  await openApp(page, '/', { firstScreen: true })
  await connectSim(page)
  const connections = await openConnections(page, '连接')
  await openCryptoPaper(connections)
  await closeConnections(page)
  await chartBar(page)
    .getByRole('button', { name: /^品种：|^选择品种$/ })
    .first()
    .click()
  await expect(page.getByRole('textbox', { name: '搜索品种' })).toBeFocused()
  await page.keyboard.type('SIM1USDT')
  await page
    .getByRole('dialog', { name: '品种搜索' })
    .getByRole('button', { name: /^SIM1USDT\.P/ })
    .first()
    .click()
  await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toBeVisible()

  const ticket = page.locator('.kc-paper-ticket')
  const account = page.getByRole('region', { name: /^账户（窗格/ })
  const positionRow = account.locator('[role="row"]').filter({ hasText: 'SIM1USDT' })
  await ticket.getByRole('tab', { name: '市价', exact: true }).click()
  await ticket.getByRole('textbox', { name: '按数量', exact: true }).fill('0.01')
  await ticket.getByRole('button', { name: '开多', exact: true }).click()
  await expect(positionRow).toBeVisible({ timeout: 30_000 })
  await positionRow.getByRole('button', { name: /^平仓/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: '平仓', exact: true }).click()
  await expect(positionRow).toHaveCount(0, { timeout: 30_000 })
  return account
}

test('切走工作区再切回、切标签、改窗口大小后，交易日志和全部委托表头与数据列对齐', async ({ page, rig: _rig }) => {
  test.setTimeout(180_000)
  const account = await setupPaperDesk(page)
  const tripsGrid = account.getByRole('treegrid', { name: /^交易表/ })
  const ordersGrid = account.getByRole('grid', { name: /^订单表/ })

  await test.step('1. 切走工作区前，交易日志 › 交易与全部委托表头对齐', async () => {
    await openAccountTab(page, account, '交易日志')
    await expectAligned(tripsGrid, '切换前 · 交易日志 › 交易')
    await openAccountTab(page, account, '全部委托')
    await expectAligned(ordersGrid, '切换前 · 全部委托')
    await openAccountTab(page, account, '交易日志')
  })

  await test.step('2. 切到「A 股复盘」工作区再切回原工作区，表头与数字边界偏差 <= 1px', async () => {
    await newFromTemplate(page, 'A 股复盘')
    await expect(page.locator('.kc-board-tile').first()).toBeVisible({ timeout: 30_000 })
    const workspaceTabs = page.getByRole('navigation', { name: '工作区' })
    await workspaceTabs.getByRole('tab').first().click()
    await expect(account).toBeVisible({ timeout: 20_000 })
    await expectAligned(tripsGrid, '切回后 · 交易日志 › 交易')
  })

  await test.step('3. 切回后切换标签和改窗口大小，表头与首行格子仍保持对齐', async () => {
    await openAccountTab(page, account, '全部委托')
    await expectAligned(ordersGrid, '切回后 · 全部委托')
    await openAccountTab(page, account, '交易日志')
    await expectAligned(tripsGrid, '再次切标签 · 交易日志 › 交易')

    await page.setViewportSize({ width: 1920, height: 1080 })
    await expectAligned(tripsGrid, '1920×1080 · 交易日志 › 交易')
    await openAccountTab(page, account, '全部委托')
    await expectAligned(ordersGrid, '1920×1080 · 全部委托')

    await page.setViewportSize({ width: 1280, height: 800 })
    await expectAligned(ordersGrid, '1280×800 · 全部委托')
    await openAccountTab(page, account, '交易日志')
    await expectAligned(tripsGrid, '1280×800 · 交易日志 › 交易')
  })
})
