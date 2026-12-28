// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { FIXED_TIME, openPanel, seedDataHealth } from './support'

// 「数据 › 体检」（#2787）：车道的本地仓库里写一段模拟沪主板的日 K 与分钟 K（来源是车道的模拟行情），改坏几天——
// 09-16 高 < 开、09-22 低 > 收、09-23 停牌零价，分钟 09-29 只留 150 根、09-30 整日零成交（日 K 那天也停牌）。
// 体检列出两条坏行、一条分钟缺口，停牌两天单列（灰着、不能勾）；勾一条坏行和那条分钟缺口点「批量重取」→ 逐条向模拟行情重取，都回「好了」，
// 重新体检后坏行剩 1、分钟缺口 0。时刻是 2026-10-08 03:00 UTC（北京 11:00），9 月的都已定版。

const day = (d: number, month = 8) => Date.UTC(2026, month, d)
const INSTRUMENT = '605990.XSHG'

test('造坏日 K 与分钟缺口 → 体检列出、停牌单列；勾两条批量重取 → 逐条出结果', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 体检读本机服务：把页面里的「找服务」交给面板（桌面壳那条路），指向这条车道（同 data-status.spec.ts）。
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  await openPanel(page, {
    kind: 'dataStatus',
    symbol: null,
    settings: { page: 'health' },
    toolbar: true,
    width: 1100,
    height: 760,
    time: FIXED_TIME,
  })
  // 仓库还是空的：空态写明怎么才有数据，不放样本
  await expect(page.getByText('仓库里还没有 A 股的日 K 或分钟 K')).toBeVisible()

  await seedDataHealth(page, {
    instrument: INSTRUMENT,
    from: day(14),
    to: day(1, 9),
    daily: { '2026-09-16': 'high-below', '2026-09-22': 'low-above', '2026-09-23': 'halted', '2026-09-30': 'halted' },
    minute: {
      from: day(28),
      to: day(1, 9),
      days: { '2026-09-29': { kind: 'thin', keep: 150 }, '2026-09-30': { kind: 'halted' } },
    },
  })
  await page.getByRole('button', { name: '重新体检' }).click()

  const profile = page.getByRole('list', { name: '体检画像' })
  await expect(profile.locator('[data-stat="bad-row"] .k-stat-value')).toHaveText('2')
  await expect(profile.locator('[data-stat="minute-gap"] .k-stat-value')).toHaveText('1')
  await expect(profile.locator('[data-stat="halted"] .k-stat-value')).toHaveText('2')
  // 交易日按 A 股日历：9-14 到 9-30 里 9-25 中秋休市，周末不算，一共 12 天
  await expect(profile.locator('[data-stat="days"] .k-stat-value')).toHaveText('12')

  const bad = page.getByRole('region', { name: '坏行' })
  const minute = page.getByRole('region', { name: '分钟缺口' })
  const halted = page.getByRole('region', { name: '停牌' })
  await expect(bad.locator('[data-issue]')).toHaveCount(2)
  await expect(minute.locator('[data-issue]')).toHaveCount(1)
  await expect(minute).toContainText('150 / 240 根，缺 90 根')
  // 停牌单列、不能勾：两天，没有勾选框
  await expect(halted.locator('[data-issue]')).toHaveCount(2)
  await expect(halted.getByRole('checkbox')).toHaveCount(0)

  // 点开一条坏行：原始行与判据原文
  const first = bad.locator('[data-issue$="|2026-09-16"]')
  await first.getByRole('button', { expanded: false }).click()
  await expect(first).toContainText('最高价小于开盘价、收盘价或最低价')
  await expect(first.getByRole('table')).toBeVisible()
  // 坏的那一格标出来（造数的高 < 开同时让低 > 高，最高价、最低价两格都标，开盘价不标）；价格按品种精度两位；简称取自模拟行情的品种目录
  await expect(first.locator('td[data-field="high"]')).toHaveAttribute('data-bad', 'true')
  await expect(first.locator('td[data-field="open"]')).not.toHaveAttribute('data-bad', 'true')
  await expect(first.locator('td[data-field="open"]')).toHaveText(/^\d+\.\d{2}$/)
  await expect(first.locator('.kc-health-name')).toHaveText('模拟沪主板')

  // 勾两条：09-16 的坏行与 09-29 的分钟缺口，批量重取
  await first.getByRole('checkbox').click()
  await minute.locator('[data-issue$="|2026-09-29"]').getByRole('checkbox').click()
  await expect(page.getByText('已选 2 条')).toBeVisible()
  await page.getByRole('button', { name: '批量重取' }).click()

  const log = page.getByRole('list', { name: '逐项结果' })
  await expect(log.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByText('批量重取完了')).toBeVisible()
  await expect(log.getByRole('listitem').nth(0)).toContainText('好了：重取 1 行，体检不再报')
  await expect(log.getByRole('listitem').nth(1)).toContainText('好了：重取 240 行，体检不再报')
  await expect(page.getByText('好了 2 · 源给的还是这样 0 · 没取到 0 · 没取 0')).toBeVisible()

  // 重取完自动重新体检：坏行剩 09-22 那一条，分钟缺口没了，停牌不变
  await expect(profile.locator('[data-stat="bad-row"] .k-stat-value')).toHaveText('1')
  await expect(profile.locator('[data-stat="minute-gap"] .k-stat-value')).toHaveText('0')
  await expect(profile.locator('[data-stat="halted"] .k-stat-value')).toHaveText('2')
  await expect(bad.locator('[data-issue]')).toHaveCount(1)
  expect(errors).toEqual([])
})
