// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'
import { openSettingsTab } from './support'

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
  await settled()
  await expect(net).not.toHaveText(home)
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

// 开着「图上点击下单」时，同一下点击不能既挑走法又下单。
test('code-paths-no-order', async ({ page, rig: _rig }) => {
  test.setTimeout(120_000)
  await openApp(page, '/', { firstScreen: true })
  await page
    .getByRole('region', { name: /^下单(?:面板|（窗格)/ })
    .getByRole('button', { name: '开本机模拟账户' })
    .click()
  await page
    .getByRole('region', { name: '模拟盘', exact: true })
    .getByRole('button', { name: '开户', exact: true })
    .click()
  await newFromTemplate(page, '量化研究')
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill(SCRIPT)
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  const slow = editor.locator('.kc-knob', { hasText: /^8$/ })
  await expect(slow).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: '设置', exact: true }).first().click()
  await openSettingsTab(page, '交易')
  await page.getByRole('switch', { name: '图上点击下单' }).click()
  await page.keyboard.press('Escape')

  const canvas = page.locator('.kc-chart canvas').first()
  const box = (await canvas.boundingBox())!
  const order = page.getByText(/^左键 (买入|卖出)/)
  const next = editor.locator('.kc-tuning-next')
  const sweep = async (done: () => Promise<boolean>) =>
    expect(async () => {
      for (let part = 0.05; part < 0.95; part += 0.02) {
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * part)
        if (await done()) return
      }
      throw new Error('没指到')
    }).toPass({ timeout: 30_000 })
  // 先证明点图真的会下单，下面的「不下单」才算数。
  await sweep(async () => (await order.count()) === 1)

  await slow.click()
  await sweep(async () => (await next.count()) === 1)
  await expect(order).toHaveCount(0)
  const value = await next.innerText()
  await page.mouse.down()
  await page.mouse.up()
  await expect(editor).toContainText(`s = ta.ema(close, ${value})`)
  // 原地多点的几下也不能算成下单。点两下：头一下常因按下和松开的价差一点被取消，测不出。
  for (let i = 0; i < 2; i++) {
    await page.mouse.down()
    await page.mouse.up()
  }

  // 光标挪开就又能点图下单：这一张是对照。
  await sweep(async () => (await order.count()) === 1)
  const price = (await order.innerText()).match(/[\d.]+$/)![0]
  await page.mouse.down()
  await page.mouse.up()
  await page.getByRole('tab', { name: /^工作区 1/ }).click()
  const account = page.getByRole('region', { name: /^账户（窗格/ })
  await account.getByRole('tab', { name: /委托/ }).first().click()
  const rows = account.getByRole('row').filter({ hasText: 'BTCUSDT' })
  // 先等对照那张出现再数：双击要是下过单，只会比它早到。
  await expect(rows.filter({ hasText: price })).toHaveCount(1)
  await expect(rows).toHaveCount(1)
})
