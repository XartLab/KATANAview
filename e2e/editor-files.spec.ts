// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate, toOneMinute } from './new-from-template'

// 脚本编辑器照 TradingView 的一整圈：每次放到图上留一版，几版在同一段行情里的盈亏能直接比，能恢复；
// 日志点回代码那一行；从起点新建；几个脚本同时开着来回切、能关；整段复制给 AI。

const script = (fast: number) => `//@version=6
strategy("版本样例", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 100)
f = ta.ema(close, ${fast})
slow = input.int(9, "慢线", minval = 2)
s = ta.ema(close, slow)
if ta.crossover(f, s)
    strategy.entry("多", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("空", strategy.short)
if barstate.islast
    log.warning("最后一根")`

test('历史版本、日志、标签、起点、复制给 AI', async ({ page, rig: _rig }) => {
  test.setTimeout(120_000)
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  await toOneMinute(page)
  // 没显卡的机器画参数地形要占满处理器，这条用不到它。
  await page
    .getByRole('region', { name: /^参数地图/ })
    .getByRole('button', { name: '关闭', exact: true })
    .click()
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  const net = report.locator('.kc-recap-head [data-field="net"]')
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  const bar = page.getByRole('toolbar', { name: '脚本编辑器' })
  const name = bar.getByRole('button', { name: '我的脚本' })
  const put = async (fast: number) => {
    await editor.fill(script(fast))
    await bar.getByRole('button', { name: /^(加到|更新)图表$/ }).click()
  }
  /** 大数字会滚上去，连着两次一样才算停稳。 */
  const settled = async () => {
    let last = ''
    await expect
      .poll(
        async () => {
          const now = await net.innerText()
          const same = now === last && /\d/.test(now)
          last = now
          return same
        },
        { intervals: [400], timeout: 30_000 },
      )
      .toBe(true)
    return last
  }
  await put(3)
  await expect(net).toHaveText(/\d/, { timeout: 30_000 })
  const standard = await settled()
  // 改过的参数也算进去：后面每一版都按图上这一组跑。
  await report.getByRole('button', { name: '策略设置' }).click()
  const settings = page.getByRole('dialog')
  await settings.getByLabel('慢线', { exact: true }).fill('14')
  await settings.getByLabel('慢线', { exact: true }).press('Enter')
  await page.keyboard.press('Escape')
  await expect(net).not.toHaveText(standard, { timeout: 30_000 })
  const first = await settled()
  await put(5)
  await expect(net).not.toHaveText(first, { timeout: 30_000 })
  const second = await settled()

  await page.getByRole('button', { name: '控制台', exact: true }).click()
  await expect(page.getByRole('list', { name: '控制台' })).toContainText('已更新')
  await page.getByRole('button', { name: '日志', exact: true }).click()
  await page.getByRole('list', { name: '脚本日志' }).getByRole('button', { name: '最后一根' }).click()
  await expect(page.locator('.kc-editor-status')).toContainText('第 11 行')

  await name.click()
  await page.getByRole('button', { name: '历史版本', exact: true }).click()
  const past = page.getByRole('region', { name: '历史版本' })
  // 名单上的数跟当时报告上的一字不差。
  const older = past.getByRole('button').filter({ hasText: first })
  await expect(past.getByRole('button').filter({ hasText: second })).toHaveCount(1, { timeout: 30_000 })
  await expect(older).toHaveCount(1, { timeout: 30_000 })
  await older.click()
  await expect(past.getByRole('textbox', { name: '从这一版改到现在' })).toContainText('f = ta.ema(close, 3)')
  await past.getByRole('button', { name: '恢复这一版' }).click()
  await expect(editor).toContainText('f = ta.ema(close, 3)')

  await name.click()
  await page.getByRole('button', { name: '新建', exact: true }).last().click()
  await page.getByRole('button', { name: /^通道突破策略/ }).click()
  await expect(name).toContainText('通道突破策略')
  const tabs = page.getByRole('navigation', { name: '开着的脚本' })
  await tabs.getByRole('button', { name: '版本样例', exact: true }).click()
  await expect(editor).toContainText('f = ta.ema(close, 3)')
  await tabs.getByRole('button', { name: '关掉 通道突破策略' }).click()
  await expect(tabs).toHaveCount(0)

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await editor.click({ button: 'right', position: { x: 40, y: 12 } })
  await page.getByRole('menuitem', { name: '复制给 AI' }).click()
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/净盈亏[\s\S]+```pine\s+\/\/@version=6/)
})
