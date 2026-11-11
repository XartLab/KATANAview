// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 自选表格的行级对齐 TradingView（#1098，2026-11-10 在 cn.tradingview.com 未登录的 Watchlist 里量）：单行 30px、默认四列、
// 数值格内边距 3px 8px 3px 0、价格末位按涨跌变色、延迟 / 实时角标（D / R）、开休市点、工具条收成一行。
// 断言用户看到的：读算出来的尺寸、颜色、文字。
// 开休市看北京时间 2026-10-08（周四，国庆休市后第一个交易日）；模拟创业板 309790 声明延迟 600 秒，ST 模拟主板 004997 声明实时（0），沪主板 605990 没声明。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const DELAYED = '309790.XSHE'
const REALTIME = '004997.XSHE'
const PLAIN = '605990.XSHG'
const bj = (clock: string) => Date.parse(`2026-10-08T${clock}:00+08:00`)
const lists = (refs: string[]) => [
  { id: 'w-main', name: '主力', items: refs.map((ref) => ({ type: 'symbol', ref })), sort: null },
]
const rows = (page: Page) => page.locator('.kc-wl-row')
const row = (page: Page, ref: string) => page.locator(`.kc-wl-row[data-ref="${ref}"]`)

/** 令牌（CSS 变量）算出来的颜色：放一个探针元素读，不写死色值。 */
const tokenColor = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('i')
    probe.style.cssText = `position:absolute;visibility:hidden;color:var(${name})`
    document.body.append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  }, token)

async function openCrypto(page: Page) {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists(SIMS),
    width: 414,
    height: 300,
  })
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).first().locator('.kc-wl-num').first()).not.toHaveText('—')
}

async function openAShares(page: Page, time: number) {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists([DELAYED, REALTIME, PLAIN, SIMS[0]]),
    width: 414,
    height: 300,
    time,
    toolbar: true,
  })
  await expect(rows(page)).toHaveCount(4)
  await expect(row(page, DELAYED).locator('.kc-wl-num').first()).not.toHaveText('—')
}

test('watchlist-rows-default-columns', async ({ page }) => {
  await openCrypto(page)
  // 默认四列：品种、最新价、涨跌、涨跌%；成交额默认不显示。
  const headers = await page.getByRole('columnheader').allTextContents()
  expect(headers.map((text) => text.trim())).toEqual(['品种', '最新价', '涨跌', '涨跌%'])
  await expect(rows(page).first().getByRole('gridcell')).toHaveCount(4)
  // 涨跌额是看得见的数：带符号，跟涨跌%同向。
  for (const index of [0, 1, 2, 3]) {
    const [price, amount, percent] = await rows(page).nth(index).locator('.kc-wl-num').allTextContents()
    expect(price).not.toBe('—')
    expect(amount).toMatch(/^[+-]?[\d,.]+$/)
    expect(Math.sign(parseFloat(amount.replace(/,/g, '')))).toBe(Math.sign(parseFloat(percent)))
  }
})

test('watchlist-rows-single-line-30px', async ({ page }) => {
  await openCrypto(page)
  for (const index of [0, 1, 2, 3]) {
    const box = await rows(page).nth(index).boundingBox()
    expect(box?.height).toBe(30)
  }
  // 单行：品种格里没有第二行（原来的交易所名），交易所名在悬停提示里。
  const first = rows(page).first().locator('.kc-wl-symbol')
  await expect(first.locator('small')).toHaveCount(0)
  expect(await first.getAttribute('title')).toContain('SIM')
  const heights = await first.evaluate((cell) => ({
    name: cell.querySelector<HTMLElement>('.kc-wl-name')!.getBoundingClientRect().height,
    cell: cell.getBoundingClientRect().height,
  }))
  expect(heights.name).toBeLessThanOrEqual(20)
  expect(heights.cell).toBe(30)
  // 数值格内边距 3px 8px 3px 0，右对齐（最后一格的右边留给面板的对齐线，这里量的是价格格）。
  const padding = await rows(page)
    .first()
    .locator('.kc-wl-num')
    .first()
    .evaluate((cell) => {
      const style = getComputedStyle(cell)
      return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft, style.justifyContent]
    })
  expect(padding).toEqual(['3px', '8px', '3px', '0px', 'flex-end'])
})

test('watchlist-rows-price-tail-color', async ({ page }) => {
  await openCrypto(page)
  const up = await tokenColor(page, '--pnl-up')
  const down = await tokenColor(page, '--pnl-down')
  for (const index of [0, 1, 2, 3]) {
    const priceCell = rows(page).nth(index).locator('.kc-wl-num').first()
    const [price, , percent] = await rows(page).nth(index).locator('.kc-wl-num').allTextContents()
    const tail = priceCell.locator('.kc-wl-tail')
    await expect(tail).toHaveCount(1)
    // 末位是价格的最后一个字，整格的字还是完整的价格。
    expect(price.length).toBeGreaterThan(1)
    expect(await tail.textContent()).toBe(price.slice(-1))
    const colors = await priceCell.evaluate((cell) => ({
      tail: getComputedStyle(cell.querySelector('.kc-wl-tail')!).color,
      cell: getComputedStyle(cell).color,
    }))
    expect(colors.tail).toBe(parseFloat(percent) > 0 ? up : down)
    expect(colors.cell).not.toBe(colors.tail)
  }
})

test('watchlist-rows-delay-and-market-dot', async ({ page }) => {
  await openAShares(page, bj('10:00'))
  const orange = await tokenColor(page, '--signal-orange')
  // 延迟：声明了 600 秒的创业板那只写 D，橙色、10px、字重 700，悬停写「报价延迟 10 分钟」。
  const delayed = row(page, DELAYED).locator('.kc-wl-delay')
  await expect(delayed).toBeVisible()
  const style = await delayed.evaluate((element) => {
    const css = getComputedStyle(element)
    return {
      text: element.firstChild?.textContent,
      size: css.fontSize,
      weight: css.fontWeight,
      color: css.color,
      title: element.getAttribute('title'),
    }
  })
  expect(style).toEqual({
    text: 'D',
    size: '10px',
    weight: '700',
    color: orange,
    title: '报价延迟 10 分钟',
  })
  // 声明 0 的 ST 那只是 R，不是橙色；没声明的沪主板与加密品种什么都不写。
  const realtime = row(page, REALTIME).locator('.kc-wl-delay')
  await expect(realtime).toBeVisible()
  await expect(realtime).toHaveAttribute('title', '实时报价')
  expect(await realtime.evaluate((element) => element.firstChild?.textContent)).toBe('R')
  expect(await realtime.evaluate((element) => getComputedStyle(element).color)).not.toBe(orange)
  await expect(row(page, PLAIN).locator('.kc-wl-delay')).toHaveCount(0)
  await expect(row(page, SIMS[0]).locator('.kc-wl-delay')).toHaveCount(0)
  // 顺序：代码、D / R、点。
  const order = await row(page, DELAYED)
    .locator('.kc-wl-pair')
    .evaluate((pair) => [...pair.children].map((child) => child.className.split(' ')[0]))
  expect(order.indexOf('kc-wl-pair-text')).toBeLessThan(order.indexOf('kc-wl-delay'))
  expect(order.indexOf('kc-wl-delay')).toBeLessThan(order.indexOf('kc-wl-status'))

  // 开休市点：6px 圆。开市是绿，拨到收盘后变成灰、悬停写「休市」。
  const dot = row(page, PLAIN).locator('.kc-wl-status')
  await expect(dot).toHaveAttribute('title', '开市')
  const read = () =>
    dot.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const css = getComputedStyle(element)
      return { width: box.width, height: box.height, radius: css.borderTopLeftRadius, color: css.backgroundColor }
    })
  const open = await read()
  expect(open).toMatchObject({ width: 6, height: 6, radius: '50%' })
  expect(open.color).toBe(await tokenColor(page, '--signal-green'))
  await setTime(page, bj('20:00'))
  await expect(dot).toHaveAttribute('title', '休市', { timeout: 10_000 })
  const closed = await read()
  expect(closed.color).toBe(await tokenColor(page, '--ink-300'))
  expect(closed.color).not.toBe(open.color)
  // 加密品种 7×24，一直开市。
  await expect(row(page, SIMS[0]).locator('.kc-wl-status')).toHaveAttribute('title', '开市')
})

test('watchlist-rows-toolbar-one-row', async ({ page }) => {
  await openAShares(page, FIXED_TIME)
  const toolbar = page.getByRole('toolbar', { name: '面板工具条' })
  // 一行：联动点、列表名、添加、面板菜单；没有搜索框、热门榜、筛选 chip、齿轮。
  const buttons = toolbar.getByRole('button')
  const names = await buttons.evaluateAll((all) => all.map((button) => button.getAttribute('aria-label')))
  expect(names).toEqual(['联动组 A', '列表：主力', '添加品种', '面板菜单'])
  const tops = await buttons.evaluateAll((all) => all.map((button) => Math.round(button.getBoundingClientRect().top)))
  expect(new Set(tops).size).toBe(1)
  await expect(page.getByRole('textbox')).toHaveCount(0)
  // 收进「面板菜单」的条目都还在。
  await toolbar.getByRole('button', { name: '面板菜单' }).click()
  const menu = page.getByRole('menu', { name: '面板菜单' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '设置…' })).toBeVisible()
  const items = await menu.locator('[role^="menuitem"]').allTextContents()
  expect(items.map((text) => text.replace('✓', '').trim())).toEqual([
    '搜索品种…',
    '热门榜…',
    '筛选：资产类',
    '筛选：交易所',
    '筛选：市场类型',
    '表格视图',
    '不分组',
    '自定义分组',
    '币种',
    '品种类型',
    '交易所',
    '最新价',
    '涨跌',
    '涨跌%',
    '24h 成交额',
    '持仓量',
    '资金费率',
    '显示图标',
    '代码',
    '名称',
    '设置…',
    '自定义工具条…',
  ])
  // 搜索框点开才出现，焦点进框里；输入筛行；Esc 先清字，再按一下关掉。
  await menu.getByRole('menuitemcheckbox', { name: '搜索品种…' }).click()
  const search = page.getByRole('textbox', { name: '在「主力」里搜索' })
  await expect(search).toBeVisible()
  await expect(search).toBeFocused()
  await search.fill('SIM1')
  await expect(rows(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(rows(page)).toHaveCount(4)
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
})

test('watchlist-rows-filter-from-menu', async ({ page }) => {
  // 筛选收进了菜单：选一个交易所，表里只剩那个交易所的行，上面一行写「已筛选」，点「清除筛选」回来。
  await openAShares(page, FIXED_TIME)
  await page.getByRole('toolbar', { name: '面板工具条' }).getByRole('button', { name: '面板菜单' }).click()
  await page.getByRole('menuitem', { name: '筛选：交易所' }).click()
  await page.getByRole('menuitemcheckbox', { name: '深交所' }).click()
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('.kc-wl-filters')).toContainText('已筛选：深交所')
  await page.locator('.kc-wl-filters').getByRole('button', { name: '清除筛选' }).click()
  await expect(rows(page)).toHaveCount(4)
  await expect(page.locator('.kc-wl-filters')).toHaveCount(0)
})
