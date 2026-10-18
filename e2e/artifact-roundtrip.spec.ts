import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 受控导航超时采证：只验证内建失败产物，不是历史 analysis-empty 故障复现，不进入最终门禁。
test('timeout-evidence-canary: 受控导航超时', async ({ page }) => {
  await test.step('未连接时不显示行情数字', async () => {
    await openPanel(page, { kind: 'analysis', symbol: SIM1, connect: false })
    await expect(page.getByRole('status')).toContainText('没有行情')
    await expect(page.locator('.kc-an')).toHaveCount(0)
  })
  await test.step('未选择品种时提示选择品种', async () => {
    await openPanel(page, { kind: 'analysis', symbol: null })
    await expect(page.getByRole('status')).toContainText('选择一个品种看「收益与波动」')
  })

  // 前两段已真实通过；只让第三段主框架的 watchlist-risk HTML 导航保持未处理。
  await page.route(
    (url) =>
      url.pathname === '/panel.html' &&
      url.searchParams.get('kind') === 'analysis' &&
      JSON.parse(url.searchParams.get('settings') ?? '{}').tool === 'watchlist-risk',
    async (route) => {
      if (route.request().isNavigationRequest() && route.request().frame() === page.mainFrame()) {
        // 故意不调用 continue / fulfill / abort，让原 goto 耗尽默认 30 秒测试总预算。
        return
      }
      await route.continue()
    },
  )

  await test.step('空自选列表显示空态', async () => {
    await openPanel(page, {
      kind: 'analysis',
      symbol: null,
      settings: { tool: 'watchlist-risk' },
      watchlists: [{ id: 'w-main', name: '主力', items: [], sort: null }],
    })
    await expect(page.getByRole('status')).toContainText('自选列表「主力」里还没有品种')
  })
})
