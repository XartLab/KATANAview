// SPDX-License-Identifier: AGPL-3.0-only
// 复盘吧对照表（docs/parity/fupanba.md）的验证旅程共用的小件（#2200、#2164）：新建 A 股看板模板、按格子找、读表、没有数据的格子照实记。
// 车道的模拟 A 股数据（cn.* 数据集）固定在 2026-09-30（周三）20:00 北京时间，交易日已收盘；旅程用 test.use({ laneTime: A_SHARE_EVENING })。
// 只有 *.journey.ts 引用它，不进 CI 的冒烟集。
import type { Locator, Page } from '@playwright/test'
import { openApp } from '../enter-app'
import { expect, journeyStep, observe, todo } from './verify-kit'

export const A_SHARE_EVENING = Date.parse('2026-09-30T20:00:00+08:00')

export const board = (page: Page) => page.locator('.kc-board')

/**
 * 看板里的一格，按格号（data-tile）找：格头显示的名字跟着页签走（一格里切页签，名字就变），同名的两格（综合看盘里有两个「涨停池」）也分得开。
 * 看的、断言的都是格里用户看得到的东西，格号只是用来定位。
 */
export const tile = (page: Page, id: string) => board(page).locator(`.kc-board-tile[data-tile="${id}"]`)

/** 这一格的页签名字（没有页签的格是空）。 */
export const tabNames = (cell: Locator) => cell.getByRole('tab').allTextContents()

/** 切到这一格的某个页签，等它成为当前页签。 */
export async function openTab(cell: Locator, name: string) {
  const tab = cell.getByRole('tab', { name, exact: true })
  await tab.click()
  await expect(tab, `「${name}」页签成了当前页签`).toHaveAttribute('aria-selected', 'true')
}

/** 表里表头叫 header 的那一列，每行的文字（读的是用户看得到的单元格）。 */
export const column = (cell: Locator, header: string) =>
  cell.evaluate((el, name) => {
    const heads = [...el.querySelectorAll('[role="columnheader"]')].map((head) => head.textContent?.trim())
    const at = heads.indexOf(name)
    if (at < 0) return [] as string[]
    return [...el.querySelectorAll('[data-row]')].map(
      (row) => row.querySelectorAll('[data-col]')[at]?.textContent?.trim() ?? '',
    )
  }, header)

/** 表里每一行的第一格（名称列）。 */
export const firstColumn = (cell: Locator) =>
  cell.evaluate((el) =>
    [...el.querySelectorAll('[data-row]')].map((row) => row.querySelector('[data-col]')?.textContent?.trim() ?? ''),
  )

/** 打开应用，连上模拟行情（顶栏出现「N 个连接」）。 */
export async function connectSim(page: Page) {
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(page.getByRole('button', { name: /个连接/ }), '顶栏显示已有连接').toBeVisible({ timeout: 20_000 })
}

/** 顶栏「新建」→「从模板新建」→ 模板名，等工作区列表里它成了当前页。 */
export async function newFromTemplate(page: Page, name: string) {
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name, exact: true }).click()
  await expect(
    page.getByRole('navigation', { name: '工作区' }).getByRole('link', { name: new RegExp(`^${name}`) }),
    `工作区列表里「${name}」是当前页`,
  ).toHaveAttribute('aria-current', 'page')
}

/** 旅程的头两步：打开并连上模拟行情，从模板新建这张看板。 */
export async function openTemplate(page: Page, name: string) {
  await journeyStep(page, '打开应用并连上模拟行情', () => connectSim(page))
  await journeyStep(page, `从模板新建「${name}」`, () => newFromTemplate(page, name))
}

/** 旅程的最后一步：页面没有未捕获的异常，看板没有停在空态。 */
export async function expectClean(page: Page, pageErrors: string[]) {
  await journeyStep(page, '页面没有未捕获的异常', async () => {
    expect(pageErrors, '页面没有未捕获的异常').toEqual([])
    await expect(board(page).locator('.kc-board-idle'), '看板没有停在「未接到数据」的空态').toHaveCount(0)
  })
}

/**
 * 这一格（当前页签）车道有没有给数：有就返回 true，让旅程接着断言数；没有（原因铭牌写「没有数据源提供」）就照实记成「车道缺数据」，返回 false。
 * 车道的模拟行情没有资金流向、人气榜、财经快讯、分时这几个数据集（packages/market/src/sim）：这种格子的「有」证明不了，对照表的行不挂。
 */
export async function hasLaneData(cell: Locator, what: string): Promise<boolean> {
  const lack = cell.locator('.kc-board-lack')
  await expect
    .poll(
      async () => (await lack.count()) + (await cell.locator('[data-row], .kc-an-feed li, .kc-an-readout').count()),
      {
        message: `「${what}」这一格有数或写了原因`,
      },
    )
    .toBeGreaterThan(0)
  if ((await lack.count()) === 0) return true
  const reason = (await lack.locator('.kc-board-lack-text').first().textContent())?.trim() ?? ''
  expect(reason, `「${what}」没数时写的是没有数据源提供，不是别的错`).toContain('没有数据源提供')
  await observe(`车道缺数据：${what}`, reason)
  todo(`车道缺数据：${what}（${reason}）；模拟行情没有这个数据集，这一格的「有」在车道里证明不了，对照表的行没挂`)
  return false
}
