// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// 工具的「原数」一栏（决策记录 0037，#660）：经本机服务的测试车道取模拟 A 股涨停池，切到原数看得到来源、数据时点与原样的表，
// 切回视图画面不变；取不到的那一条写明原因。2026-10-22（周四）15:30 北京时间，当天的池已出（asOf 15:00）；
// 2026-10-18 是周日，模拟源照真实源回「不是交易日」。显示时区默认 UTC。

const TIME = Date.UTC(2026, 9, 22, 7, 30)
const tool = {
  title: 'Limit-up',
  components: [
    { id: 'root', component: 'Column', children: ['today', 'sunday'] },
    { id: 'today', component: 'Table', rows: { call: 'query', args: { dataset: 'cn.limitUp' } } },
    {
      id: 'sunday',
      component: 'Table',
      rows: { call: 'query', args: { dataset: 'cn.limitDown', params: { date: '2026-10-18' } } },
    },
  ],
}

test('analysis-raw-data', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 640,
    height: 420,
    time: TIME,
    // 「原数」的开关在面板工具条上（#782），测试台默认不画工具条。
    toolbar: true,
    settings: { definition: JSON.stringify(tool) },
  })
  const view = page.locator('.kc-an-view')
  await expect(view.locator('.kc-an-table tbody tr')).not.toHaveCount(0)
  await page.evaluate(() => window.panelHarness.settle())
  // 视图一栏是 display: contents，没有自己的框：截整个面板（工具条上的开关两次都是没按下）。
  const pane = page.locator('#pane')
  const before = await pane.screenshot({ path: test.info().outputPath('view.png') })

  await page.getByRole('button', { name: '原数' }).click()
  await expect(view).toBeHidden()
  const today = page.getByRole('region', { name: 'Limit-up pool · cn.limitUp' })
  await expect(today.locator('dt')).toHaveText(['来源', '数据时点', '拿得到的时刻', '参数'])
  await expect(today.locator('dd').nth(0)).toHaveText('sim')
  await expect(today.locator('dd').nth(1)).toHaveText('2026-10-22 07:00:00')
  await expect(today.locator('.kc-an-raw-table tbody tr')).not.toHaveCount(0)
  // 原样的值：涨跌幅是百分数（10），不是视图里换成的小数。
  await expect(today.locator('.kc-an-raw-table thead th')).toContainText(['Change (%)'])
  const sunday = page.getByRole('region', { name: /cn\.limitDown/ })
  await expect(sunday.getByRole('status')).toHaveText('取不到：2026-10-18 不是交易日，60 秒后重试')
  await expect(page.locator('.kc-an-raw-bindings li')).toHaveCount(2)
  await page.screenshot({ path: test.info().outputPath('raw.png') })

  // 工具条上的「原数」是个开关：再按一次回到视图。
  await page.getByRole('button', { name: '原数' }).click()
  await expect(view).toBeVisible()
  // 鼠标挪开、焦点放掉：开关上的悬停底色与焦点环不算画面的一部分，比的是视图本身回没回来。
  await page.mouse.move(0, 0)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // 切换钮的底块滑回去要几帧，等它停下再比。
  await expect(async () => expect(Buffer.compare(await pane.screenshot(), before)).toBe(0)).toPass()
})
