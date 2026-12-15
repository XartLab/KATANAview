// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 自选的「财务」一组列（#2851，TSP C07 / W06）：模拟源的六只 A 股（packages/market/src/sim/cn-financials.ts）加一只加密货币。
// 605990 的 2026 三季报 10-27 公告，按公告日对齐要到 10-28 才算进来；689990 一直亏损（PE 写「亏损」）；920999 只有 2026 中报（PE 拼不齐四季）。
// 走一遍：格里的数与空值 → 同比跟涨跌配色走 → 悬停卡写报告期与公告日 → 键盘 I 打开、← → 换列 → 按 PE 排序空的在最后 → 拨回公告当天看不见三季报。

const at = (text: string) => Date.parse(`${text}+08:00`)
const REFS = ['605990.XSHG', '689990.XSHG', '920999.BJSE', '004997.XSHE', 'SIM1USDT-PERP.SIM']
const FIN = [
  'eps',
  'bps',
  'roe',
  'peTtm',
  'pb',
  'grossMargin',
  'netMargin',
  'revenueYoy',
  'netIncomeParentYoy',
  'debtRatio',
]

const grid = (page: Page) => page.getByRole('grid')
const row = (page: Page, code: string) => grid(page).getByRole('row').filter({ hasText: code })
const cell = (page: Page, code: string, column: string) => row(page, code).locator(`[data-fin="${column}"]`)
const card = (page: Page) => page.getByTestId('wl-fin-card')
const sorted = (items: readonly (string | null)[]) => [...items].sort((a, b) => String(a).localeCompare(String(b)))

test('自选财务列：按公告日对齐、亏损写字、悬停与键盘看出处、空值排最后、跟涨跌配色', async ({ page }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    width: 1500,
    height: 520,
    time: at('2026-10-28T10:00:00'),
    watchlists: [{ id: 'fin', name: '财务', items: REFS.map((ref) => ({ type: 'symbol', ref })), sort: null }],
    settings: { list: 'fin' },
    columns: [
      { id: 'symbol', visible: true, width: 180 },
      { id: 'price', visible: true, width: 110 },
      ...FIN.map((id) => ({ id, visible: true, width: 80 })),
    ],
  })

  // 格里的数：位数按列固定、右对齐；亏损写「亏损」；不是 A 股的是「—」。
  await expect(cell(page, '605990', 'peTtm')).toHaveText(/^\d+\.\d{2}$/, { timeout: 20_000 })
  await expect(cell(page, '605990', 'eps')).toHaveText(/^\d+\.\d{3}$/)
  await expect(cell(page, '605990', 'roe')).toHaveText(/^\d+\.\d{2}%$/)
  await expect(cell(page, '689990', 'peTtm')).toHaveText('亏损')
  await expect(cell(page, '920999', 'peTtm')).toHaveText('—')
  await expect(cell(page, 'SIM1USDT', 'pb')).toHaveText('—')
  // 右对齐：数的右沿贴着格的右沿（只隔格的内边距），左边留空。
  const gap = await cell(page, '605990', 'pb').evaluate((el) => {
    const outer = el.getBoundingClientRect()
    const inner = el.querySelector('.kc-wl-value')!.getBoundingClientRect()
    return { right: outer.right - inner.right, left: inner.left - outer.left }
  })
  expect(gap.right).toBeLessThan(12)
  expect(gap.left).toBeGreaterThan(gap.right)

  // 同比跟涨跌配色：默认绿涨红跌，换成红涨绿跌后同一格的颜色跟着换；毛利率不上色。
  const yoy = cell(page, '605990', 'revenueYoy')
  await expect(yoy).toHaveText(/^\+\d+\.\d{2}%$/)
  const colorOf = (column: string) =>
    cell(page, '605990', column).evaluate((el) => getComputedStyle(el.querySelector('.kc-wl-value')!).color)
  const upIntl = await colorOf('revenueYoy')
  const plain = await colorOf('grossMargin')
  expect(upIntl).not.toBe(plain)
  await page.evaluate(() => (document.documentElement.dataset.updown = 'cn'))
  await expect.poll(() => colorOf('revenueYoy')).not.toBe(upIntl)
  expect(await colorOf('grossMargin')).toBe(plain)

  // 悬停卡：报告期、公告日（10-27 公告的三季报），PE 写近四季怎么拼。
  await cell(page, '605990', 'peTtm').hover()
  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText('2026 三季报（2026-09-30）')
  await expect(card(page)).toContainText('2026-10-27（次一交易日起算进来）')
  await expect(card(page)).toContainText('近四季归母净利')
  // 卡不透字：入场动效走完后整张卡不透明、底色是实色（审查发现截图里卡下的数透出来）。
  // Graphite 主题下弹层默认是玻璃（半透明 + 模糊）：这张卡要盖过它用实色。
  await page.evaluate(() => (document.documentElement.dataset.theme = 'graphite'))
  const look = await card(page).evaluate(async (el) => {
    const fade = Math.max(
      0,
      ...el.getAnimations().map((animation) => Number(animation.effect?.getComputedTiming().duration ?? 0)),
    )
    await Promise.all(el.getAnimations().map((animation) => animation.finished))
    const style = getComputedStyle(el)
    return { opacity: style.opacity, background: style.backgroundColor, blur: style.backdropFilter, fade }
  })
  // 半透明的时间要短：入场不超过 200ms（悬停档 120ms），不然开卡后好一阵下面的数透上来。
  expect(look.fade).toBeLessThanOrEqual(200)
  expect(look.opacity).toBe('1')
  expect(look.background).toMatch(/^rgb\(/)
  expect(look.blur).toBe('none')
  const box = (await card(page).boundingBox())!
  expect(box.width).toBeGreaterThan(200)
  expect(box.height).toBeGreaterThan(100)
  await cell(page, '920999', 'peTtm').hover()
  await expect(card(page)).toContainText('拼不齐近四个季度')
  await cell(page, 'SIM1USDT', 'eps').hover()
  await expect(card(page)).toContainText('这只不是 A 股')
  await page.mouse.move(2, 2)
  await expect(card(page)).toHaveCount(0)

  // 键盘：选中一行，I 打开第一列的卡，→ 换到下一列，Esc 关。
  await row(page, '689990').locator('.kc-wl-symbol').click()
  await page.mouse.move(2, 2)
  await grid(page).focus()
  await page.keyboard.press('i')
  await expect(card(page)).toContainText('EPS')
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowRight')
  await expect(card(page)).toContainText('市盈率 PE(TTM)')
  await expect(card(page)).toContainText('亏损时不写市盈率')
  await expect(grid(page)).toHaveAttribute('aria-describedby', /.+/)
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)

  // 按 PE 排序：从大到小，空的（亏损、拼不齐、不是 A 股）都在最后；再点一下从小到大，空的仍在最后。
  const header = grid(page).getByRole('columnheader', { name: 'PE(TTM)' }).getByRole('button')
  const order = () =>
    grid(page)
      .getByRole('row')
      .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-ref')).filter(Boolean))
  await header.click()
  const descending = await order()
  expect(sorted(descending.slice(0, 2))).toEqual(['004997.XSHE', '605990.XSHG'])
  expect(sorted(descending.slice(2))).toEqual(['689990.XSHG', '920999.BJSE', 'SIM1USDT-PERP.SIM'])
  await header.click()
  expect(sorted((await order()).slice(2))).toEqual(['689990.XSHG', '920999.BJSE', 'SIM1USDT-PERP.SIM'])

  // 拨回公告当天：三季报在服务的表里，但还没生效，报告期回到中报。
  await setTime(page, at('2026-10-27T20:00:00'))
  await cell(page, '605990', 'eps').hover()
  await expect(card(page)).toContainText('2026 中报（2026-06-30）', { timeout: 20_000 })
  expect(errors).toEqual([])
})
