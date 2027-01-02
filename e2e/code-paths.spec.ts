// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'

// 代码里点一个数，图上散开它的每一条走法：指哪条，代码旁边的新数和报告跟着换；Esc 放回原样；点下去写进代码。

const SCRIPT = `//@version=6
strategy("走法样例", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 1)
f = ta.ema(close, 3)
s = ta.ema(close, 8)
if ta.crossover(f, s)
    strategy.entry("多", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("空", strategy.short)`

test('code-paths', async ({ page, rig: _rig }) => {
  test.setTimeout(120_000)
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(SCRIPT)
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  const net = report.locator('.kc-recap-head [data-field="net"]')
  await expect(net).toHaveText(/\d/, { timeout: 30_000 })
  // 数字是滚出来的，等它停稳再记。
  const settled = async () => {
    let last = ''
    await expect
      .poll(async () => last === (last = await net.innerText()), { intervals: [400], timeout: 20_000 })
      .toBe(true)
    return last
  }
  const home = await settled()

  const slow = editor.locator('.kc-knob', { hasText: /^8$/ })
  const next = editor.locator('.kc-tuning-next')
  const canvas = page.locator('.kc-chart canvas').first()
  const box = (await canvas.boundingBox())!
  // 从上往下找 9 以上的走法：这段行情里 7 和 8 的结果一样。
  const point = () =>
    expect(async () => {
      for (let part = 0.05; part < 0.95; part += 0.02) {
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * part)
        if ((await next.count()) && Number(await next.innerText()) > 8) return
      }
      throw new Error('还没有 9 以上的走法')
    }).toPass({ timeout: 30_000 })

  await slow.click()
  await point()
  expect(await settled()).not.toBe(home)
  await page.keyboard.press('Escape')
  await expect(next).toHaveCount(0)
  await expect(net).toHaveText(home)

  await slow.click()
  await point()
  const value = await next.innerText()
  await page.mouse.down()
  await page.mouse.up()
  await expect(editor).toContainText(`s = ta.ema(close, ${value})`)
  await expect(editor).toContainText('f = ta.ema(close, 3)')
})
