// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 删除分组连同品种前先确认（#1060）：分组菜单里「删除分组和其中 N 个品种」先弹确认框，取消什么都不删，点「删除」才把分组和品种一起删；
// 「删除分组（品种留下）」不丢东西，照旧直接删、不问。看用户看得到的：表里的行、确认框、提示语，以及测试台宿主里的列表本身。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = [
  {
    id: 'w-main',
    name: '主力',
    items: [
      { type: 'symbol', ref: SIMS[0] },
      { type: 'section', id: 's-tech', name: '科技', collapsed: false },
      { type: 'symbol', ref: SIMS[1] },
      { type: 'symbol', ref: SIMS[2] },
      { type: 'section', id: 's-keep', name: '留着', collapsed: false },
      { type: 'symbol', ref: SIMS[3] },
    ],
    sort: null,
  },
]
const rows = (page: Page) => page.locator('.kc-wl-row')
const section = (page: Page, id: string) => page.locator(`.kc-wl-section[data-section="${id}"]`)
const stored = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.watchlists()[0].items.map((item) => (item.type === 'section' ? `|${item.name}` : item.ref)),
  )
const sectionMenu = (page: Page) => page.getByRole('menu', { name: '自选分组菜单' })

test('watchlist-remove-section：删除分组连同品种先确认，取消不删，确认才删；品种留下的那项不问', async ({ page }) => {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists, height: 360 })
  await expect(rows(page)).toHaveCount(4)
  const before = ['SIM1USDT-PERP.SIM', '|科技', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', '|留着', 'SIM4USDT.SIM']
  await expect.poll(() => stored(page)).toEqual(before)

  // 分组菜单里点「删除分组和其中 2 个品种」：弹确认框，问的就是这一句；表里一行都没少。
  await section(page, 's-tech').click({ button: 'right' })
  await sectionMenu(page).getByRole('menuitem', { name: '删除分组和其中 2 个品种' }).click()
  const dialog = page.getByRole('dialog', { name: '删除分组「科技」和其中 2 个品种？' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '删除', exact: true })).toBeVisible()
  await expect(rows(page)).toHaveCount(4)

  // 取消：框关了，分组和品种都还在，列表本身没变。
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(section(page, 's-tech')).toBeVisible()
  await expect(rows(page)).toHaveCount(4)
  await expect.poll(() => stored(page)).toEqual(before)

  // 再来一次，点「删除」：分组和其中两个品种都没了，说一句删了什么。
  await section(page, 's-tech').click({ button: 'right' })
  await sectionMenu(page).getByRole('menuitem', { name: '删除分组和其中 2 个品种' }).click()
  await dialog.getByRole('button', { name: '删除', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(section(page, 's-tech')).toHaveCount(0)
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('.kc-wl-message')).toHaveText('已删分组「科技」和其中 2 个品种')
  await expect.poll(() => stored(page)).toEqual(['SIM1USDT-PERP.SIM', '|留着', 'SIM4USDT.SIM'])

  // 「删除分组（品种留下）」不丢东西：不弹框，分组直接没了，品种还在。
  await section(page, 's-keep').click({ button: 'right' })
  await sectionMenu(page).getByRole('menuitem', { name: '删除分组（品种留下）' }).click()
  await expect(section(page, 's-keep')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(rows(page)).toHaveCount(2)
  await expect.poll(() => stored(page)).toEqual(['SIM1USDT-PERP.SIM', 'SIM4USDT.SIM'])
})
