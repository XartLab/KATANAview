// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 菜单最多两层（#1832，用户 2026-11-13 定）：主菜单、新建、格子右键里点开的二级菜单里不再有往下的箭头；
// 二级箭头在各菜单里画法一致；面板目录是一张带搜索的平铺列表，不是「分组 › 面板」的两层。
// 走完整界面（同 main-menu.spec.ts），断言用户看到的：箭头的位置与大小、搜索后剩下的行、点一行开出的面板。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
})

const openMainMenu = (page: Page) => page.getByRole('button', { name: '打开菜单' }).click()

/** 一个二级触发器上的箭头：在右端、有宽高、可见。 */
async function arrowBox(trigger: Locator) {
  const arrow = trigger.locator('.k-pop-more')
  await expect(arrow).toBeVisible()
  // 量布局尺寸（offset*），不量 boundingBox：弹层打开时有 scale(0.97) 的升起动画，动画中途量的位置会差几个像素。
  const box = await trigger.evaluate((item) => {
    const mark = item.querySelector<HTMLElement>('.k-pop-more')!
    const itemRect = item.getBoundingClientRect()
    const markRect = mark.getBoundingClientRect()
    const scale = itemRect.width / (item as HTMLElement).offsetWidth
    return {
      right: ((item as HTMLElement).offsetWidth - (markRect.right - itemRect.left) / scale) | 0,
      width: Math.round(markRect.width / scale),
      height: Math.round(markRect.height / scale),
    }
  })
  expect(box.width).toBeGreaterThan(0)
  expect(box.height).toBeGreaterThan(0)
  // 箭头右缘离触发器右缘的距离，各菜单要一样（统一的 SubmenuArrow）。
  return { right: box.right, width: box.width }
}

test('主菜单的二级菜单：箭头统一，点开的二级菜单里没有再往下的箭头（学习并进了帮助）', async ({ page }) => {
  const main = page.getByRole('menu', { name: '主菜单' })
  const arrows = []
  // 「设置…」是一项、点了开设置窗（#1832 第 8 条），不是二级菜单，不带箭头。
  await openMainMenu(page)
  await expect(main.getByRole('menuitem', { name: '设置…', exact: true }).locator('.k-pop-more')).toHaveCount(0)
  // 对着菜单按 Esc：刚打开时焦点可能还没进菜单，按在 body 上不会关。
  await main.press('Escape')
  // 等主菜单收完再开下一次：收起动画中途点触发器会把它当成「关」。
  await expect(main).toHaveCount(0)
  for (const name of ['工作区', '帮助']) {
    // 每次重开主菜单：上一个二级菜单的弹层盖在主菜单上，悬停不到下一个触发器。
    await openMainMenu(page)
    await expect(main.getByRole('menuitem', { name: '学习' })).toHaveCount(0)
    const trigger = main.getByRole('menuitem', { name, exact: true })
    arrows.push(await arrowBox(trigger))
    await trigger.hover()
    const sub = page.getByRole('menu', { name, exact: true })
    await expect(sub).toBeVisible()
    await expect(sub.locator('.k-pop-more')).toHaveCount(0)
    // 二级开着 Esc 只收二级；等它收完（收起有 120ms 的淡出，期间它还是最上层）再按第二下收主菜单。
    await page.keyboard.press('Escape')
    await expect(sub).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(main).toHaveCount(0)
  }
  // 位置差在 1 像素内算一致（取整），宽度相同。
  const rights = arrows.map((a) => a.right)
  expect(Math.max(...rights) - Math.min(...rights), '各二级箭头离右缘的距离一致').toBeLessThanOrEqual(1)
  expect(new Set(arrows.map((a) => a.width)).size, '各二级箭头一样宽').toBe(1)
})

test('新建 › 新面板：一张带搜索的平铺列表，输入过滤，没有匹配时写出来，回车开出第一项', async ({ page }) => {
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  const list = page.getByRole('menu', { name: '新面板' })
  await expect(list).toBeVisible()
  // 平铺：列表里没有往下一层的箭头；搜索框一打开就有焦点（悬停打开时不用再点一下）。
  await expect(list.locator('.k-pop-more')).toHaveCount(0)
  const search = page.getByRole('combobox', { name: '搜索面板' }).or(page.getByLabel('搜索面板'))
  await expect(search).toBeFocused()
  const all = await list.getByRole('menuitem').count()
  expect(all).toBeGreaterThan(10)

  // 规格的验收：打「深度」，只剩名字里带「深度」的行，没有匹配项的分组小标题也收起；回车开出第一项（市场深度）。
  const groupsBefore = await list.locator('.k-pop-group').count()
  await page.keyboard.type('深度')
  await expect(list.getByRole('menuitem', { name: /^市场深度/ })).toBeVisible()
  expect(await list.getByRole('menuitem').count()).toBeLessThan(all)
  await expect(list.locator('.k-pop-group:visible')).not.toHaveCount(groupsBefore)
  for (const label of await list.locator('.k-pop-group:visible').all()) {
    const group = label.locator('xpath=..')
    await expect(group.getByRole('menuitem').first(), '留下的分组标题下面有匹配的行').toBeVisible()
  }

  await search.fill('不存在的面板名')
  await expect(page.getByText('没有匹配的面板')).toBeVisible()
  await expect(list.getByRole('menuitem')).toHaveCount(0)
  await expect(list.locator('.k-pop-group:visible')).toHaveCount(0)

  await search.fill('深度')
  await page.keyboard.press('Enter')
  await expect(
    page
      .getByRole('tab', { name: /^市场深度/ })
      .or(page.getByRole('region', { name: /^市场深度/ }))
      .first(),
  ).toBeVisible()
})

test('Esc：二级开着时只收这一级，焦点回父项；再按一次才收上一级（搜索框里直接按、悬停打开指针停在父项上，都一样）', async ({
  page,
}) => {
  // 搜索框里：悬停打开后焦点在搜索框，打了字，不先按方向键，直接 Esc。
  await page.getByRole('button', { name: '新建' }).click()
  const parent = page.getByRole('menu', { name: '新建' })
  const trigger = page.getByRole('menuitem', { name: /^新面板/ })
  await trigger.hover()
  const list = page.getByRole('menu', { name: '新面板' })
  const search = page.getByLabel('搜索面板')
  await expect(search).toBeFocused()
  await page.keyboard.type('提醒')
  await expect(search).toHaveValue('提醒')
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(parent).toBeVisible()
  await expect(trigger, '焦点回到父项').toBeFocused()
  await page.keyboard.press('Escape')
  await expect(parent).toHaveCount(0)

  // 悬停打开、指针停在父项上、焦点也还在父项上（普通二级，不抢焦点）：Esc 只收二级。
  await openMainMenu(page)
  const main = page.getByRole('menu', { name: '主菜单' })
  const help = main.getByRole('menuitem', { name: '帮助', exact: true })
  await help.hover()
  const sub = page.getByRole('menu', { name: '帮助', exact: true })
  await expect(sub).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sub).toHaveCount(0)
  await expect(main).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(main).toHaveCount(0)
})

test('Esc 快按两下：第二下落在正在淡出的二级上，也要收上一级（不被收起中的二级吞掉）', async ({ page }) => {
  await openMainMenu(page)
  const main = page.getByRole('menu', { name: '主菜单' })
  await main.getByRole('menuitem', { name: '帮助', exact: true }).hover()
  await expect(page.getByRole('menu', { name: '帮助', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(main).toHaveCount(0)
})

test('新面板目录的键盘与重开：↑↓ 移动高亮，Esc 只关二级不关上一级，移开再悬停回来搜索框是空的', async ({ page }) => {
  await page.getByRole('button', { name: '新建' }).click()
  const parent = page.getByRole('menu', { name: '新建' })
  const trigger = page.getByRole('menuitem', { name: /^新面板/ })
  await trigger.hover()
  const list = page.getByRole('menu', { name: '新面板' })
  const search = page.getByLabel('搜索面板')
  await expect(search).toBeFocused()

  await page.keyboard.type('提醒')
  await expect(list.getByRole('menuitem').first()).toBeVisible()
  // 清空后列表回到全部；↓ 把高亮移到下一行，↑ 移回来。
  await search.fill('')
  // Radix 的高亮移动是异步的（焦点在 setTimeout 里落下），所以轮询。
  const active = () => list.locator('[role="menuitem"][data-highlighted], [role="menuitemcheckbox"][data-highlighted]')
  const label = async () =>
    (await active().first().getAttribute('aria-label')) ?? (await active().first().textContent())
  await page.keyboard.press('ArrowDown')
  await expect(active()).toHaveCount(1)
  const first = await label()
  await page.keyboard.press('ArrowDown')
  await expect.poll(label).not.toBe(first)
  // 行尾的固定钮（menuitemcheckbox）不在 ↑ ↓ 的顺序里：走几步，高亮的始终是正文项。
  for (let step = 0; step < 4; step++) {
    await page.keyboard.press('ArrowDown')
    await expect(list.locator('[role="menuitemcheckbox"][data-highlighted]')).toHaveCount(0)
  }
  for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect.poll(label).toBe(first)

  // Esc 只收二级目录，上一级「新建」菜单还开着。
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(parent).toBeVisible()

  const hoverOther = async () => {
    // 二级弹层可能盖住「新标签」那一行的中心：指针移到它的左端。从触发器背离二级的方向分 8 步横向移开（真人的手不会瞬移）：
    // Radix 的安全三角只管朝二级走的指针，背离的指针一出触发器就收，不靠固定延时。
    const box = (await parent.getByRole('menuitem', { name: '新标签' }).boundingBox())!
    await page.mouse.move(box.x + 6, box.y + box.height / 2, { steps: 8 })
    await expect(list, '背离二级移开：很快收起（0 关），不是等一段固定延时').toHaveCount(0, { timeout: 400 })
  }
  // 打了字再移开、悬停回来：搜索框是空的，不留上一次的字。（指针还停在触发器上，先移开一下才会再触发悬停打开。）
  await hoverOther()
  await trigger.hover()
  await expect(search).toBeFocused()
  await page.keyboard.type('提醒')
  await expect(search).toHaveValue('提醒')
  await hoverOther()
  await expect(list).toHaveCount(0)
  await trigger.hover()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
})

test('格子右键 › 替换面板：同一张平铺目录；点一项把这一格换成它', async ({ page }) => {
  const pane = page.locator('.kc-pane-actions').first()
  await pane.click({ button: 'right' })
  const ctx = page.getByRole('menu', { name: '面板菜单' })
  await expect(ctx).toBeVisible()
  await expect(ctx.getByRole('menuitem', { name: '克隆面板' })).toBeVisible()
  const replace = ctx.getByRole('menuitem', { name: /^替换面板/ })
  await arrowBox(replace)
  await replace.hover()
  const list = page.getByRole('menu', { name: '替换面板' })
  await expect(list).toBeVisible()
  await expect(list.locator('.k-pop-more')).toHaveCount(0)
  await expect(page.getByLabel('搜索面板')).toBeFocused()
  await page.keyboard.type('提醒')
  await list
    .getByRole('menuitem', { name: /^提醒/ })
    .first()
    .click()
  await expect(page.getByRole('region', { name: /^提醒（窗格/ })).toBeVisible()
})

test('新建里「新面板 ›」的箭头跟主菜单的一样', async ({ page }) => {
  await openMainMenu(page)
  const main = await arrowBox(page.getByRole('menu', { name: '主菜单' }).getByRole('menuitem', { name: '帮助' }))
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '新建' }).click()
  const add = await arrowBox(page.getByRole('menuitem', { name: /^新面板/ }))
  expect(Math.abs(add.right - main.right)).toBeLessThanOrEqual(1)
  expect(add.width).toBe(main.width)
})
