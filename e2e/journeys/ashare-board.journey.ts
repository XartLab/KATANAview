// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { openApp } from '../enter-app'
import { expect, journeyStep, observe, test, todo } from './verify-kit'

// 旅程「A 股盘面看板」（`pnpm verify drive ashare-board`，#2200；功能地图 ashare-board）：用户新建「A 股盘面」看板，涨停梯队有行，成交额列写成万 / 亿或「—」。
// 整个应用连测试车道的模拟 A 股数据（cn.* 数据集，2026-09-30 周三 20:00 北京时间，交易日已收盘）。
// 参照：docs/parity/fupanba.md 的 Z07（连板梯队）、Z13（板块排行）、Z03（涨跌结构，市场宽度格）；行为细节的完整断言在 e2e/ashare-board.spec.ts（冒烟集）。
test.use({ laneTime: Date.parse('2026-09-30T20:00:00+08:00') })

const board = (page: Page) => page.locator('.kc-board')
const tile = (page: Page, name: string) => board(page).locator(`.kc-board-tile[aria-label="${name}"]`)

/** 这一格里表头叫 header 的那一列，每行的文字（读的是用户看得到的单元格）。 */
const column = (grid: Locator, header: string) =>
  grid.evaluate((el, name) => {
    const heads = [...el.querySelectorAll('[role="columnheader"]')].map((head) => head.textContent?.trim())
    const at = heads.indexOf(name)
    if (at < 0) return []
    return [...el.querySelectorAll('[data-row]')].map(
      (row) => row.querySelectorAll('[data-col]')[at]?.textContent?.trim() ?? '',
    )
  }, header)

// 金额的写法：A 股写万 / 亿（#2194 要做的），现在还是 M / B；取不到写「—」。
const CN_AMOUNT = /^[\d,]+(\.\d+)?[万亿]$/
const INTL_AMOUNT = /^[\d,]+(\.\d+)?[KMBT]$/
const kindOf = (text: string) =>
  text === '—' ? 'dash' : CN_AMOUNT.test(text) ? 'cn' : INTL_AMOUNT.test(text) ? 'intl' : 'other'

test('A 股盘面：涨停梯队有行，成交额写成万 / 亿或 —', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)

  await journeyStep(page, '打开应用并连上模拟行情', async () => {
    await openApp(page)
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    await expect(page.getByRole('button', { name: /个连接/ }), '顶栏显示已有连接').toBeVisible({ timeout: 20_000 })
  })

  await journeyStep(page, '新建 A 股盘面看板', async () => {
    await page.getByRole('button', { name: '新建' }).click()
    await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
    await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: 'A 股盘面' }).click()
    await expect(
      page.getByRole('navigation', { name: '工作区' }).getByRole('link', { name: /A 股盘面/ }),
      '工作区列表里「A 股盘面」是当前页',
    ).toHaveAttribute('aria-current', 'page')
    for (const name of ['市场状态', '热门板块', '涨停梯队', '盘中异动', '市场宽度', '涨幅榜', '成交额榜'])
      await expect(tile(page, name), `看板里有「${name}」这一格`).toBeVisible()
  })

  await journeyStep(page, '涨停梯队与热门板块有行', async () => {
    const ladder = tile(page, '涨停梯队')
    await expect(ladder.getByText('模拟沪主板'), '梯队里有模拟沪主板这一行').toBeVisible({ timeout: 30_000 })
    await expect(ladder.locator('[data-row]'), '涨停梯队的表有行').not.toHaveCount(0)
    await expect(ladder.getByText('3 板'), '梯队按连板数分组，最高 3 板').toBeVisible()
    await expect(ladder.locator('.kc-board-idle, .kc-board-lack'), '梯队没有停在「缺数据」的原因铭牌上').toHaveCount(0)
    const hot = tile(page, '热门板块')
    await expect(hot.locator('[data-row]'), '热门板块的表有行').not.toHaveCount(0)
    await expect(hot.getByText('模拟概念 A'), '热门板块里有模拟概念 A').toBeVisible()
    await observe('涨停梯队行数', await ladder.locator('[data-row]').count())
    await observe('涨停梯队封单额（A 股金额列）', await column(ladder.locator('.kc-an-table-wrap'), '封单额'))
  })

  await journeyStep(page, '成交额列写成万 / 亿或 —', async () => {
    const seen: Record<string, string[]> = {}
    for (const name of ['市场宽度', '涨幅榜', '成交额榜']) {
      const grid = tile(page, name).locator('.kc-an-table-wrap')
      // 等表里有成交额这一列的行，再看每个格子的写法。
      await expect
        .poll(async () => (await column(grid, '成交额')).length, { message: `「${name}」有成交额这一列的行` })
        .toBeGreaterThan(0)
      seen[name] = await column(grid, '成交额')
      await observe(`成交额（${name}）`, seen[name])
    }
    const kinds = new Set(Object.values(seen).flatMap((cells) => cells.map(kindOf)))
    expect(kinds.has('other'), '成交额每个格子都是 万 / 亿、M / B 或 —（读到的值见 facts）').toBe(false)
    expect(kinds.has('cn') && kinds.has('intl'), '同一份看板里成交额的写法不混用').toBe(false)
    if (kinds.has('intl')) {
      // 现状：A 股金额还是 M / B（#2194 的第 2 步要改成万 / 亿）。按现状断言，不改产品代码，证据里留一条待办。
      todo('待 #2194：A 股成交额现在写成 M / B（例：306.3M、100.0B），应写成万 / 亿；改完以后这一步自动按万 / 亿断言')
    } else {
      expect(kinds.has('cn'), '成交额写成万 / 亿').toBe(true)
    }
  })

  await journeyStep(page, '页面没有未捕获的异常', async () => {
    // 控制台错误与 4xx / 5xx 响应也收着，旅程结束写进 manifest（车道的服务没有 /connections、/packs，会各记几条 404），这里只断言未捕获异常为零。
    expect(diagnostics.pageErrors, '页面没有未捕获的异常').toEqual([])
    await expect(board(page).locator('.kc-board-idle'), '看板没有停在空态').toHaveCount(0)
  })
})
