// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, seedDataStatus } from './support'

// 「数据」面板（#2377）：车道的本地仓库里预置一段日线（来源是车道的模拟行情）并留一个交易日的缺口 → 面板那一行写缺口 1、灯是黄的；
// 点开、点「重新取」→ 服务按原来源重取这一段、写进仓库 → 缺口变 0、灯变绿，取数记录里多一条「拿到 1 行」。
// 空态（还没有接数据源）与按配置接的源只列声明那两条在单测里（data-status-model.test.ts）与这里的第一步。
// 2026-10-08 03:00 UTC：模拟加密品种每天都有日线（7×24），已定下来的最后一个 UTC 日是 10-07。

const DAY = 86_400_000
const day = (d: number) => Date.UTC(2026, 9, d)

test('预置一个缺口：缺口数 1、灯是黄的；点重新取，缺口数变 0、灯变绿', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 数据状态存在本机服务里：把页面里的「找服务」交给面板（桌面壳那条路），指向这条车道。
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  await openPanel(page, { kind: 'dataStatus', symbol: null, width: 1100, height: 640, time: FIXED_TIME })

  // 车道的仓库里还没有任何序列、也没有按配置接的源：空态，不放样本。
  await expect(page.getByText('还没有接数据源')).toBeVisible()
  await expect(page.getByRole('button', { name: '打开连接' })).toBeVisible()

  // 10-01 到 10-07 每天一根日线，缺 10-04 一天。
  await seedDataStatus(page, { instrument: SIM1, from: day(1), to: day(8), gapFrom: day(4), gapTo: day(4) + DAY })
  await page.getByRole('button', { name: '刷新' }).click()

  const row = page.locator(`[data-dataset="ohlcv-1d|${SIM1}"]`)
  await expect(row).toBeVisible()
  await expect(row.locator('[data-gap-count]')).toHaveText('1')
  await expect(row.getByRole('img', { name: '状态：有缺口' })).toBeVisible()
  // 覆盖写的是 UTC 日；限速排队没有计数，写「—」，原因写在表下面（看得见，不只在鼠标悬停里）
  await expect(page.getByRole('list', { name: '「—」的原因' })).toContainText(
    '限速排队：各数据源的限频器还没有对外的排队计数',
  )
  await expect(row).toContainText('2026-10-01 ~ 2026-10-07')

  // 点开：缺口列表写出缺的日子与「没有取数记录」，分布条按月画
  await row.click()
  const detail = page.locator(`[data-dataset-detail="ohlcv-1d|${SIM1}"]`)
  await expect(detail.getByText('2026-10-04')).toBeVisible()
  await expect(detail.getByText('缺 1 个交易日')).toBeVisible()
  await expect(detail.getByRole('group', { name: '缺的交易日按月分布' })).toBeVisible()

  await detail.getByRole('button', { name: /^重新取 2026-10-04/ }).click()

  // 取完：缺口数 0、灯变绿，最近一次取数写「拿到 1 行」，详情里没有缺口了
  await expect(row.locator('[data-gap-count]')).toHaveText('0')
  await expect(row.getByRole('img', { name: '状态：正常' })).toBeVisible()
  await expect(row).toContainText('拿到 1 行')
  await expect(detail.getByText('没有缺口')).toBeVisible()
  await expect(detail.getByRole('list').last()).toContainText('拿到 1 行')
  expect(errors).toEqual([])
})
