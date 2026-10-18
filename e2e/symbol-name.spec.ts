import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

for (const symbol of [null, SIM1]) {
  test(`品种按钮名称包含可见状态与代码（${symbol ?? '未选择'}）`, async ({ page }) => {
    await openPanel(page, {
      kind: 'smartTape',
      symbol,
      connect: false,
      toolbar: true,
      search: true,
      width: 1000,
      height: 600,
    })
    await page.setViewportSize({ width: 1100, height: 700 })
    const trigger = page.locator('.kc-symbol-block')
    const venue = trigger.locator('.kc-symbol-block-venue')
    const code = trigger.locator('.kc-symbol-block-code')
    await expect(venue).toBeVisible()
    await expect(code).toBeVisible()
    await expect(venue).toHaveText(symbol ? '模拟' : '未连接')
    await expect(code).toHaveText(symbol ? 'SIM1USDT.P' : '选择品种')
    await expect(trigger).toHaveAccessibleName(symbol ? /模拟.*SIM1USDT\.P/ : /未连接.*选择品种/)
    if (symbol) await trigger.click()
    else await trigger.press('Enter')
    await expect(page.locator('.kc-ss')).toBeVisible()
  })
}
