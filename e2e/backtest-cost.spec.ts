// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate, toOneMinute } from './new-from-template'

// 成本拨杆（#1105）：假 OKX 的 BTC 永续 1 分钟上回测动量，在「概览」里换成本。
// 1. 拖滑块：净盈亏、竖线、分步、两条权益线一起变，不发请求；松手才重跑一次，写明「估算 / 已重算」；
// 2. 键盘能调滑块和竖线；点一根柱只看那几笔，点一笔写离回本多远、图表跳过去；
// 3. 资金费能开关；成本跟参数优化是同一套，刷新后还在。

const shot = (page: Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve()

test('backtest-cost', async ({ page, rig: _rig }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1440, height: 1300 })
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  // 假资金费率七期一轮、正负抵消，1 小时线跨几十期就归零了。
  await toOneMinute(page)
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /回测时间序列动量|并回测/ }).click()

  const lever = report.getByRole('region', { name: '成本拨杆' })
  const net = lever.locator('[data-cost="net"]')
  const basis = lever.locator('[data-cost="basis"]')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(basis).toHaveText('已重算', { timeout: 60_000 })
  await expect(lever.locator('[data-cost="current"]')).toHaveText('现在 5.0bp')
  await expect(lever.locator('[data-cost="answer"]')).toContainText(/回不了本|开始亏|就亏/, { timeout: 30_000 })
  // 策略没填手续费：先按交易所公开的吃单费率算，不拿零成本的结果给人看。
  const details = report.getByRole('button', { name: '运行详情' })
  const costs = report.getByRole('button', { name: '成本口径' })
  await details.click()
  await costs.click()
  await expect(report.locator('[data-costs]')).toContainText('手续费按 OKX 普通用户吃单费率 0.05%')
  await details.click()
  await shot(page, 'e2e-start')

  // 加密回测不谈 A 股：没有沪深 300，也没有「成交约束」「分标的」「对照绩效」页。
  await expect(report.getByText('沪深 300')).toHaveCount(0)
  await report.getByRole('button', { name: '权益图设置' }).click()
  const gross = page.getByRole('button', { name: '不计成本', exact: true })
  await expect(gross).toHaveAttribute('aria-pressed', 'false')
  await gross.click()
  await page.keyboard.press('Escape')

  let reruns = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/research/backtest')) reruns++
  })
  const fee = lever.getByRole('slider', { name: '每边手续费（bp）' })
  const line = report.getByRole('slider', { name: '每边成本（bp），拖动改手续费' })
  const equity = report.locator('.kc-eq > svg .kc-eq-line')
  const step = (id: string) => report.locator(`[data-step="${id}"] .kc-cost-amount`)

  // 拖滑块：按住不放时都是估算，没有请求。
  const before = { net: await net.textContent(), path: await equity.getAttribute('d') }
  await fee.scrollIntoViewIfNeeded()
  const handle = (await fee.boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 90, handle.y + handle.height / 2, { steps: 6 })
  await expect(basis).toHaveText('估算')
  await expect(net).not.toHaveText(before.net!)
  await expect(step('commission')).toHaveText(/^-\d/)
  await expect(equity).not.toHaveAttribute('d', before.path!)
  await expect(report.locator('path[data-reference="gross"]')).toHaveCount(1)
  expect(reruns).toBe(0)
  // 拖动中答案一帧就变：从改滑块到净盈亏写上新数，不到 100 毫秒。
  const slowest = await fee.evaluate(async (thumb) => {
    const text = document.querySelector('[data-cost="net"]')!
    const waits: number[] = []
    for (let i = 0; i < 10; i++) {
      const start = performance.now()
      const changed = new Promise<void>((done) => {
        const observer = new MutationObserver(() => {
          observer.disconnect()
          done()
        })
        observer.observe(text, { subtree: true, characterData: true, childList: true })
      })
      const box = thumb.getBoundingClientRect()
      thumb.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 1,
          // 来回拖：拖到头就不变了。
          clientX: box.x + (i % 2 ? 30 : -14),
          clientY: box.y + 5,
        }),
      )
      await Promise.race([changed, new Promise((done) => setTimeout(done, 500))])
      waits.push(performance.now() - start)
    }
    return Math.max(...waits)
  })
  expect(slowest).toBeLessThan(100)
  await shot(page, 'e2e-dragging')
  await page.mouse.up()
  await expect(basis).toHaveText('已重算', { timeout: 30_000 })
  expect(reruns).toBe(1)

  // 键盘：滑块一格 0.1bp，竖线也是。
  await fee.press('Home')
  await fee.press('PageUp')
  await expect(fee).toHaveAttribute('aria-valuenow', '1')
  await line.press('ArrowRight')
  await expect(fee).toHaveAttribute('aria-valuenow', '1.1')
  await expect(line).toHaveAttribute('aria-valuetext', '1.1bp')
  await expect(basis).toHaveText('已重算', { timeout: 30_000 })

  // 拖竖线等于拖手续费。
  await line.scrollIntoViewIfNeeded()
  const at = (await line.boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + 40)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width / 2 + 70, at.y + 40, { steps: 5 })
  await page.mouse.up()
  await expect(fee).not.toHaveAttribute('aria-valuenow', '1.1')
  await expect(basis).toHaveText('已重算', { timeout: 30_000 })

  // 滑点。
  await lever.getByRole('slider', { name: '每边滑点（跳）' }).press('PageUp')
  await expect(step('slippage')).toHaveText(/^-\d/)

  // 资金费：关了这一步就没了，净盈亏跟着变。
  await expect(step('funding')).toHaveText(/^[+-]\d/)
  const paid = await net.textContent()
  await lever.getByRole('switch', { name: '计入资金费' }).click()
  await expect(step('funding')).toHaveCount(0)
  await expect(net).not.toHaveText(paid!)
  await lever.getByRole('switch', { name: '计入资金费' }).click()

  // 点一根柱：只剩那几笔；点一笔：写离回本多远。
  const bin = report.getByRole('button', { name: /到 \S+ bp，[1-9]\d* 笔$/ }).first()
  const count = Number(/，(\d+) 笔$/.exec((await bin.getAttribute('aria-label'))!)![1])
  await bin.click()
  const list = report.getByRole('grid', { name: '交易列表' })
  await expect(list).toHaveAttribute('aria-rowcount', String(count + 1))
  await list.getByRole('row').nth(1).click()
  await expect(report.locator('[data-cost="distance"]')).toHaveText(
    /^第 \d+ 笔：每边毛利 .+bp，(离回本差|付完成本还多) [\d.]+bp$/,
  )
  await shot(page, 'e2e-bin')

  // 别的页同一个成本：交易列表里那笔的净盈亏跟这里一样。
  const row = list.getByRole('row').nth(1)
  const paidOff = (await row.locator('[data-col="pnl"]').textContent())!
  // 交易页进场时间显示到分钟，按进场列找，避免匹配到上一笔的出场时间。
  const entry = (await row.locator('[data-col="entry"]').innerText()).slice(0, 16)
  await report.getByRole('button', { name: /^交易 \d+$/ }).click()
  const closed = report.getByRole('table', { name: /^已平仓 · [1-9]\d*$/ })
  const trade = closed.getByRole('row').filter({ has: page.getByRole('cell').nth(3).filter({ hasText: entry }) })
  await expect(trade).toHaveCount(1)
  await expect(trade.getByRole('cell').nth(5)).toHaveText(paidOff)
  const overview = report.getByRole('button', { name: '概览', exact: true })
  await overview.click()

  // 参数优化用的手续费就是这里的；在那边改成 0，这里也是 0。
  const percent = Number((Number(await fee.getAttribute('aria-valuenow')) / 100).toPrecision(10))
  await report.locator('.kc-tester-tabs [data-active="true"]').getByRole('button', { name: '策略菜单' }).click()
  await page.getByRole('menuitem', { name: '参数优化' }).click()
  await expect(report.getByRole('spinbutton', { name: '手续费，每笔成交额的百分比' })).toHaveValue(String(percent))
  await shot(page, 'e2e-optimize')
  const box = report.getByRole('spinbutton', { name: '手续费，每笔成交额的百分比' })
  await box.fill('0')
  await box.press('Enter')
  await overview.click()
  await details.click()
  await costs.click()
  await expect(report.locator('[data-costs]')).toContainText('手续费每笔成交 0%')
  await details.click()
  await expect(fee).toHaveAttribute('aria-valuenow', '0')
  const free = await net.textContent()
  await page.reload()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(basis).toHaveText('已重算', { timeout: 60_000 })
  await expect(net).toHaveText(free!)
})

const PINE_COST_SCRIPT = `//@version=6
strategy("均线回本样例", overlay = true, initial_capital = 10000, default_qty_type = strategy.fixed, default_qty_value = 1)
fast = ta.sma(close, 3)
slow = ta.sma(close, 9)
if ta.crossover(fast, slow) or bar_index % 40 == 3
    strategy.entry("L", strategy.long)
if ta.crossunder(fast, slow) or bar_index % 40 == 12
    strategy.close("L")`

test('backtest-cost-pine', async ({ page, rig: _rig }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1440, height: 1300 })
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  await toOneMinute(page)
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /回测时间序列动量|并回测/ }).click()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })

  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(PINE_COST_SCRIPT)
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  const active = report.locator('.kc-tester-tabs').getByRole('button', { pressed: true })
  await expect(active).toContainText('均线回本样例', { timeout: 60_000 })

  const lever = report.getByRole('region', { name: '成本拨杆' })
  const net = lever.locator('[data-cost="net"]')
  const basis = lever.locator('[data-cost="basis"]')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(basis).toHaveText('已重算', { timeout: 60_000 })
  await expect(lever.locator('[data-cost="current"]')).toHaveText('现在 5.0bp')
  await expect(lever.locator('[data-cost="answer"]')).toContainText(/回不了本|开始亏|就亏/, { timeout: 30_000 })

  const fee = lever.getByRole('slider', { name: '每边手续费（bp）' })
  const beforeNet = await net.textContent()
  await fee.scrollIntoViewIfNeeded()
  const handle = (await fee.boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 90, handle.y + handle.height / 2, { steps: 6 })
  await expect(basis).toHaveText('估算')
  await expect(net).not.toHaveText(beforeNet!)
  await page.mouse.up()
  await expect(basis).toHaveText('已重算', { timeout: 30_000 })

  await fee.press('Home')
  await expect(fee).toHaveAttribute('aria-valuenow', '0')
  await expect(lever.locator('[data-cost="current"]')).toHaveText('现在 0.0bp')
  await expect(basis).toHaveText('已重算', { timeout: 30_000 })

  await lever.getByRole('button', { name: '还原' }).click()
  await expect(lever.locator('[data-cost="current"]')).toHaveText('现在 5.0bp')
  await expect(basis).toHaveText('已重算', { timeout: 30_000 })
})
