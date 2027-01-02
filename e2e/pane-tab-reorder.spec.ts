// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { test as withLane } from './journeys/app'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'
import { newFromTemplate } from './new-from-template'

// 格子里面板标签的拖动重排（#1928）：同一条标签条里拖（落点亮一条插入线、松手按落点重排）、拖到别的格子的标签条（插到落点位置）、
// Alt+← / Alt+→ 挪位、Esc 取消；面板标题栏高度是组件卡的 32。全程真实的鼠标与键盘；断言用户看到的：标签的顺序、插入线的位置、标题栏的实际高度。
// 格子的合并与最大化（#2295，PR #2298 审查）：面板菜单「拆分与合并」里合并相邻的两格，两格的面板并成标签；
// 最大化的键（Alt+Enter）在格子上管用，焦点在文字输入框里时不管用。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

test('工作区标签：拖动未选中的文字，取消或保存顺序，不切走', async ({ page }) => {
  await page.setViewportSize({ width: 905, height: 828 })
  await openApp(page)
  const tabs = page.getByRole('navigation', { name: '工作区' }).getByRole('tab')
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新建空白标签', exact: true }).click()
  await expect(tabs).toHaveCount(2)
  const first = await tabs.first().innerText()
  const second = await tabs.last().innerText()
  const drag = async () => {
    await tabs.first().hover()
    await page.mouse.down()
    const target = (await tabs.last().boundingBox())!
    await page.mouse.move(target.x + target.width - 2, target.y + target.height / 2, { steps: 10 })
  }
  await drag()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(tabs).toHaveText([first, second])
  await drag()
  await page.mouse.up()
  await expect(tabs).toHaveText([second, first])
  await expect(tabs.first()).toHaveAttribute('aria-current', 'page')
  await page.reload()
  await expect(tabs).toHaveText([second, first])
})

const panes = (page: Page) => page.getByRole('region', { name: /（窗格 \d+）/ })
const tabsOf = (page: Page) => page.getByRole('tablist', { name: '格子内的面板' }).getByRole('tab')
const labelsOf = (page: Page) => tabsOf(page).locator('.kc-widget-tab-label')
const line = (page: Page) => page.locator('.kc-drop-line')
const boxOf = async (locator: Locator) => (await locator.boundingBox())!

/** 面板标题里能按住的一点：头部里没有按钮、工具的空白处，取最宽的那段空白的正中间（做法同 e2e/pane-dock.spec.ts）。 */
async function grabPoint(panel: Locator) {
  const spot = await panel.locator('.kc-panel-header').evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const controls = Array.from(
      element.querySelectorAll('button,input,select,textarea,[role="button"],[role="tab"],.kc-tool-slot'),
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
  return spot!
}

/** 按住第 index 个标签，拖到视口 (x, y)，不松手。 */
async function dragTab(page: Page, index: number, x: number, y: number) {
  const tab = await boxOf(tabsOf(page).nth(index))
  const from = { x: tab.x + tab.width / 2 - 10, y: tab.y + tab.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 6, from.y, { steps: 1 })
  await page.mouse.move(x, y, { steps: 12 })
}

/** 旧布局读入后仓位、订单已归到账户里。给右下格再加两个独立面板，保留四个拖动落点。 */
async function defaultTabs(page: Page) {
  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
  const order = ['市场深度', '账户', '图表', 'Smart Tape']
  await expect(labelsOf(page)).toHaveText(order.slice(0, 2))
  const depth = tabsOf(page).first()
  for (const name of order.slice(2)) {
    await depth.click()
    await page.getByRole('button', { name: '新建', exact: true }).press('Enter')
    await page.getByRole('menuitem', { name: '新面板' }).hover()
    await page.getByRole('menuitem', { name, exact: true }).click()
    await expect(labelsOf(page).last()).toHaveText(name)
  }
  await depth.click()
  await expect(labelsOf(page)).toHaveText(order)
  return {
    order,
    spare: panes(page).filter({ has: page.getByRole('heading', { name: '自选', exact: true }) }),
    spareName: '自选',
  }
}

test('reorder-in-bar: 同一条标签条里拖：越过中线就换到那条缝，缝上亮一条插入线，松手按落点重排', async ({ page }) => {
  const { order } = await defaultTabs(page)
  const [a, b, c, d] = order
  const bar = await boxOf(page.getByRole('tablist', { name: '格子内的面板' }))
  const last = await boxOf(tabsOf(page).nth(3))

  // 第一个标签拖到最后一个标签的右半：插到末尾，线在最后一个标签的右边缘。
  // 字宽随系统变，标签可能比标签条宽几像素；线不出标签条，所以取两者靠左的那个右边缘。
  const end = Math.min(last.x + last.width, bar.x + bar.width)
  await dragTab(page, 0, last.x + last.width - 6, last.y + last.height / 2)
  await expect(line(page)).toBeVisible()
  await expect.poll(async () => Math.round((await boxOf(line(page))).x)).toBeGreaterThanOrEqual(Math.round(end - 4))
  const shown = await boxOf(line(page))
  expect(shown.height, '插入线跟标签条一样高').toBeGreaterThanOrEqual(bar.height - 1)
  expect(shown.width, '线 2px 粗').toBeLessThanOrEqual(3)
  expect(shown.x + shown.width, '线不出标签条').toBeLessThanOrEqual(bar.x + bar.width + 1)
  await page.mouse.up()
  await expect(line(page)).toHaveCount(0)
  await expect(labelsOf(page)).toHaveText([b, c, d, a])
  await expect(tabsOf(page).nth(3)).toHaveAttribute('aria-selected', 'true')

  // 最后一个标签拖到第一、二个标签之间的缝：线画在缝里，松手排第二
  const first = await boxOf(tabsOf(page).nth(0))
  const second = await boxOf(tabsOf(page).nth(1))
  const seam = (first.x + first.width + second.x) / 2
  await dragTab(page, 3, second.x + 8, second.y + second.height / 2)
  await expect(line(page)).toBeVisible()
  await expect.poll(async () => Math.abs((await boxOf(line(page))).x + 1 - seam)).toBeLessThan(3)
  await page.mouse.up()
  await expect(labelsOf(page)).toHaveText([b, a, c, d])
})

test('cancel: 拖到一半按 Esc：插入线与跟手的标题都消失，标签顺序不变', async ({ page }) => {
  const { order } = await defaultTabs(page)
  const last = await boxOf(tabsOf(page).nth(3))
  await dragTab(page, 0, last.x + last.width - 6, last.y + last.height / 2)
  await expect(line(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(line(page)).toHaveCount(0)
  await expect(page.locator('.kc-drag-ghost')).toHaveCount(0)
  await page.mouse.up()
  await expect(labelsOf(page)).toHaveText(order)
})

test('in-place: 拖回原来的位置：不出插入线，松手后顺序不变', async ({ page }) => {
  const { order } = await defaultTabs(page)
  const second = await boxOf(tabsOf(page).nth(1))
  await dragTab(page, 1, second.x + second.width / 2 + 14, second.y + second.height / 2)
  await expect(page.locator('.kc-drag-ghost')).toBeVisible()
  await expect(line(page)).toHaveCount(0)
  await page.mouse.up()
  await expect(labelsOf(page)).toHaveText(order)
})

test('cross-pane: 把别的格子的标题拖到这条标签条的缝里：插到落点位置，不是末尾', async ({ page }) => {
  const { order, spare, spareName } = await defaultTabs(page)
  const first = await boxOf(tabsOf(page).nth(0))
  const second = await boxOf(tabsOf(page).nth(1))
  const seam = (first.x + first.width + second.x) / 2

  const from = await grabPoint(spare!)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 2, from.y, { steps: 1 })
  await page.mouse.move(second.x + 8, second.y + second.height / 2, { steps: 12 })
  await expect(line(page)).toBeVisible()
  await expect.poll(async () => Math.abs((await boxOf(line(page))).x + 1 - seam)).toBeLessThan(3)
  await page.mouse.up()

  await expect(tabsOf(page)).toHaveCount(5)
  await expect(labelsOf(page)).toHaveText([order[0], spareName, ...order.slice(1)])
  await expect(tabsOf(page).nth(1)).toHaveAttribute('aria-selected', 'true')
})

test('alt-arrows: 焦点在标签上按 Alt+← / Alt+→ 把它挪一位，焦点跟着它；到头了不动', async ({ page }) => {
  const { order } = await defaultTabs(page)
  const [a, b, c, d] = order
  // 第三个标签（订单）
  await tabsOf(page).nth(2).focus()
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(labelsOf(page)).toHaveText([a, c, b, d])
  await expect(tabsOf(page).nth(1)).toBeFocused()
  await expect(tabsOf(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(labelsOf(page)).toHaveText([c, a, b, d])
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(labelsOf(page)).toHaveText([c, a, b, d])
  await expect(tabsOf(page).nth(0)).toBeFocused()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(labelsOf(page)).toHaveText([a, c, b, d])
  await expect(tabsOf(page).nth(1)).toBeFocused()
})

test('header-32: 格子的标题栏 32 高，内容区紧接在它下面（跟组件卡一样）', async ({ page }) => {
  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
  // 单图时图那一格的头部在顶栏里，量别的格子
  const pane = panes(page).nth(1)
  const header = pane.locator('.kc-panel-header')
  await expect(header).toBeVisible()
  await expect.poll(async () => Math.round((await boxOf(header)).height)).toBe(32)
  await expect
    .poll(async () => {
      const frame = await boxOf(pane)
      const body = await boxOf(pane.locator('.kc-pane-content, .kc-pane-empty').first())
      // 工作台里的格子没有外框（#2551，2026-12-02 用户定）：格子顶边到内容区 = 32 的标题栏（它下面那条线算在 32 里，border-box）。
      return Math.round(body.y - frame.y)
    })
    .toBeGreaterThanOrEqual(32)
  // 上界：32 的标题栏 + 标题栏下 1px 线 = 33（线不算在 32 里的写法也过）。标题栏回到 40 时两个界都破。
  await expect
    .poll(async () =>
      Math.round((await boxOf(pane.locator('.kc-pane-content, .kc-pane-empty').first())).y - (await boxOf(pane)).y),
    )
    .toBeLessThanOrEqual(33)
})

test('head-rows: 页签加工具一行放得下就同一行，放不下才把工具落到第二行；再挤，页签收进「…N」，当前页签始终可见（#2357）', async ({
  page,
}) => {
  const { order } = await defaultTabs(page)
  const pane = panes(page).filter({ has: page.getByRole('tab', { name: '市场深度' }) })
  const tools = pane.getByRole('toolbar', { name: '面板工具条' })
  const tablist = pane.getByRole('tablist', { name: '格子内的面板' })
  // 一行与两行之间切换时工具条会重新挂载，那一瞬间量不到：量不到当作 NaN，由 poll 等它回来。
  const yOf = async (locator: Locator) => (await locator.boundingBox())?.y ?? Number.NaN
  const tops = async () => ({ tabs: await yOf(tablist), tools: await yOf(tools) })

  // 1600 宽时右下格放不下：工具条在页签下面那一行，四个页签的全名都看得见。
  await expect.poll(async () => (await tops()).tools - (await tops()).tabs).toBeGreaterThan(20)
  await expect(labelsOf(page)).toHaveText(order)
  // 加宽到放得下：同一行，工具条在页签右边。
  await page.setViewportSize({ width: 2300, height: 900 })
  await expect.poll(async () => Math.abs((await tops()).tools - (await tops()).tabs)).toBeLessThan(4)
  await expect
    .poll(async () => (await boxOf(tools)).x - ((await boxOf(tablist)).x + (await boxOf(tablist)).width))
    .toBeGreaterThanOrEqual(0)
  // 同一行不收页签：末项要完整地在页签条里，不能被裁在滚动区外。
  await expect(labelsOf(page)).toHaveText(order)
  await expect.poll(() => tablist.evaluate((list) => list.scrollWidth - list.clientWidth)).toBeLessThanOrEqual(0)
  // 回到窄的：又是两行。
  await page.setViewportSize({ width: 1600, height: 900 })
  await expect.poll(async () => (await tops()).tools - (await tops()).tabs).toBeGreaterThan(20)

  // 把右栏拖窄：页签一行也放不下，后面的收进「…N」，N 是收起的个数；从里面选一个，它顶替到条上并选中。
  const splitter = page.getByRole('separator', { name: '调整左右分割线' })
  const grip = await boxOf(splitter)
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(1400, grip.y + 100, { steps: 10 })
  await page.mouse.up()
  const more = pane.getByRole('button', { name: /^更多页签（\d+）$/ })
  await expect(more).toBeVisible()
  const folded = Number((await more.getAttribute('aria-label'))!.match(/\d+/)![0])
  await expect(more).toHaveText(`…${folded}`)
  await expect(tabsOf(page)).toHaveCount(order.length - folded)
  // 条上的页签都带全部页签里的位置与总数。
  await expect(tabsOf(page).first()).toHaveAttribute('aria-setsize', '4')
  await more.click()
  const hiddenItem = page.getByRole('menuitem').last()
  const picked = (await hiddenItem.textContent())!
  await hiddenItem.click()
  // 选中后「市场深度」可能反过来被收起，这一格改按「…N」按钮认。
  const selected = panes(page)
    .filter({ has: page.getByRole('button', { name: /^更多页签（\d+）$/ }) })
    .getByRole('tab', { selected: true })
  await expect(selected).toHaveAttribute('aria-label', picked)
  await expect(selected).toHaveAttribute('aria-setsize', '4')

  // 交易模板右上格（订单簿、交易、自选）与工具条同一行时，末项也完整在页签条里（#2365 审查：交易台曾另限页签条的宽）。
  await page.setViewportSize({ width: 2300, height: 900 })
  await newFromTemplate(page, '交易')
  const market = page.getByRole('main').getByRole('tablist', { name: '格子内的面板' }).filter({ hasText: '订单簿' })
  await expect(market.getByRole('tab')).toHaveCount(3)
  await expect.poll(() => market.evaluate((list) => list.scrollWidth - list.clientWidth)).toBeLessThanOrEqual(0)
})

test('head-rows-toolless: 没有工具条的格子（选中 tools 为空的面板）页签放不下也收进「…N」，当前页签始终可见（#2357 审查）', async ({
  page,
}) => {
  await defaultTabs(page)
  const pane = panes(page).filter({ has: page.getByRole('tab', { name: '市场深度' }) })
  // 面板菜单把「对象树」（tools 为空）加进右下格：第 5 个页签；选中它，这一格没有工具条。
  // （原来用「数据」，#2789 给它加了「页」的分段工具，不再是没有工具条的面板。）
  // 右键点当前页签开面板菜单：四个页签铺满了标题栏，没有空白可点；点别的页签是先切过去、不出菜单。
  await pane.getByRole('tab', { selected: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '添加面板' }).click()
  await page.getByRole('menuitem', { name: '对象树', exact: true }).click()
  await expect(tabsOf(page)).toHaveCount(5)
  await pane.getByRole('tab', { name: '对象树', exact: true }).click()
  await expect(pane.getByRole('toolbar', { name: '面板工具条' })).toHaveCount(0)
  // 拖窄右栏：一行里没有工具条，页签自己也放不下，收进「…N」；当前页签始终在条上。
  const splitter = page.getByRole('separator', { name: '调整左右分割线' })
  const grip = await boxOf(splitter)
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(1400, grip.y + 100, { steps: 10 })
  await page.mouse.up()
  // 这一格收得只剩当前页签，「市场深度」也进了「…」：往下按「…N」按钮认格子。
  const more = page.getByRole('button', { name: /^更多页签（\d+）$/ })
  const folding = panes(page).filter({ has: more })
  await expect(more).toBeVisible()
  const folded = Number((await more.getAttribute('aria-label'))!.match(/\d+/)![0])
  await expect(more).toHaveText(`…${folded}`)
  await expect(tabsOf(page)).toHaveCount(5 - folded)
  await expect(folding.getByRole('tab', { selected: true })).toBeVisible()
  await expect(folding.getByRole('tab', { selected: true })).toHaveAttribute('aria-setsize', '5')
})

test('merge-to-tabs: 面板菜单里让自选那格跟下边的品种详情合并：少一格，两个面板并成标签、自选在前并选中', async ({
  page,
}) => {
  const { spare } = await defaultTabs(page)
  const before = await panes(page).count()
  const spot = await grabPoint(spare)
  await page.mouse.click(spot.x, spot.y, { button: 'right' })
  await page.getByRole('menuitem', { name: '拆分与合并' }).click()
  await page.getByRole('menuitem', { name: '跟下边的格子合并' }).click()
  await expect(panes(page)).toHaveCount(before - 1)
  const merged = panes(page).filter({ has: page.getByRole('tab', { name: /^自选/ }) })
  await expect(merged).toHaveCount(1)
  const tabs = merged.getByRole('tablist', { name: '格子内的面板' }).getByRole('tab')
  await expect(tabs.locator('.kc-widget-tab-label')).toHaveText(['自选', '品种详情'])
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  // 原来那一格的四个页签不动。
  await expect(panes(page).filter({ has: page.getByRole('tab', { name: /^市场深度/ }) })).toHaveCount(1)
})

test('maximize-key: 焦点在自选的搜索框里按 Alt+Enter 不最大化；点一下格子再按就最大化，再按还原', async ({ page }) => {
  const { spare } = await defaultTabs(page)
  const before = await panes(page).count()
  const search = spare.getByRole('searchbox', { name: /里搜索/ })
  await search.click()
  await page.keyboard.press('Alt+Enter')
  // 按完接着打一个字：字出现时前一个键要是改了布局，那一次渲染也早画完了，下面「格子一个不少」才算数。
  await page.keyboard.type('Z')
  await expect(search).toHaveValue('Z')
  await expect(search).toBeFocused()
  await expect(panes(page)).toHaveCount(before)
  await expect(spare.getByRole('button', { name: '还原' })).toHaveCount(0)

  // 点标题栏里没有控件的空白处（标题 h2 是读屏用的隐藏元素，用户点不到它），焦点离开搜索框。
  const spot = await grabPoint(spare)
  await page.mouse.click(spot.x, spot.y)
  await expect(search).not.toBeFocused()
  await page.keyboard.press('Alt+Enter')
  await expect(panes(page)).toHaveCount(1)
  await expect(spare.getByRole('button', { name: '还原' })).toBeVisible()
  // 最大化的那格占满整个工作区。
  const canvas = await boxOf(page.locator('.kc-workspace-canvas'))
  await expect
    .poll(async () => Math.round((await boxOf(spare)).width))
    .toBeGreaterThanOrEqual(Math.round(canvas.width) - 4)

  await page.keyboard.press('Alt+Enter')
  await expect(panes(page)).toHaveCount(before)
  await expect(spare.getByRole('button', { name: '还原' })).toHaveCount(0)
})

test('cross-pane-first: 把别的格子的标题拖到标签条最前面（第一个标签的左半）：插到第 0 位', async ({ page }) => {
  const { order, spare, spareName } = await defaultTabs(page)
  const first = await boxOf(tabsOf(page).nth(0))
  const from = await grabPoint(spare!)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 2, from.y, { steps: 1 })
  await page.mouse.move(first.x + 6, first.y + first.height / 2, { steps: 12 })
  await expect(line(page)).toBeVisible()
  await expect.poll(async () => Math.abs((await boxOf(line(page))).x - first.x)).toBeLessThan(3)
  await page.mouse.up()
  await expect(labelsOf(page)).toHaveText([spareName, ...order])
  await expect(tabsOf(page).nth(0)).toHaveAttribute('aria-selected', 'true')
})

withLane('分隔线吸附：双图旁的横线对齐后，上段竖线独立拖动再吸回，下图不变', async ({ page, lane: _lane }) => {
  await page.setViewportSize({ width: 1746, height: 866 })
  const archive = JSON.parse(readFileSync(new URL('./fixtures/trading-desk-archive.json', import.meta.url), 'utf8'))
  const layout = archive.workspaces[0].layout
  const [top, watch, details, bottom] = layout.panes
  bottom.widgets = [{ ...top.widgets[0], id: bottom.widgets[0].id }]
  const column = (ratio: number, ids: string[]) => ({
    kind: 'split',
    axis: 'column',
    ratio,
    defaultRatio: ratio,
    children: ids.map((instanceId) => ({ kind: 'pane', instanceId })),
  })
  layout.tree = {
    kind: 'split',
    axis: 'row',
    ratio: 0.68,
    defaultRatio: 0.68,
    children: [column(0.47742, [top.id, bottom.id]), column(0.475218, [watch.id, details.id])],
  }
  await page.addInitScript((data) => localStorage.setItem('katana.console.workspace.v1', data), JSON.stringify(archive))
  await openApp(page, '/', { firstScreen: true })
  await page.getByRole('button', { name: '连接模拟行情' }).first().click({ timeout: 5000 })
  const charts = page.locator('.kv-chart')
  await expect(charts).toHaveCount(2)
  const widths = () => charts.evaluateAll((nodes) => nodes.map((n) => n.clientWidth))
  const horizontal = page.getByRole('separator', { name: '调整上下分割线' })
  const vertical = page.getByRole('separator', { name: '调整左右分割线' })
  const center = async (line: Locator) => {
    const box = (await line.boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  await expect(vertical).toHaveCount(2)
  const left = await center(horizontal.first())
  const right = await center(horizontal.last())
  await page.mouse.move(right.x, right.y)
  await page.mouse.down()
  await page.mouse.move(right.x, left.y + 75, { steps: 8 })
  await page.mouse.up()
  await expect(vertical).toHaveCount(1)
  const separate = await center(horizontal.last())
  await page.mouse.move(separate.x, separate.y)
  await page.mouse.down()
  await page.mouse.move(right.x, left.y + 3, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await center(horizontal.last())).y - left.y)).toBeLessThan(1)
  await expect(vertical).toHaveCount(2)
  const fullyVisible = () =>
    charts.evaluateAll(
      (nodes) =>
        nodes.length === 2 &&
        nodes.every((node) => {
          for (let element: Element | null = node; element; element = element.parentElement) {
            if (Number(getComputedStyle(element).opacity) < 1) return false
          }
          return true
        }),
    )
  await expect.poll(fullyVisible).toBe(true)
  const original = await widths()
  const upper = await center(vertical.first())
  // 从自选固定列一侧抓线，验证整条命中区都能拖。
  await page.mouse.move(upper.x + 2, upper.y)
  await page.mouse.down()
  await page.mouse.move(upper.x - 90, upper.y, { steps: 8 })
  await expect.poll(widths).toEqual([original[0] - 90, original[1]])
  await page.mouse.up()
  // 松手时下图与自选换挂载点。不能重新播放入场动画，等动画结束再查会漏掉闪烁。
  expect(await fullyVisible()).toBe(true)
  await expect.poll(widths).toEqual([original[0] - 90, original[1]])
  const moved = await center(vertical.first())
  await page.mouse.move(moved.x, moved.y)
  await page.mouse.down()
  await page.mouse.move(upper.x - 3, upper.y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(widths).toEqual(original)
  await expect(horizontal).toHaveCount(2)
  const end = await center(horizontal.last())
  await page.mouse.move(end.x, end.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y - 50, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await center(horizontal.last())).y - (end.y - 50))).toBeLessThan(1)
  expect(Math.abs((await center(horizontal.first())).y - left.y)).toBeLessThan(1)
})
