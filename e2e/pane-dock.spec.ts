// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'
import { stable, waitFrames } from './settle'

// 拖面板标题重排布局（#1840）：整个应用里，按住面板标题拖到别的格子的边上拆格、拖到中间并成标签，Esc 取消。
// 全程用真实的鼠标按下 / 移动 / 松开（page.mouse）；断言用户看到的：预览块的位置与大小、松手后各格子的实际矩形。没有截图。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const pane = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}（窗格 \\d+）`) })
const boxOf = async (locator: Locator) => (await locator.boundingBox())!

/**
 * 面板标题里能按住的一点：头部里没有按钮、工具的空白处，取最宽的那段空白的正中间（图表的头部满是工具）。
 * 不取贴着最右边关闭按钮的那一点：松手后的弹簧还在收尾时头部在横向微动，贴边的点会滑到关闭按钮上，
 * 按下抓不起来、松手就成了一次点击，把图表关掉（#1850）。
 */
async function grabPoint(panel: Locator) {
  const header = panel.locator('.kc-panel-header')
  const box = await boxOf(header)
  const spot = await header.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const controls = Array.from(
      // 头部里的标签（#2138）也不算空白：按在标签上拖的是那个标签。
      element.querySelectorAll('button,input,select,textarea,[role="button"],.kc-tool-slot,.kc-widget-tabs'),
    ).map((item) => item.getBoundingClientRect())
    const y = rect.top + rect.height / 2
    const row = controls.filter((c) => y >= c.top && y <= c.bottom && c.width > 0).sort((p, q) => p.left - q.left)
    let best: { x: number; width: number } | null = null
    let cursor = rect.left
    for (const c of [...row, { left: rect.right, right: rect.right }]) {
      if (c.left - cursor > (best?.width ?? 0)) best = { x: (cursor + c.left) / 2, width: c.left - cursor }
      cursor = Math.max(cursor, c.right)
    }
    return best && best.width >= 12 ? { x: best.x, y } : null
  })
  expect(spot, '头部里要有一处没有控件的空白').not.toBeNull()
  return { ...spot!, header: box }
}

/** 按住 panel 的标题，拖到 target 格子里 (fx, fy) 比例的位置，不松手。 */
async function dragTo(page: Page, panel: Locator, target: Locator, fx: number, fy: number) {
  const from = await grabPoint(panel)
  const to = await boxOf(target)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 2, from.y, { steps: 1 }) // 没到 4px：还不算拖
  await page.mouse.move(to.x + to.width * fx, to.y + to.height * fy, { steps: 12 })
}

/** 格子的位置在弹簧动画里，等它停稳（连续两次读到的矩形一样）再读。 */
function settled(locator: Locator) {
  return stable(locator.page(), () => boxOf(locator), {
    same: 1,
    limit: 40,
    equal: (now, last) => ['x', 'y', 'width', 'height'].every((k) => Math.abs(now[k as 'x'] - last[k as 'x']) < 0.5),
  })
}

const panes = (page: Page) => page.getByRole('region', { name: /（窗格 \d+）/ })

const preview = (page: Page) => page.locator('.kc-drop-preview')

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
  await expect(pane(page, '图表')).toBeVisible()
  await expect(pane(page, '自选')).toBeVisible()
})

test('drop-right: 把图表标题拖到自选格子的右边缘：右半出现预览块，松手后自选一分为二、图表在右半', async ({ page }) => {
  const chart = pane(page, '图表')
  const watch = pane(page, '自选')
  const watchBefore = await boxOf(watch)
  const paneCount = await panes(page).count()

  await dragTo(page, chart, watch, 0.9, 0.5)
  // 预览块可见，盖在自选格子的右半边（松手后图表会占的位置）
  await expect(preview(page)).toBeVisible()
  await expect(preview(page)).toHaveAttribute('data-zone', 'right')
  // 预览块（弹簧滑到位以后）是松手后图表占的位置：靠右，贴着自选格子原来的右缘。
  // （图表原来的格子收掉以后右列会向左撑宽，所以预览比原来的自选格子宽一些、左缘也更靠左。）
  const shown = await settled(preview(page))
  expect(Math.abs(shown.x + shown.width - (watchBefore.x + watchBefore.width))).toBeLessThan(3)

  await page.mouse.up()
  await expect(preview(page)).toHaveCount(0)
  const chartAfter = await settled(chart)
  // 图表原来的格子空了，被从树里删掉：格子少一个，不是留着一个空格
  await expect(panes(page)).toHaveCount(paneCount)
  const watchAfter = await settled(watch)
  // 自选格子一分为二：图表紧挨在它右边、一样宽一样高，落在预览块指的位置
  expect(chartAfter.x).toBeGreaterThan(watchAfter.x + watchAfter.width - 1)
  expect(Math.abs(chartAfter.width - watchAfter.width)).toBeLessThan(3)
  expect(Math.abs(chartAfter.y - watchAfter.y)).toBeLessThan(3)
  expect(Math.abs(chartAfter.height - watchAfter.height)).toBeLessThan(3)
  for (const key of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(chartAfter[key] - shown[key])).toBeLessThan(3)
})

test('drop-center: 拖到自选格子的中间：并成标签，自选格子的头部多一个标签且选中图表', async ({ page }) => {
  const chart = pane(page, '图表')
  const watch = pane(page, '自选')
  await dragTo(page, chart, watch, 0.5, 0.5)
  await expect(preview(page)).toHaveAttribute('data-zone', 'center')
  const shown = await settled(preview(page))

  await page.mouse.up()
  // 合并以后这一格以图表为当前面板，头部是它自己的标签：原来的自选，加上图表
  const tabs = chart.getByRole('tablist', { name: '格子内的面板' })
  await expect(tabs.getByRole('tab')).toHaveCount(2)
  await expect(tabs.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.getByRole('tab').last()).toBeVisible()
  // 合并后的格子就是预览块框着的那一块
  const merged = await settled(chart)
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(merged[key] - shown[key])).toBeLessThan(3)
})

test('cancel: 拖动中按 Esc：预览和跟着指针的标题都消失，所有面板的矩形不变', async ({ page }) => {
  const chart = pane(page, '图表')
  const watch = pane(page, '自选')
  const names = ['图表', '自选']
  const before = await Promise.all(names.map((name) => boxOf(pane(page, name))))

  await dragTo(page, chart, watch, 0.9, 0.5)
  await expect(preview(page)).toBeVisible()
  await expect(page.locator('.kc-drag-ghost')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(preview(page)).toHaveCount(0)
  await expect(page.locator('.kc-drag-ghost')).toHaveCount(0)
  await page.mouse.up()

  const after = await Promise.all(names.map((name) => settled(pane(page, name))))
  expect(after).toEqual(before)
  await expect(chart).toBeVisible()
  await expect(watch).toBeVisible()
})

test('threshold: 按住没拖到 4px 不算拖，松手什么都不变', async ({ page }) => {
  const chart = pane(page, '图表')
  const before = await boxOf(chart)
  const from = await grabPoint(chart)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 3, from.y)
  await expect(page.locator('.kc-drag-ghost')).toHaveCount(0)
  await page.mouse.up()
  expect(await boxOf(chart)).toEqual(before)
})

test('merge-empties-source: 并成标签后，被拖面板原来的格子被删掉（格子少一个），不留空格', async ({ page }) => {
  const chart = pane(page, '图表')
  const watch = pane(page, '自选')
  const before = await panes(page).count()
  await dragTo(page, chart, watch, 0.5, 0.5)
  await page.mouse.up()
  await expect(chart.getByRole('tablist', { name: '格子内的面板' }).getByRole('tab')).toHaveCount(2)
  await expect(panes(page)).toHaveCount(before - 1)
})

test('drag-tab: 拖格子头部的标签到本格右边缘：拆成两格，被拖的面板单独在右边', async ({ page }) => {
  const chart = pane(page, '图表')
  const watch = pane(page, '自选')
  await dragTo(page, chart, watch, 0.5, 0.5)
  await page.mouse.up()
  const tabs = chart.getByRole('tablist', { name: '格子内的面板' }).getByRole('tab')
  await expect(tabs).toHaveCount(2)
  const count = await panes(page).count()
  const merged = await settled(chart)
  const tab = await boxOf(tabs.first())

  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await page.mouse.down()
  await page.mouse.move(tab.x + tab.width / 2 + 6, tab.y + tab.height / 2, { steps: 1 })
  await page.mouse.move(merged.x + merged.width * 0.92, merged.y + merged.height * 0.4, { steps: 12 })
  await expect(preview(page)).toHaveAttribute('data-zone', 'right')
  await page.mouse.up()

  await expect(panes(page)).toHaveCount(count + 1)
  const left = await settled(chart)
  const right = await settled(pane(page, '自选'))
  expect(right.x).toBeGreaterThan(left.x + left.width - 1)
})

test('two-drops: 连着两次拖放，第二次动画结束后格子落在预览指的位置，没有残留的位移', async ({ page }) => {
  const chart = pane(page, '图表')
  const watch = pane(page, '自选')
  await dragTo(page, chart, watch, 0.9, 0.5)
  await page.mouse.up()
  // 第一次的弹簧动画还在跑（弹簧要几百毫秒）就开始第二次
  // browser-practice-allow fixed-wait: 这条用例就是要在第一次弹簧动画中途（约 250 ms）接着拖第二次，等条件（动画停稳）反而测不到它，没有「没发生」的状态可等
  await page.waitForTimeout(250)
  // 弹簧还在收尾，头部在微动：按下没抓住就松手重来（最多三次），抓住了（跟手的标题出现）再往目标拖。
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const from = await grabPoint(chart)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x - 8, from.y, { steps: 2 })
    if (await page.locator('.kc-drag-ghost').isVisible()) break
    await page.mouse.up()
    await waitFrames(page, 4)
  }
  const to = await boxOf(watch)
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
  await expect(preview(page)).toHaveAttribute('data-zone', 'center')
  const shown = await settled(preview(page))
  await page.mouse.up()
  const landed = await settled(chart)
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(landed[key] - shown[key])).toBeLessThan(3)
  const leftover = await page
    .locator('[data-pane-id]')
    .evaluateAll((slots) =>
      slots.map((slot) => (slot as HTMLElement).style.transform).filter((value) => value !== '' && value !== 'none'),
    )
  expect(leftover).toEqual([])
})

test('no-click-after-drag: 拖完松手不会补一个点击：没切标签', async ({ page }) => {
  const chart = pane(page, '图表')
  const watch = pane(page, '自选')
  await dragTo(page, chart, watch, 0.5, 0.5)
  await page.mouse.up()
  const tabs = chart.getByRole('tablist', { name: '格子内的面板' }).getByRole('tab')
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'false')
  // 放下后格子还在弹簧动画里，等标签停稳再量，不然按下的点落在别处、拖不起来
  const box = await settled(tabs.first())
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  // 在没选中的那个标签上按下、拖出 4px 以上按 Esc 取消再松手：算拖过，不算点击，所以不会切过去
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y, { steps: 2 })
  await expect(page.locator('.kc-drag-ghost')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  // browser-practice-allow fixed-wait: 证明按 Esc 取消拖动、松手后页签没有被选中（负向断言；落点动画与选中都是松手后异步发生），没有「没发生」的状态可等
  await page.waitForTimeout(300)
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'false')
})

test.describe('narrow', () => {
  test.use({ viewport: { width: 1100, height: 800 } })

  test('too-small: 目标格子切开后某一半小于最小宽度时，那一边不亮，中间照样亮；松手什么都不变', async ({ page }) => {
    const chart = pane(page, '图表')
    const watch = pane(page, '自选')
    const watchBox = await boxOf(watch)
    expect(watchBox.width, '这个视口下自选格子要窄到切不开（两半各 240 px + 8 px 缝）').toBeLessThan(488)
    const before = await boxOf(chart)

    await dragTo(page, chart, watch, 0.9, 0.5)
    await expect(page.locator('.kc-drag-ghost')).toBeVisible()
    await expect(preview(page)).toHaveCount(0)
    await page.mouse.move(watchBox.x + watchBox.width / 2, watchBox.y + watchBox.height / 2, { steps: 4 })
    await expect(preview(page)).toHaveAttribute('data-zone', 'center')
    await page.mouse.move(watchBox.x + watchBox.width * 0.9, watchBox.y + watchBox.height / 2, { steps: 4 })
    await expect(preview(page)).toHaveCount(0)
    await page.mouse.up()
    expect(await settled(chart)).toEqual(before)
  })
})

// 标签跟工具条同一行（#2138）：叠了几个面板的格子不再为标签多占底下一行，头部也不放常驻的「最大化」。
test('标签在头部那一行：内容区一直到格子底，点标签切换，悬停才出 ×，菜单里加面板、最大化', async ({ page }) => {
  const tabbed = page.locator('.kc-pane', { has: page.getByRole('tab') })
  const names = tabbed.locator('.kc-widget-tab-label')
  await expect(names).toHaveText(['市场深度', '仓位', '订单', '账户'])
  const header = await boxOf(tabbed.locator('.kc-panel-header'))
  const list = await boxOf(tabbed.getByRole('tablist'))
  expect(list.y).toBeGreaterThanOrEqual(header.y)
  expect(list.y + list.height).toBeLessThanOrEqual(header.y + header.height + 0.5)
  // 内容区下面没有别的东西：它的底贴着格子的底（只隔边线）。
  const frame = await boxOf(tabbed)
  const body = await boxOf(tabbed.locator('.kc-pane-content'))
  expect(frame.y + frame.height - (body.y + body.height)).toBeLessThanOrEqual(2)
  await expect(tabbed.getByRole('button', { name: '最大化' })).toHaveCount(0)

  // 别的标签的 × 悬停才看得见；当前标签的常在。
  const orders = tabbed.getByRole('tab', { name: '订单' })
  await expect(orders.locator('.kc-widget-tab-close')).toBeHidden()
  await expect(tabbed.getByRole('tab', { selected: true }).locator('.kc-widget-tab-close')).toBeVisible()
  await orders.hover()
  await expect(orders.locator('.kc-widget-tab-close')).toBeVisible()

  await tabbed.getByRole('tab', { name: '仓位' }).click()
  await expect(pane(page, '仓位')).toBeVisible()
  await expect(tabbed.getByRole('tab', { name: '仓位' })).toHaveAttribute('aria-selected', 'true')

  // 往这一格加面板：面板菜单里，加出来的是这一格的新标签。
  await tabbed.getByRole('button', { name: '面板菜单' }).click()
  await page.getByRole('menuitem', { name: '添加面板' }).hover()
  await page.getByRole('menuitem', { name: '交易日志' }).click()
  await expect(names).toHaveText(['市场深度', '仓位', '订单', '账户', '交易日志'])
  await expect(pane(page, '交易日志')).toBeVisible()

  // 最大化在菜单里；最大化以后头部出「还原」。
  const before = await settled(tabbed)
  await tabbed.getByRole('button', { name: '面板菜单' }).click()
  await page.getByRole('menuitem', { name: '最大化' }).click()
  await expect(tabbed.getByRole('button', { name: '还原' })).toBeVisible()
  expect((await settled(tabbed)).width).toBeGreaterThan(before.width * 2)
  await tabbed.getByRole('button', { name: '还原' }).click()
  await expect(tabbed.getByRole('button', { name: '还原' })).toHaveCount(0)
  expect((await settled(tabbed)).width).toBeCloseTo(before.width, 0)
})
