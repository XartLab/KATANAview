// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate, toOneMinute } from './new-from-template'

test('图表回测后开户运行，模拟成交后手动停止', { tag: '@feature:图表策略放到模拟户跑' }, async ({ page, rig }) => {
  test.setTimeout(210_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1680, height: 950 })
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  await toOneMinute(page)
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /回测时间序列动量|并回测/ }).click()
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(report.locator('[data-metric="finalEquity"]')).toBeVisible({ timeout: 60_000 })
  // browser-practice-allow brittle-locator: 这里的 // 是 Pine 的版本注释，不是 XPath
  await page.getByRole('textbox', { name: 'Pine 脚本' }).fill(`//@version=6
strategy("收盘验证",overlay=true)
if barstate.islast
    strategy.order("paper",strategy.long,comment="收盘买入")`)
  await page
    .getByRole('toolbar', { name: '脚本编辑器' })
    .getByRole('button', { name: /^(加到|更新)图表$/ })
    .click()
  await expect(report.locator('.kc-tester-tabs').getByRole('button', { pressed: true })).toContainText('收盘验证')
  await report.getByRole('button', { name: '放到模拟户跑' }).click()
  await page.getByRole('button', { name: '开户', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '放到模拟户跑' })
  await dialog.getByLabel('每次数量').fill('0.01')
  await dialog.getByRole('spinbutton', { name: '单日最多亏多少' }).fill('100')
  await dialog.getByRole('button', { name: '确认启动' }).click()
  const instances = page.getByRole('region', { name: '模拟户策略' })
  await expect(instances).toContainText('收盘验证', { timeout: 20_000 })
  await expect(instances).toContainText('运行中')
  let id = 0
  const timer = setInterval(() => {
    const instId = 'BTC-USDT-SWAP'
    const time = Math.floor(Date.now() / 60000) * 60000
    rig.fake.push('candle1m', instId, {
      data: [
        [String(time - 60000), '60000', '60001', '59999', '60000', '10', '10', '10', '1'],
        [String(time), '60000', '60001', '59999', '60000', '10', '10', '10', '0'],
      ],
    })
    rig.fake.push('trades', instId, {
      data: [{ instId, tradeId: String(++id), px: '60000', sz: '1', side: 'buy', ts: String(Date.now()) }],
    })
  }, 200)
  try {
    await expect(instances).toContainText('收盘买入', { timeout: 90_000 })
    await expect(instances).toContainText(/-0\.\d*[1-9]/)
    await page.screenshot({ path: test.info().outputPath('running.png') })
    await instances.getByRole('button', { name: '停止' }).click()
    await page.getByRole('dialog', { name: '停止实例' }).getByRole('button', { name: '停止', exact: true }).click()
    await expect(instances).toContainText('已手动停止')
    await page.screenshot({ path: test.info().outputPath('stopped.png') })
    expect(errors).toEqual([])
  } finally {
    clearInterval(timer)
  }
})

test(
  '启动前看得到可能的未来，收紧上限停机的变多，上线后接着同一张图走',
  { tag: '@feature:图表策略放到模拟户跑' },
  async ({ page, rig: _rig }) => {
    test.setTimeout(150_000)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize({ width: 1680, height: 950 })
    await openApp(page)
    await newFromTemplate(page, '量化研究')
    await toOneMinute(page)
    // browser-practice-allow brittle-locator: 这里的 // 是 Pine 的版本注释，不是 XPath
    await page.getByRole('textbox', { name: 'Pine 脚本' }).fill(`//@version=6
strategy("来回做",overlay=true,default_qty_type=strategy.fixed,default_qty_value=0.5)
if bar_index % 20 == 0
    strategy.entry("多",strategy.long)
if bar_index % 20 == 10
    strategy.entry("空",strategy.short)`)
    await page
      .getByRole('toolbar', { name: '脚本编辑器' })
      .getByRole('button', { name: /^(加到|更新)图表$/ })
      .click()
    const report = page.getByRole('region', { name: /^图表脚本回测/ })
    await report.getByRole('button', { name: '放到模拟户跑' }).click({ timeout: 60_000 })
    await page.getByRole('button', { name: '开户', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '放到模拟户跑' })
    const stopped = async () =>
      Number(/(\d+) 种会/.exec(await dialog.locator('[data-odds="stopped"]').innerText())?.[1])
    // 数量和上限不用自己想：照回测填好。
    await expect(dialog.getByLabel('每次数量')).toHaveValue('0.5')
    const before = await stopped()
    const line = dialog.getByRole('slider', { name: '单日最多亏多少' })
    const limit = Number(await line.getAttribute('aria-valuenow'))
    expect(limit).toBeGreaterThan(0)
    const box = (await line.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y - 40, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => Number(await line.getAttribute('aria-valuenow'))).toBeLessThan(limit)
    expect(await stopped()).toBeGreaterThan(before)
    await page.screenshot({ path: test.info().outputPath('tight.png') })
    await dialog.getByRole('button', { name: '确认启动' }).click()
    const instances = page.getByRole('region', { name: '模拟户策略' })
    await expect(instances.locator('.kc-ins-track')).toContainText('来回做', { timeout: 20_000 })
    await expect(instances.getByRole('img', { name: /^上线以来/ })).toBeVisible()
    await expect(instances.getByRole('meter', { name: '今天的亏损上限用了多少' })).toBeVisible()
    expect(errors).toEqual([])
  },
)
