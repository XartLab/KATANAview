// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'

// 参数地图面板：图上那份策略的两个参数铺成一片地；换一格，读数和策略报告一字不差；
// 两根尺也能换参数；Esc 放回原来那组；「用这组」写回脚本；关掉以后从报告里再打开。

const SCRIPT = `//@version=6
strategy("地图样例", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 50)
n = input.int(3, "f", minval = 2, maxval = 7)
f = ta.ema(close, n)
s = ta.ema(close, 8)
if ta.crossover(f, s)
    strategy.entry("多", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("空", strategy.short)`

test('param-map', async ({ page, rig: _rig }) => {
  test.setTimeout(180_000)
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(SCRIPT)
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  const onChart = report.locator('.kc-recap-head [data-field="net"]')
  await expect(onChart).toHaveText(/\d/, { timeout: 30_000 })

  const panel = page.getByRole('region', { name: /^参数地图/ })
  const land = panel.getByRole('application', { name: /^参数地图/ })
  await expect(land).toHaveAttribute('data-elapsed', /\d/, { timeout: 90_000 })
  const net = panel.locator('[data-field="map-net"]')
  const first = panel.getByRole('slider', { name: 'f', exact: true })
  const second = panel.getByRole('slider', { name: 's', exact: true })
  const home = await net.innerText()
  await expect(onChart).toHaveText(home)
  await expect(second).toHaveAttribute('aria-valuenow', '8')

  await land.focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(second).toHaveAttribute('aria-valuenow', '10')
  const tried = await net.innerText()
  expect(tried).not.toBe(home)
  await expect(onChart).toHaveText(tried)
  await page.keyboard.press('Escape')
  await expect(net).toHaveText(home)
  await expect(onChart).toHaveText(home)
  await expect(panel.getByRole('button', { name: '用这组' })).toHaveCount(0)

  // 拖尺：往左拖一格，值大一格。
  const box = (await first.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 24, box.y + 20, { steps: 4 })
  await page.mouse.up()
  await expect(first).toHaveAttribute('aria-valuenow', '4')
  await first.press('ArrowLeft')
  await expect(net).toHaveText(home)

  await second.press('ArrowUp')
  await expect(second).toHaveAttribute('aria-valuenow', '9')
  await panel.getByRole('button', { name: '用这组' }).click()
  await expect(editor).toContainText('s = ta.ema(close, 9)', { timeout: 30_000 })
  await expect(panel.getByRole('button', { name: '用这组' })).toHaveCount(0, { timeout: 30_000 })
  await expect(second).toHaveAttribute('aria-valuenow', '9')

  await panel.getByRole('button', { name: /关闭/ }).click()
  await expect(panel).toHaveCount(0)
  await report.getByRole('button', { name: '打开参数地图' }).click()
  await expect(land).toHaveAttribute('data-elapsed', /\d/, { timeout: 30_000 })

  // 图上再来一份：报告翻到哪份，地图就铺哪份，「用这组」也写回那份。
  const bar = page.getByRole('toolbar', { name: '脚本编辑器' })
  await bar.getByRole('button', { name: '我的脚本' }).click()
  await page.getByRole('button', { name: '新建', exact: true }).last().click()
  await page.getByRole('button', { name: /^空白策略/ }).click()
  await expect(bar.getByRole('button', { name: '我的脚本' })).not.toContainText('地图样例')
  await editor.fill(SCRIPT.replace('地图样例', '另一份'))
  await bar.getByRole('button', { name: '加到图表' }).click()
  const name = panel.locator('[data-field="map-name"]')
  await expect(name).toHaveText('另一份', { timeout: 30_000 })
  await report.getByRole('button', { name: /^地图样例/ }).click()
  await expect(name).toHaveText('地图样例')
  await expect(second).toHaveAttribute('aria-valuenow', '9')
  const before = await net.innerText()
  await second.press('ArrowUp')
  await expect(second).toHaveAttribute('aria-valuenow', '10')
  await panel.getByRole('button', { name: '用这组' }).click()
  await expect(second).toHaveAttribute('aria-valuenow', '10', { timeout: 30_000 })
  await expect(editor).toContainText('s = ta.ema(close, 8)')
  await page
    .getByRole('navigation', { name: '开着的脚本' })
    .getByRole('button', { name: '地图样例', exact: true })
    .click()
  await expect(editor).toContainText('s = ta.ema(close, 10)')

  // 写回以后自己又改回去：地图跟着代码走，不停在刚才那组。
  await editor.fill(SCRIPT.replace('close, 8', 'close, 9'))
  await bar.getByRole('button', { name: '更新图表' }).click()
  await expect(second).toHaveAttribute('aria-valuenow', '9', { timeout: 30_000 })
  await expect(net).toHaveText(before)
  await expect(panel.getByRole('button', { name: '用这组' })).toHaveCount(0)

  // 俯视切过去、右键拖回立体、透视开关可切换。
  const tools = panel.locator('.kc-map-tools')
  const topBtn = tools.getByRole('button', { name: '俯视', exact: true })
  const view3dBtn = tools.getByRole('button', { name: '立体', exact: true })
  const xrayBtn = tools.getByRole('button', { name: '透视', exact: true })
  await topBtn.click()
  await expect(topBtn).toHaveAttribute('aria-pressed', 'true')
  const stageBox = (await land.boundingBox())!
  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(stageBox.x + stageBox.width / 2 + 40, stageBox.y + stageBox.height / 2 - 12, { steps: 4 })
  await page.mouse.up({ button: 'right' })
  await expect(view3dBtn).toHaveAttribute('aria-pressed', 'true')
  await xrayBtn.click()
  await expect(xrayBtn).toHaveAttribute('aria-pressed', 'true')
  await xrayBtn.click()
  await expect(xrayBtn).toHaveAttribute('aria-pressed', 'false')

  // 无成交的格如实写「无成交」，不把 0 笔当成 0.00 的收益高原。
  await editor.fill(
    SCRIPT.replace('if ta.crossover(f, s)', 'if n < 5 and ta.crossover(f, s)').replace(
      'if ta.crossunder(f, s)',
      'if n < 5 and ta.crossunder(f, s)',
    ),
  )
  await bar.getByRole('button', { name: '更新图表' }).click()
  await expect(land).toHaveAttribute('data-elapsed', /\d/, { timeout: 30_000 })
  await first.focus()
  await first.press('ArrowRight')
  await first.press('ArrowRight')
  await first.press('ArrowRight')
  await expect(first).toHaveAttribute('aria-valuenow', '6')
  await expect(net).toHaveText('无成交')
  await expect(net).toHaveAttribute('data-empty', 'true')

  // 报告那份跑不成：地图不换成另一份。
  await editor.fill(SCRIPT.replace('n = input', 'runtime.error("停")\nn = input'))
  await bar.getByRole('button', { name: '更新图表' }).click()
  await expect(panel).toContainText('铺不出参数地图', { timeout: 30_000 })
  await expect(panel.locator('[data-field="map-net"]')).toHaveCount(0)
})

const SCRIPT_729 = `//@version=6
strategy("参数地图729对照", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 50, commission_type = strategy.commission.percent, commission_value = 0.05, slippage = 1)
fast = input.int(10, "fast")
slow = input.int(26, "slow")
f = ta.ema(close, fast)
s = ta.ema(close, slow)
if ta.crossover(f, s)
    strategy.entry("多", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("空", strategy.short)`

test('param-map-729-native-fallback', async ({ browser, rig }, testInfo) => {
  test.setTimeout(180_000)

  const runOnce = async (mode: 'native' | 'wasm') => {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } })
    const page = await context.newPage()
    await page.addInitScript(
      (endpoint) => {
        Object.assign(window, {
          katanaDesktop: {
            service: () => Promise.resolve(endpoint),
            onServiceChanged: () => () => {},
            setAppearance: () => {},
          },
        })
      },
      { url: rig.handoff.url, token: rig.handoff.token },
    )
    let sweepRequests = 0
    if (mode === 'wasm') {
      await page.route('**/research/pine-sweep', async (route) => {
        sweepRequests++
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'no_native_engine' }),
        })
      })
    } else {
      page.on('response', (res) => {
        if (res.url().includes('/research/pine-sweep') && res.status() === 200) sweepRequests++
      })
    }

    await openApp(page)
    await newFromTemplate(page, '量化研究')
    const report = page.getByRole('region', { name: /^图表脚本回测/ })
    const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
    await editor.fill(SCRIPT_729)
    const clickedAt = Date.now()
    await page
      .getByRole('toolbar', { name: '脚本编辑器' })
      .getByRole('button', { name: /^(加到|更新)图表$/ })
      .click()
    const onChart = report.locator('.kc-recap-head [data-field="net"]')
    await expect(onChart).toHaveText(/\d/, { timeout: 30_000 })

    const panel = page.getByRole('region', { name: /^参数地图/ })
    const land = panel.getByRole('application', { name: /^参数地图/ })
    await expect(land).toHaveAttribute('data-elapsed', /\d/, { timeout: 120_000 })
    const wallMs = Date.now() - clickedAt
    const elapsedMs = Number(await land.getAttribute('data-elapsed'))
    const mapNet = await panel.locator('[data-field="map-net"]').innerText()
    await expect(onChart).toHaveText(mapNet, { timeout: 15_000 })

    // 切一格验证点击后报告同步且与地图一致。
    await land.focus()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowRight')
    const movedNet = await panel.locator('[data-field="map-net"]').innerText()
    await expect(onChart).toHaveText(movedNet)

    const screenshot = await page.screenshot()
    await testInfo.attach(`param-map-729-${mode}.png`, { body: screenshot, contentType: 'image/png' })
    await context.close()
    return { elapsedMs, wallMs, mapNet, movedNet, sweepRequests }
  }

  const nativeRun = await runOnce('native')
  const wasmRun = await runOnce('wasm')

  expect(nativeRun.sweepRequests).toBeGreaterThanOrEqual(1)
  expect(wasmRun.sweepRequests).toBeGreaterThanOrEqual(1)
  expect(nativeRun.mapNet).toBe(wasmRun.mapNet)
  expect(nativeRun.movedNet).toBe(wasmRun.movedNet)
  console.log(
    `PARAM_MAP_729_TIMING native_sweep_ms=${nativeRun.elapsedMs} native_wall_ms=${nativeRun.wallMs} wasm_sweep_ms=${wasmRun.elapsedMs} wasm_wall_ms=${wasmRun.wallMs}`,
  )
})
