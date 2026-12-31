// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './support'

// 情绪周期、市场主线、日线梯队、板块涨幅轮动、题材成分、异动边缘（#2969）：真实数据源登记以后，六个工具都不再写「只有模拟行情」，换下拉、点一行都跟着变。
// 数取测试车道里的模拟 A 股，2026-09-30（周三，交易日）北京时间 20:00。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const rows = (scope: Page | Locator) => scope.locator('.kc-an-grid [data-row]')

async function open(page: Page, tool: string, extra: Partial<Parameters<typeof openPanel>[1]> = {}) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 760,
    height: 900,
    time: EVENING,
    settings: { tool },
    ...extra,
  })
  // 模拟市场头一次要从起点跑一遍，慢机器上超过默认的 5 秒。
  await expect(rows(page).first()).toBeVisible({ timeout: 20_000 })
}
async function choose(page: Page, select: string, option: string) {
  await page.getByRole('combobox', { name: select }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}
/** 某一列（按表头的字找）前几行的字。 */
async function cells(table: Locator, header: string): Promise<string[]> {
  const headers = await table.getByRole('columnheader').allTextContents()
  const at = headers.findIndex((text) => text.includes(header))
  // 换下拉的那一刻表头还没画完：当没有，调用的地方会再问一遍。
  if (at < 0) return []
  return table
    .locator('[data-row]')
    .evaluateAll((list, index) => list.map((row) => row.querySelectorAll('[data-col]')[index]?.textContent ?? ''), at)
}

test('ashare-cycle-phase', async ({ page }) => {
  await open(page, 'cn-market-phase')
  const [segments, daily] = [page.locator('.kc-an-grid').nth(0), page.locator('.kc-an-grid').nth(1)]
  await expect(page.getByText(/^(冰点|启动|主升|高潮|退潮|修复)$/).first()).toBeVisible()
  // 近 60 个交易日的阶段段，天数加起来是 60；换成近 30 就是 30。
  const total = async () => (await cells(segments, '天数')).reduce((sum, text) => sum + Number(text), 0)
  await expect.poll(total).toBe(60)
  await choose(page, '区间', '近 30 个交易日')
  await expect.poll(total).toBe(30)
  // 阶段段写主导主线与天数。
  expect((await cells(segments, '主导主线')).some((text) => /\S \d+( · |$)/.test(text))).toBe(true)
  await expect(daily.locator('[data-row]').first()).toContainText('2026-09-30')
  // 模拟行情有大盘五档，这一列照出（真实数据整列没有数时不出，DataTable.test.tsx 测）。
  await expect(daily.getByRole('columnheader', { name: '大盘' })).toBeVisible()
  await expect(page.getByText('只有模拟行情')).toHaveCount(0)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-cycle-mainline', async ({ page }) => {
  await open(page, 'cn-mainline')
  const table = page.locator('.kc-an-grid').first()
  // 行业是前两级，写成「电子-半导体」。
  await choose(page, '维度', '行业')
  await expect.poll(async () => (await cells(table, '题材'))[0] ?? '').toMatch(/^[^-]+-[^-]+$/)
  await expect(page.getByText('只有模拟行情')).toHaveCount(0)
})

test('ashare-cycle-ladder', async ({ page }) => {
  await open(page, 'cn-day-ladder')
  await expect(page.locator('.kc-an-group-progress-text').first()).toHaveText(/^封住 \d+\/\d+$/)
  // 口径收在 ⓘ 里，点开才看得到。
  await page.getByRole('button', { name: '口径' }).last().click()
  await expect(page.getByText('停牌不打断连板')).toBeVisible()
  await page.keyboard.press('Escape')
  await choose(page, '方向', '连跌（跌停）')
  await expect(rows(page).filter({ hasText: '跌停' }).first()).toBeVisible()
  await expect(rows(page).filter({ hasText: '止跌' }).first()).toBeVisible()
  await expect(page.getByText('只有模拟行情')).toHaveCount(0)
})

test('ashare-cycle-rotation-links-members', async ({ page }) => {
  await open(page, 'cn-board-rank-rotation', {
    peer: { settings: { tool: 'cn-theme-members' } },
    group: 'A',
    sync: { sector: true },
    height: 420,
  })
  const hint = page.locator('#pane2').getByText('先在「板块涨幅轮动」或「市场主线」里点一个板块')
  const boards = rows(page.locator('#pane'))
  await expect(hint).toBeVisible()
  await boards.first().click()
  // 名次变化正的带加号，负的带减号，没变是 0。
  const moves = await cells(page.locator('#pane .kc-an-grid').first(), '名次变化')
  expect(moves.length).toBeGreaterThan(0)
  for (const text of moves) expect(text).toMatch(/^(\+\d+|−\d+|0)$/)
  // 「题材成分」换成这个板块的票：按涨跌幅从高到低。
  await expect(hint).toHaveCount(0)
  const members = page.locator('#pane2 .kc-an-grid').first()
  const changes = async () => (await cells(members, '涨跌幅')).map((text) => parseFloat(text.replace('−', '-')))
  await expect.poll(async () => (await changes()).length).toBeGreaterThan(3)
  expect(await changes()).toEqual([...(await changes())].sort((a, b) => b - a))
  await expect(page.getByText('只有模拟行情')).toHaveCount(0)
})

test('ashare-cycle-abnormal-edge', async ({ page }) => {
  await open(page, 'cn-abnormal-edge')
  const closeness = (await cells(page.locator('.kc-an-grid').first(), '接近度')).map(parseFloat)
  expect(closeness.length).toBeGreaterThan(0)
  expect(closeness.every((value) => value >= 50)).toBe(true)
  expect(closeness).toEqual([...closeness].sort((a, b) => b - a))
  await expect(page.getByText('只有模拟行情')).toHaveCount(0)
})

test('ashare-cycle-narrow-keeps-main-columns', async ({ page }) => {
  // 窄格收列：题材名与主数留着，名次先收（行已经按名次排）。
  const shown = async () =>
    (await page.locator('.kc-an-grid').first().getByRole('columnheader').allTextContents()).join()
  await open(page, 'cn-mainline', { width: 330 })
  await expect.poll(shown).toMatch(/题材.*主线分.*涨停/)
  expect(await shown()).not.toContain('名次')
  await open(page, 'cn-board-rank-rotation', { width: 330 })
  await expect.poll(shown).toMatch(/板块.*当日涨幅/)
  expect(await shown()).not.toContain('名次')
})
