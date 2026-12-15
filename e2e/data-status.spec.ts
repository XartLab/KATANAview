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
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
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
  // 覆盖写的是 UTC 日；限速排队是这个来源的真计数（#2860）：没有排队是 0
  await expect(row.locator('[data-queue]')).toHaveText('0')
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

// 数据集操作（#2860）：10-01 到 10-05 已存；取数每次慢 600 毫秒（车道夹具），看得见进行中。
// 行里「同步」补到已定版的 10-07；点开一行「扩展历史」往前 1 个月，进行中按钮转圈、状态行写第几段，做完写几天几行；
// 来源出错时状态行写原因；没有派生数据不出「重算」；「清除…」先展开二次确认写明行数、区间与会空的面板，确认后这一行消失、头上写清了多少。
test('数据集操作：同步、扩展历史（进行中 → 完成 → 失败）、清除的二次确认', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
  })
  await openPanel(page, { kind: 'dataStatus', symbol: null, width: 1280, height: 720, time: FIXED_TIME })
  await seedDataStatus(page, {
    instrument: SIM1,
    from: day(1),
    to: day(6),
    gapFrom: day(6),
    gapTo: day(6),
    delayMs: 600,
  })
  await page.getByRole('button', { name: '刷新' }).click()
  const row = page.locator(`[data-dataset="ohlcv-1d|${SIM1}"]`)
  await expect(row).toContainText('2026-10-01 ~ 2026-10-05')
  const queue = row.locator('[data-queue]')
  await expect(queue).toHaveText('0')
  await expect(queue).toHaveAttribute('title', /近 1 分钟用了 0 \/ 60 次/)

  // 行里的「同步」：不展开这一行，做完写补了几天几行，覆盖接到 10-07，计数记下用了 1 次
  await row.getByRole('button', { name: `立即同步 ${SIM1} ohlcv-1d` }).click()
  await expect(row).toContainText('补了 2 个交易日、2 行（2026-10-06 ~ 2026-10-07）')
  await expect(row).toContainText('2026-10-01 ~ 2026-10-07')
  await expect(queue).toHaveAttribute('title', /近 1 分钟用了 1 \/ 60 次/)
  await expect(page.locator(`[data-dataset-detail="ohlcv-1d|${SIM1}"]`)).toHaveCount(0)
  // 收起时行里的结果截断，悬停写全文
  await expect(row.locator('.kc-dops-line')).toHaveAttribute('title', /补了 2 个交易日、2 行/)

  // 点开：四个操作里没有「重算」（这个序列没有派生数据）
  await row.click()
  // 展开后按钮与完整结果只在详情里，行里只剩一颗状态灯（悬停写全文）
  await expect(row.getByRole('button', { name: /^立即同步/ })).toHaveCount(0)
  await expect(row.locator('.kc-dops-dot')).toHaveAttribute('title', /补了 2 个交易日、2 行/)
  const ops = page.locator(`[data-dataset-ops="ohlcv-1d|${SIM1}"]`)
  await expect(ops.getByRole('button', { name: '立即同步' })).toBeVisible()
  await expect(ops.getByRole('button', { name: '重算' })).toHaveCount(0)

  // 扩展历史往前 1 个月：进行中按钮转圈（位置不变）、状态行写第几段；做完写几天几行
  await ops.getByRole('group', { name: '单位' }).getByRole('button', { name: '月' }).click()
  await expect(ops).toContainText('从 2026-09-01 起')
  const extend = ops.getByRole('button', { name: '扩展历史' })
  const before = await extend.boundingBox()
  await extend.click()
  await expect(extend).toHaveAttribute('aria-busy', 'true')
  await expect(ops.getByRole('status')).toContainText(/第 \d \/ 2 段/)
  expect(await extend.boundingBox()).toEqual(before)
  await expect(ops.getByRole('status')).toContainText('往前补了 30 个交易日、30 行（2026-09-01 ~ 2026-09-30）')
  await expect(extend).not.toHaveAttribute('aria-busy', 'true')
  await expect(row).toContainText('2026-09-01 ~ 2026-10-07')

  // 来源出错：状态行写在第几段、原因原文
  await seedDataStatus(page, {
    instrument: SIM1,
    from: day(1),
    to: day(6),
    gapFrom: day(6),
    gapTo: day(6),
    fail: '模拟上游 503',
  })
  await extend.click()
  await expect(ops.getByRole('status')).toContainText('取到第 1 / 2 段失败：模拟上游 503')
  await expect(ops.locator('[data-tone="danger"]')).toBeVisible()

  // 清除：先展开二次确认，写行数、区间与会空的面板；焦点在「取消」上
  await ops.getByRole('button', { name: '清除…' }).click()
  const confirm = ops.getByRole('alertdialog')
  await expect(confirm).toContainText('删 37 行，2026-09-01 ~ 2026-10-07（1 段），连同取数记录')
  await expect(confirm).toContainText('会变空：图表与回放')
  await expect(confirm.getByRole('button', { name: '取消' })).toBeFocused()
  await confirm.getByRole('button', { name: '确认清除' }).click()
  await expect(row).toHaveCount(0)
  // 清掉的是最后一个数据集：空态写「仓库里没有数据集了」与清了多少，不写「还没有接数据源」
  await expect(page.getByText('本机仓库里没有数据集了')).toBeVisible()
  await expect(page.getByText(`ohlcv-1d：已清除 37 行（2026-09-01 ~ 2026-10-07）`)).toBeVisible()
  expect(errors).toEqual([])
})
