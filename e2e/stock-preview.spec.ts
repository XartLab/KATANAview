// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { FIXED_TIME, openPanel } from './support'

// 个股预览（#2985，对齐表 TSP W16）：自选里放六只模拟 A 股（测试车道的模拟行情，固定在 2026-10-08 北京时间 11:00），
// 双击第二行打开预览：头上写「2 / 6 · 列表名」，内容是这一只；按 → 与 J 翻到第三、第四只，序号变了、看得见的那只换了（代码、名字与现价）；
// Esc 关掉以后自选的选中行停在最后看的那只（第四只）。再从键盘（空格）打开，回车在联动组里打开：自选自己的品种换到这只。
const REFS = ['605990.XSHG', '004998.XSHE', '309790.XSHE', '689990.XSHG', '920999.BJSE', '004997.XSHE']
const LIST = '我的 A 股'

test('自选里双击打开个股预览，翻页换内容与序号，Esc 关掉后来源行选中最后看的那只（#2985）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, {
    kind: 'watchlist',
    symbol: REFS[0],
    group: 'A',
    width: 760,
    height: 520,
    time: FIXED_TIME,
    watchlists: [{ id: 'w-a', name: LIST, items: REFS.map((ref) => ({ type: 'symbol', ref })), sort: null }],
    settings: { list: 'w-a' },
    peer: { kind: 'chart', symbol: REFS[0], settings: {} },
  })
  await page.setViewportSize({ width: 1600, height: 900 })
  const row = (ref: string) => page.locator(`.kc-wl-row[data-ref="${ref}"]`)
  const preview = page.getByTestId('stock-preview')
  const position = preview.getByTestId('pv-position')
  // 看得见的那一只（前后各一只也挂着预取，藏起来不算）。
  const shown = preview.locator('.kc-pv-pane:not([data-hidden])')
  const code = shown.getByTestId('pv-code')
  const price = shown.getByTestId('pv-price')

  await test.step('1. 双击第二行：预览打开，写「2 / 6 · 我的 A 股」，内容是第二只（有代码、有现价、分时画出来了）', async () => {
    await expect(row(REFS[1])).toBeVisible({ timeout: 30_000 })
    await row(REFS[1]).dblclick()
    await expect(preview).toBeVisible()
    await expect(position).toHaveText(`2 / 6·${LIST}`)
    await expect(code).toHaveText('004998')
    await expect(price).not.toHaveText('—', { timeout: 30_000 })
    await expect(shown.locator('.kc-pv-intraday polyline.kc-pv-line')).toBeVisible({ timeout: 30_000 })
    // 预览是真浮在上面的：有面积、在视口里。
    const box = (await preview.boundingBox())!
    expect(box.width).toBeGreaterThan(600)
    expect(box.height).toBeGreaterThan(400)
  })

  await test.step('2. 按 →：第三只，序号与看得见的内容都换了；再按 J：第四只', async () => {
    const before = {
      code: await code.textContent(),
      price: await price.textContent(),
      name: await shown.getByTestId('pv-name').textContent(),
    }
    await page.keyboard.press('ArrowRight')
    await expect(position).toHaveText(`3 / 6·${LIST}`)
    await expect(code).toHaveText('309790')
    await expect(code).not.toHaveText(before.code ?? '')
    await expect(shown.getByTestId('pv-name')).not.toHaveText(before.name ?? '')
    await expect(price).not.toHaveText(before.price ?? '')
    // 只有一只看得见：翻过去的那只藏起来了（预取的不出现在画面上）。
    await expect(preview.locator('.kc-pv-pane:not([data-hidden])')).toHaveCount(1)
    await page.keyboard.press('j')
    await expect(position).toHaveText(`4 / 6·${LIST}`)
    await expect(code).toHaveText('689990')
  })

  await test.step('3. Esc：预览关掉，自选里选中的是最后看的那只（第四只），不是双击的那只', async () => {
    await page.keyboard.press('Escape')
    await expect(preview).toBeHidden()
    await expect(row(REFS[3])).toHaveAttribute('aria-selected', 'true')
    await expect(row(REFS[1])).toHaveAttribute('aria-selected', 'false')
    await expect(row(REFS[3])).toBeInViewport()
  })

  await test.step('4. 空格在键盘所在的行上打开，回车在联动图表里打开：来源面板换到这只，预览关掉', async () => {
    await page.locator('.kc-wl-grid').focus()
    await page.keyboard.press('Space')
    await expect(position).toHaveText(`4 / 6·${LIST}`)
    await page.keyboard.press('Enter')
    await expect(preview).toBeHidden()
    // 回车走 panelAction 换来源面板（自选）的品种：那一行标成打开着的。同组的图表跟着换是控制器的联动（测试台的 panelAction
    // 只改这一张面板，不联动），在真实应用里点过，截图在 PR 里。
    await expect(row(REFS[3])).toHaveClass(/is-opened/)
  })
  expect(errors).toEqual([])
})

// 行情明细的键盘入口（#2986 评审）：方向键挑一行后焦点留在表格容器上，当前行由 aria-activedescendant 指着；
// 这时按空格要打开那一行的预览（不是只认点在行上的事件）。
test('行情明细：方向键挑一行再按空格，打开的是键盘所在那一行的预览（#2985）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 900,
    height: 620,
    time: Date.parse('2026-09-30T20:00:00+08:00'),
    settings: { tool: 'cn-quotes' },
  })
  await page.setViewportSize({ width: 1600, height: 900 })
  const grid = page.locator('.kc-an-grid [role=grid]').first()
  const rows = page.locator('.kc-an-grid .k-grid-row[data-symbol]')
  await expect(rows.nth(2)).toBeVisible({ timeout: 30_000 })
  await grid.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const cursor = await grid.getAttribute('aria-activedescendant')
  expect(cursor).toBeTruthy()
  const symbol = await page.locator(`[id="${cursor}"]`).getAttribute('data-symbol')
  expect(symbol).toBeTruthy()
  await page.keyboard.press('Space')
  const preview = page.getByTestId('stock-preview')
  await expect(preview).toBeVisible()
  await expect(preview.locator('.kc-pv-pane:not([data-hidden])')).toHaveAttribute('data-symbol', symbol!)
  await expect(preview.getByTestId('pv-position')).toContainText('行情明细')
  // 翻到下一只再关掉：标着选中的是最后看的那只，再按空格开的也是它（不是键盘原来停的那一行）。
  const shown = preview.locator('.kc-pv-pane:not([data-hidden])')
  await page.keyboard.press('j')
  await expect(shown).not.toHaveAttribute('data-symbol', symbol!)
  const last = (await shown.getAttribute('data-symbol'))!
  await page.keyboard.press('Escape')
  await expect(preview).toBeHidden()
  await expect(page.locator(`.kc-an-grid .k-grid-row.is-selected[data-symbol="${last}"]`)).toBeVisible()
  await page.keyboard.press('Space')
  await expect(shown).toHaveAttribute('data-symbol', last)
  // 关掉后用方向键挪了键盘所在的行：空格跟键盘走。
  await page.keyboard.press('Escape')
  await expect(preview).toBeHidden()
  await page.keyboard.press('ArrowUp')
  // 一挪键盘所在的行，「最后看的那只」的选中就撤掉。
  await expect(page.locator(`.kc-an-grid .k-grid-row.is-selected[data-symbol="${last}"]`)).toHaveCount(0)
  const moved = await grid.getAttribute('aria-activedescendant')
  const under = (await page.locator(`[id="${moved}"]`).getAttribute('data-symbol'))!
  await page.keyboard.press('Space')
  await expect(shown).toHaveAttribute('data-symbol', under)
  expect(errors).toEqual([])
})
