// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM_INSTRUMENTS } from '../packages/market/src/sim/index.ts'
import { FIXED_TIME as FIXED, openPanel, setTime } from './support'

// A 股异动事件源（#2236，接注意力路由 #2209）：测试车道里有可拨的时钟与模拟的 A 股异动（605990 在 10:15 封涨停、10:30 打开、10:45 封回）。
// 开着收件箱，车道从 10:00 一段一段拨到 10:46，依次出现 涨停 → 炸板 → 回封 三条，每条写明推送的渠道与原因；开头那一轮只记基线、不补发之前的异动。

/** 北京时间的那一刻（毫秒）；2026-10-22 是周四、交易日。 */
const beijing = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

test('拨时钟喂涨停、炸板、回封：收件箱依次出现三条，每条带渠道与原因', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 收件箱存在本机服务里：把页面里的「找服务」交给收件箱（桌面壳那条路），指向这条车道。
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  await openPanel(page, { kind: 'inbox', symbol: null, width: 720, height: 640, time: beijing('10:00') })
  const list = page.getByRole('list', { name: '收件箱' })

  // 基线：10:00 之前已有的异动不补发，收件箱里没有 A 股异动。
  await expect(list.getByRole('button', { name: /涨停|炸板|回封/ })).toHaveCount(0)

  await setTime(page, beijing('10:16'))
  await expect(list.getByRole('button', { name: /涨停：/ })).toHaveCount(1, { timeout: 30_000 })
  await setTime(page, beijing('10:31'))
  await expect(list.getByRole('button', { name: /炸板：/ })).toHaveCount(1, { timeout: 30_000 })
  await setTime(page, beijing('10:46'))
  await expect(list.getByRole('button', { name: /回封：/ })).toHaveCount(1, { timeout: 30_000 })

  // 点开回封那条：来源写 A 股异动，正文里有渠道与原因。
  await list.getByRole('button', { name: /回封：/ }).click()
  const doc = page.getByRole('article', { name: /回封：/ })
  await expect(doc).toContainText('推送：')
  await expect(doc).toContainText('不推送（与持仓无关）')
  await expect(list).toContainText('A 股异动')
  expect(errors).toEqual([])
})

// 多股分时（#2236）：12 个品种的自选列表一屏全看见（每格有名字、现价和今日分时线），点一格、同一联动组里的图表换到那只。
test('多股分时：12 只自选一屏全在，点一格图表跟着切', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 固定 10 个有行情的品种，另两格验证未收录代码。模拟目录扩充不改变一屏 12 格的场景。
  const known = SIM_INSTRUMENTS.slice(0, 10).map((item) => item.ref)
  const refs = [...known, '600000.XSHG', '000001.XSHE']
  const watchlists = [{ id: 'w-12', name: '十二只', items: refs.map((ref) => ({ type: 'symbol', ref })), sort: null }]
  await page.setViewportSize({ width: 1500, height: 800 })
  await openPanel(page, {
    kind: 'multiMinute',
    symbol: refs[0]!,
    group: 'A',
    width: 760,
    height: 700,
    time: FIXED,
    watchlists,
    settings: { list: 'w-12' },
    peer: { kind: 'chart', symbol: refs[0]!, settings: {} },
  })
  const region = page.getByRole('region', { name: '多股分时：十二只' })
  const cells = region.getByRole('button')
  await expect(cells).toHaveCount(12)
  // 12 格都在可见区里：不滚动，每格有可见的尺寸、整个落在面板内。
  const frame = (await region.boundingBox())!
  for (const cell of await cells.all()) {
    await expect(cell).toBeVisible()
    const box = (await cell.boundingBox())!
    expect(box.width).toBeGreaterThan(60)
    expect(box.height).toBeGreaterThan(60)
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height + 1)
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width + 1)
  }
  // 认得的 10 只，分时线都画出来了（有数据才有折线）。
  await expect
    .poll(() => region.locator('svg.kc-mini-intraday polyline').count(), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(known.length)
  for (const ref of refs.slice(10)) {
    const missing = cells.filter({ hasText: ref })
    await expect(missing.getByRole('img', { name: `${ref} 分时：还没有数据` })).toBeVisible()
    await expect(missing.locator('polyline')).toHaveCount(0)
  }

  // 旁边同组的图表一开始是第一只；点第六格（模拟深主板 004998），图表换成它（图的读屏名写着当前品种）。
  const chart = page.locator('#pane2')
  await expect(chart.getByRole('group', { name: 'SIM1USDT.P 图表' })).toBeVisible()
  await cells.nth(5).click()
  await expect(chart.getByRole('group', { name: '004998 图表' })).toBeVisible()
  await expect(chart.getByRole('group', { name: 'SIM1USDT.P 图表' })).toHaveCount(0)
  await expect(cells.nth(5)).toHaveClass(/is-current/)
  await page.screenshot({ path: testInfo.outputPath('multi-minute-12.png') })
  expect(errors).toEqual([])
})
