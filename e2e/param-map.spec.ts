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

  // 底部细时间刻度尺：平时停在「整段」，单控件管完不加按钮；左拖前半段无红虚线，右拖后半段出现红虚线，往回拖收缩，双击回整段，窄面板也不压住左下角读数。
  await expect(panel.getByRole('button', { name: '前后段' })).toHaveCount(0)
  const ruler = panel.getByRole('slider', { name: '行情时段' })
  await expect(ruler).toBeVisible()
  await expect(ruler).toHaveAttribute('aria-valuenow', '0')
  await expect(ruler).toHaveAttribute('aria-valuetext', '整段')
  await expect(panel.locator('.kc-map-tether')).toHaveCount(0)

  const rBox = (await ruler.boundingBox())!
  const midY = rBox.y + rBox.height / 2
  // 拖到左端（前半段）并松手：停在 -100，不出现红色虚线。
  await page.mouse.move(rBox.x + rBox.width / 2, midY)
  await page.mouse.down()
  await page.mouse.move(rBox.x - 4, midY, { steps: 6 })
  await page.mouse.up()
  await expect(ruler).toHaveAttribute('aria-valuenow', '-100')
  await expect(ruler).toHaveAttribute('aria-valuetext', '前半段')
  await expect(panel.locator('.kc-map-tether')).toHaveCount(0)

  // 拖到右端（后半段）并松手：停在 100，出现「前段最高」落差虚线。
  await page.mouse.move(rBox.x + 2, midY)
  await page.mouse.down()
  await page.mouse.move(rBox.x + rBox.width + 4, midY, { steps: 10 })
  await page.mouse.up()
  await expect(ruler).toHaveAttribute('aria-valuenow', '100')
  await expect(ruler).toHaveAttribute('aria-valuetext', '后半段')
  await expect(panel.locator('.kc-map-tether')).toHaveCount(1)
  await expect(panel.locator('.kc-map-drop-flag')).toContainText('前段最高')

  // 往回拖到后半段中间位置：落差虚线长度跟着缩短。
  const dropPin = panel.locator('.kc-map-pin:has(.kc-map-tether)')
  await expect
    .poll(async () =>
      Number.parseFloat(await dropPin.evaluate((el) => getComputedStyle(el).getPropertyValue('--drop-len') || '0')),
    )
    .toBeGreaterThanOrEqual(0)
  const fullLen = Number.parseFloat(
    await dropPin.evaluate((el) => getComputedStyle(el).getPropertyValue('--drop-len') || '0'),
  )
  await page.mouse.move(rBox.x + rBox.width - 2, midY)
  await page.mouse.down()
  await page.mouse.move(rBox.x + rBox.width * 0.7, midY, { steps: 6 })
  await page.mouse.up()
  const midVal = Number(await ruler.getAttribute('aria-valuenow'))
  expect(midVal).toBeGreaterThan(20)
  expect(midVal).toBeLessThan(70)
  if (fullLen > 4) {
    await expect
      .poll(async () =>
        Number.parseFloat(await dropPin.evaluate((el) => getComputedStyle(el).getPropertyValue('--drop-len') || '0')),
      )
      .toBeLessThan(fullLen)
  }

  // 双击刻度尺回到「整段」，红色虚线彻底消失。
  await ruler.dblclick({ position: { x: rBox.width * 0.7, y: rBox.height / 2 } })
  await expect(ruler).toHaveAttribute('aria-valuenow', '0')
  await expect(ruler).toHaveAttribute('aria-valuetext', '整段')
  await expect(panel.locator('.kc-map-tether')).toHaveCount(0)

  // 窄面板下，底部时间刻度尺不压住左下角读数，读数也不与右下角工具条重叠。
  const origViewport = page.viewportSize()!
  await page.setViewportSize({ width: 920, height: 640 })
  const overlaps = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number },
  ) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  await expect
    .poll(async () => {
      const pBox = await panel.boundingBox()
      const readBox = await panel.locator('.kc-map-read').boundingBox()
      const toolsBox = await tools.boundingBox()
      const timeBox = await panel.locator('.kc-map-timeline').boundingBox()
      if (!pBox || pBox.width > 920 || !readBox || !toolsBox || !timeBox) return null
      return {
        readTime: overlaps(readBox, timeBox),
        toolsTime: overlaps(toolsBox, timeBox),
        readTools: overlaps(readBox, toolsBox),
      }
    })
    .toEqual({ readTime: false, toolsTime: false, readTools: false })
  await page.setViewportSize(origViewport)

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
