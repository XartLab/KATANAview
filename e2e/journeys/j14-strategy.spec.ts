// SPDX-License-Identifier: AGPL-3.0-only
// J14 写策略到上线（docs/product/journeys.md，#3990）：
// 从 TradingView 贴一份 Pine 策略，校验不支持写法的报错行号，改参数与上一次叠着看，
// 参数地图换参数并换一段行情再验，点最亏的一笔回看图与下单代码行，放到模拟户看亏损上限与未来，
// 上线后跨面板对账，停掉后不再下新单且持仓照实显示。
import type { Page } from '@playwright/test'
import { addPanel, chart } from './app'
import { expect, openApp, test } from './okx'
import { newFromTemplate, toOneMinute } from '../new-from-template'

// browser-practice-allow brittle-locator: 这里的 // 是 Pine 的版本注释，不是 XPath
const PINE_UNSUPPORTED = `//@version=6
strategy("J14不支持测试", overlay = true)
fast = ta.ema(close, 3)
slow = ta.ema(close, 8)
if ta.crossover(fast, slow)
    strategy.entry("多", strategy.long)
strategy.exit("追踪止损", from_entry = "多", trail_points = 50, trail_offset = 10)`

// browser-practice-allow brittle-locator: 这里的 // 是 Pine 的版本注释，不是 XPath
const pineStrategy = (fast: number, slow: number) => `//@version=6
strategy("J14均线交叉", overlay = true, initial_capital = 10000, default_qty_type = strategy.fixed, default_qty_value = 0.05)
fastLen = input.int(${fast}, "快线", minval = 2, maxval = 10)
slowLen = input.int(${slow}, "慢线", minval = 5, maxval = 20)
f = ta.ema(close, fastLen)
s = ta.ema(close, slowLen)
if ta.crossover(f, s)
    strategy.entry("多单进场", strategy.long, comment = "均线金叉买")
if ta.crossunder(f, s)
    strategy.entry("空单进场", strategy.short, comment = "均线死叉卖")`

/** 主图画布上的红绿成交标记像素数（口径同 e2e/backtest-before.spec.ts）。 */
const markerPixels = (page: Page) =>
  page.locator('.kc-pane:has(.kc-chart) canvas').evaluateAll((nodes) => {
    const probe = document.createElement('canvas').getContext('2d')!
    const colors = ['--pnl-up-area', '--pnl-down-area'].map((name) => {
      probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
      probe.fillRect(0, 0, 1, 1)
      return probe.getImageData(0, 0, 1, 1).data
    })
    let hits = 0
    for (const node of nodes) {
      if (!(node instanceof HTMLCanvasElement) || node.width < 300 || node.height < 100) continue
      const data = node.getContext('2d')?.getImageData(0, 0, node.width, node.height).data
      if (!data) continue
      for (let i = 0; i < data.length; i += 4)
        if (
          data[i + 3] === 255 &&
          colors.some((rgb) => rgb[0] === data[i] && rgb[1] === data[i + 1] && rgb[2] === data[i + 2])
        )
          hits++
    }
    return hits
  })

test('J14 写策略到上线', async ({ page, rig: _rig }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1680, height: 950 })
  await openApp(page)
  await newFromTemplate(page, '量化研究')

  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  const toolbar = page.getByRole('toolbar', { name: '脚本编辑器' })

  await test.step('1. 贴进一份 TradingView 的 Pine 策略，放到图上，买卖点和报告直接出来；有不支持的写法，指到那一行并说清。', async () => {
    await editor.fill(PINE_UNSUPPORTED)
    await toolbar.getByRole('button', { name: /^(加到|更新)图表$/ }).click()
    await expect(report.locator('.kc-backtest-error')).toContainText(/第\s*7\s*行|追踪止损/, { timeout: 60_000 })

    await editor.fill(pineStrategy(3, 8))
    await toolbar.getByRole('button', { name: /^(加到|更新)图表$/ }).click()
    await expect(report.locator('.kc-recap-head [data-field="net"]')).toHaveText(/\d/, { timeout: 60_000 })
    await expect(report.getByRole('button', { name: /^交易 [1-9]\d*$/ })).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => markerPixels(page), { timeout: 30_000 }).toBeGreaterThan(100)
  })

  await test.step('2. 改一个参数，图、曲线和报告一起变，能和改之前叠着看。', async () => {
    await report.getByRole('button', { name: '概览', exact: true }).click()
    const net = report.locator('[data-key="net"]')
    await expect(net).toContainText(/\d+\.\d+%/)
    const netBefore = await net.innerText()
    const tradesBefore = await report.locator('[data-key="trades"]').innerText()
    const pixelsBefore = await markerPixels(page)

    await editor.fill(pineStrategy(6, 8))
    await toolbar.getByRole('button', { name: /^(加到|更新)图表$/ }).click()
    // 当前更新后会跳回「复盘」页，切回「概览」核对更新后的曲线与指标（#3990 跟进减点击）。
    await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
    await expect(net).not.toHaveText(netBefore, { timeout: 60_000 })
    await expect(report.locator('[data-key="trades"]')).not.toHaveText(tradesBefore)
    await expect.poll(() => markerPixels(page), { timeout: 30_000 }).not.toBe(pixelsBefore)

    // 权益图叠看上一次曲线，并在运行详情里核对前后差值与差异行。
    await report.getByRole('button', { name: '权益图设置' }).click()
    await page.getByRole('button', { name: '上一次', exact: true }).click()
    await page.keyboard.press('Escape')
    await report.getByRole('button', { name: '运行详情' }).click()
    await report.getByRole('button', { name: '跟上一次比', exact: true }).click()
    const compare = report.getByRole('region', { name: '跟上一次比' })
    await expect(compare.locator('[data-figure="net"]')).toBeVisible({ timeout: 30_000 })
    await expect(compare).toContainText(/快线\s*3\s*→\s*6/)
    await report.getByRole('button', { name: '运行详情' }).click()
  })

  await test.step('3. 在参数地图上换一组参数，再看换一段行情还赚不赚。', async () => {
    const panel = page.getByRole('region', { name: /^参数地图/ })
    const land = panel.getByRole('application', { name: /^参数地图/ })
    await expect(land).toHaveAttribute('data-elapsed', /\d/, { timeout: 90_000 })
    const mapNet = panel.locator('[data-field="map-net"]')
    const homeNet = await mapNet.innerText()
    const slowSlider = panel.getByRole('slider', { name: '慢线', exact: true })
    await expect(slowSlider).toHaveAttribute('aria-valuenow', '8')

    await land.focus()
    await page.keyboard.press('ArrowUp')
    await expect(slowSlider).toHaveAttribute('aria-valuenow', '9')
    // 假 OKX 周期波形下相邻慢线（如 6×8 与 6×9）可能碰巧同盈亏；跳到地形「最高」旗验证换参前后盈亏与参数同步变化。
    await panel.getByRole('button', { name: /^最高/ }).click()
    await expect(mapNet).not.toHaveText(homeNet)
    const pickedNet = await mapNet.innerText()
    const pickedSlow = (await slowSlider.getAttribute('aria-valuenow'))!
    const apply = panel.getByRole('button', { name: '用这组' })
    await apply.click()
    await expect(apply).toHaveCount(0, { timeout: 30_000 })
    await expect(slowSlider).toHaveAttribute('aria-valuenow', pickedSlow)
    await expect(mapNet).toHaveText(pickedNet)

    // 换一段行情检验：切到更短的历史区间重算，确认区间与报告数字跟着变化
    // （注：Pine 策略尚无「换一段再验」并排样本外面板，见 #3990）。
    await report.getByRole('button', { name: '运行详情' }).click()
    const span = report.getByTestId('backtest-span')
    const spanBefore = await span.innerText()
    const netBeforeSpan = await report.locator('.kc-tester-tabs [data-active="true"]').innerText()
    await report.getByRole('combobox', { name: '回测多长' }).click()
    await page.getByRole('option', { name: '最近 1 天' }).click()
    await expect(span).not.toHaveText(spanBefore, { timeout: 60_000 })
    await expect(report.locator('.kc-tester-tabs [data-active="true"]')).not.toHaveText(netBeforeSpan, {
      timeout: 60_000,
    })
    await report.getByRole('button', { name: '运行详情' }).click()
  })

  expect(errors).toEqual([])
})

test.fixme('J14 第 4 步起：点最亏的一笔后图虽已跳到对应位置，但脚本编辑器未高亮或跳转到下单代码行 #3990', async ({
  page,
  rig,
}) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1680, height: 950 })
  await openApp(page)
  await newFromTemplate(page, '量化研究')

  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  const toolbar = page.getByRole('toolbar', { name: '脚本编辑器' })

  await editor.fill(pineStrategy(6, 8))
  await toolbar.getByRole('button', { name: /^(加到|更新)图表$/ }).click()
  await expect(report.getByRole('button', { name: /^交易 [1-9]\d*$/ })).toBeVisible({ timeout: 60_000 })

  await test.step('4. 点一笔最亏的交易，图跳到那里，看得到是哪行代码下的单。', async () => {
    await report.getByRole('button', { name: /^交易 \d+$/ }).click()
    await expect(report.locator('.kc-tester-grid tbody tr').first()).toBeVisible({ timeout: 30_000 })
    await report.locator('.kc-tester-grid thead th button', { hasText: /盈亏额/ }).click()
    const worstRow = report.locator('.kc-tester-grid tbody tr').first()
    const worstSide = (await worstRow.innerText()).includes('空') ? 'short' : 'long'
    await worstRow.click()
    await expect(page.locator('.kc-trade-review')).toBeVisible({ timeout: 15_000 })
    // 编辑器应明确高亮并指示进场下单所在行（空单对应 strategy.short 所在第 10 行，多单对应 strategy.long 所在第 8 行）。
    const expectedLine = worstSide === 'short' ? '10' : '8'
    await expect(page.locator('[data-trade-origin-line]')).toHaveAttribute('data-trade-origin-line', expectedLine, {
      timeout: 10_000,
    })
  })

  await test.step('5. 放到模拟户跑，看得到亏损上限和可能的未来。', async () => {
    await toOneMinute(page)
    await report.getByRole('button', { name: '放到模拟户跑' }).click({ timeout: 60_000 })
    await page.getByRole('button', { name: '开户', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '放到模拟户跑' })
    const stoppedCount = async () =>
      Number(/(\d+) 种会/.exec(await dialog.locator('[data-odds="stopped"]').innerText())?.[1])
    const before = await stoppedCount()
    const slider = dialog.getByRole('slider', { name: '单日最多亏多少' })
    const limit = Number(await slider.getAttribute('aria-valuenow'))
    expect(limit).toBeGreaterThan(0)
    const box = (await slider.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y - 45, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeLessThan(limit)
    expect(await stoppedCount()).toBeGreaterThanOrEqual(before)
    await dialog.getByLabel('每次数量').fill('0.05')
    await dialog.getByRole('spinbutton', { name: '单日最多亏多少' }).fill('500')
    await dialog.getByRole('button', { name: '确认启动' }).click()
    const instances = page.getByRole('region', { name: '模拟户策略' })
    await expect(instances).toContainText('J14均线交叉', { timeout: 20_000 })
    await expect(instances).toContainText('运行中')
  })

  await test.step('6. 上线后当天盈亏、持仓、挂单和图上的买卖点是同一组数；停掉以后不再下新单，手上的仓位照实显示。', async () => {
    const instances = page.getByRole('region', { name: '模拟户策略' })
    let seq = 0
    let phase: 'entry' | 'afterStop' = 'entry'
    const timer = setInterval(() => {
      const instId = 'BTC-USDT-SWAP'
      const curMin = Math.floor(Date.now() / 60_000) * 60_000
      if (phase === 'entry') {
        const bars: string[][] = []
        for (let k = 12; k >= 2; k--) {
          const ts = curMin - k * 60_000
          const step = 12 - k
          const o = 1080 + step * 4
          const c = 1080 + (step + 1) * 4
          bars.push([String(ts), String(o), String(c + 2), String(o - 2), String(c), '20', '20', '20', '1'])
        }
        bars.push([String(curMin - 60_000), '1124', '1126', '858', '860', '40', '40', '40', '1'])
        bars.push([String(curMin), '860', '862', '855', '855', '15', '15', '15', '0'])
        rig.fake.push('candle1m', instId, { data: bars })
        rig.fake.push('trades', instId, {
          data: [{ instId, tradeId: String(++seq), px: '855', sz: '1', side: 'sell', ts: String(Date.now()) }],
        })
      } else {
        rig.fake.push('candle1m', instId, {
          data: [
            [String(curMin - 60_000), '860', '1205', '860', '1200', '50', '50', '50', '1'],
            [String(curMin), '1200', '1210', '1195', '1200', '30', '30', '30', '0'],
          ],
        })
        rig.fake.push('trades', instId, {
          data: [{ instId, tradeId: String(++seq), px: '1200', sz: '1', side: 'buy', ts: String(Date.now()) }],
        })
      }
    }, 250)

    try {
      await expect(instances).toContainText('均线死叉卖', { timeout: 60_000 })
      await expect(chart(page)).toContainText(/模拟\s+空\s+0\.05/)
      await addPanel(page, '账户')
      const acct = page.getByRole('region', { name: /^账户/ }).first()
      await expect(acct.getByRole('tab', { name: /^仓位\s*1$/ })).toBeVisible({ timeout: 15_000 })
      await expect(acct.getByRole('tab', { name: /^当前委托\s*0$/ })).toBeVisible()
      await expect(acct.getByRole('tab', { name: /^成交\s*1$/ })).toBeVisible()

      await page.getByRole('tab', { name: /^运行中心$/ }).click()
      await instances.getByRole('button', { name: '停止' }).scrollIntoViewIfNeeded()
      await instances.getByRole('button', { name: '停止' }).click()
      await page.getByRole('dialog', { name: '停止实例' }).getByRole('button', { name: '停止', exact: true }).click()
      await expect(instances).toContainText('已手动停止', { timeout: 15_000 })

      phase = 'afterStop'
      await expect(chart(page)).toContainText('-17.25 USDT', { timeout: 20_000 })
      await expect(instances).toContainText('-17.271375', { timeout: 20_000 })
      await page.getByRole('tab', { name: /^账户$/ }).click()
      await expect(acct.getByRole('tab', { name: /^仓位\s*1$/ })).toBeVisible()
      await expect(acct.getByRole('tab', { name: /^成交\s*1$/ })).toBeVisible()
      await expect(acct).toContainText('-17.25')
    } finally {
      clearInterval(timer)
    }
  })

  expect(errors).toEqual([])
})
