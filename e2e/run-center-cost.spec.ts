// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'

// 运行中心「成交与成本」：一句结论 → 共花多少、合多少基点、占毛盈亏几成 → 按场所、方向、订单大小分批、最贵的在前
// → 点一批看订单 → 点一单看基准价、取价时刻、报价多旧和各笔成交 → 点一笔回到「图上那一刻」。
// 成交是测试页里写死的一批（e2e/harness/run-cost.tsx），三种窗口各走一遍；文字与数字都不许被裁。
const SIZES = [
  { name: 'wide', query: 'w=1500', viewport: { width: 1600, height: 900 } },
  { name: 'narrow', query: 'w=460', viewport: { width: 640, height: 900 } },
  { name: 'short', query: 'w=460&h=300', viewport: { width: 640, height: 420 } },
]

const shot = (page: Page, name: string) =>
  process.env.SHOTS
    ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' })
    : Promise.resolve()

for (const size of SIZES) {
  test(`run-center-cost：${size.name} 窗口，从结论点到一笔成交`, async ({ page }) => {
    await page.setViewportSize(size.viewport)
    await page.goto(`/run-cost.html?${size.query}`)
    const pane = page.getByTestId('run-cost-story')

    // C003 还有 ETH 费用。没有对应汇率时，漏掉这笔就会虚报总成本和排名。
    await expect(pane.getByRole('status').first()).toHaveText('异币费用未折算，暂不比较损耗')
    await expect(pane.getByText(/异币手续费 0\.00001 ETH 单列/)).toBeVisible()
    await expect(pane.getByText('70.00 USDT')).toHaveCount(0)
    await expect(pane.getByText('2.9%')).toHaveCount(0)
    await expect(pane.getByText(/多付最多/)).toHaveCount(0)
    await shot(page, `cost-${size.name}-mixed-fees`)

    // 同样的成交，改为场所只收计价币手续费，才有完整的金额和可比较的批次。
    await page.goto(`/run-cost.html?${size.query}&fees=quote`)
    // 第一行就是结论，用人话；数字是 8 单里 6 笔卖单的合计
    await expect(pane.getByRole('status').first()).toHaveText(
      '多付最多的是 OKX 卖单、订单 1万–10万 USDT 的那批，平均 +8.4 基点',
    )
    await expect(pane.getByText('70.00 USDT')).toBeVisible()
    await expect(pane.getByText('占毛盈亏')).toBeVisible()
    await expect(pane.getByText('2.9%')).toBeVisible()
    // 缺基准、缺规格都写数和原因，不猜；基准类型分开统计
    await expect(pane.getByText('14/16 笔能算 · 缺基准价 1 · 缺合约规格 1')).toBeVisible()
    await expect(pane.getByRole('button', { name: /^最新成交价 · USDT · 2/ })).toBeVisible()
    await shot(page, `cost-${size.name}-1-overview`)

    // 最贵的批次排第一，不够 5 笔的标「样本少」
    const rows = pane.getByRole('group', { name: '同类订单成本' }).getByRole('button')
    await expect(rows.first()).toContainText('OKX · 卖单')
    await expect(rows.nth(1)).toContainText('样本少')

    await rows.first().click()
    await expect(pane.getByRole('group', { name: '这一批的订单' }).getByRole('button')).toHaveCount(3)
    await shot(page, `cost-${size.name}-2-orders`)

    await pane.getByRole('button', { name: /C002/ }).click()
    await expect(pane.getByText('基准价 3010（下单时中间价）')).toBeVisible()
    await expect(pane.getByText(/取价时报价已有 38 毫秒/)).toBeVisible()
    await shot(page, `cost-${size.name}-3-order`)

    await pane
      .getByRole('button', { name: /^在图上看这一刻/ })
      .first()
      .click()
    await expect(page.getByTestId('located')).toContainText('成交 C002-0')

    // 返回两层，再换一种分法：去掉订单大小，时段加进来
    await pane.getByRole('button', { name: /^返回/ }).click()
    await pane.getByRole('button', { name: /^返回/ }).click()
    await pane.getByRole('button', { name: '订单大小' }).click()
    await pane.getByRole('button', { name: '时段' }).click()
    await expect(rows.first()).toContainText('点')

    // 没有被裁掉的文字
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll('.kc-cost *')]
        .filter(
          (el) =>
            el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible',
        )
        .map((el) => el.textContent?.slice(0, 30)),
    )
    expect(clipped).toEqual([])
  })
}

test('run-center-cost：快照被截断写「只含已知成交」，成交明细一键切过去', async ({ page }) => {
  await page.goto('/run-cost.html?w=460&truncated=1')
  const pane = page.getByTestId('run-cost-story')
  await expect(pane.getByText(/只含已知成交/)).toBeVisible()
  await pane.getByRole('button', { name: '成交明细' }).first().click()
  await expect(pane.getByText('成交明细（真应用里是逐笔成交表）')).toBeVisible()
})
