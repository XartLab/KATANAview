// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { chartBar, expect, openAndConnect, test } from './app'

// J12 多屏与恢复（docs/product/journeys.md，产品稿场景 8）：参考 ATAS、OpenMarket 的工作区。从全新浏览器起，
// 把图表从格子头部的窗口菜单开进新窗口（同一个浏览器里的第二个窗口：共用存储、锁和广播通道），在原窗口的自选里换品种，
// 新窗口里同组的图跟着换；关掉新窗口再从工作区菜单开回来、整页刷新，两个窗口的布局都还在。
// 断言的都是用户看到的：图表头部的品种、工作区标签、面板标题。后台的窗口不出帧，切到哪个窗口操作就先 bringToFront。

const symbolOf = (page: Page) => chartBar(page).getByRole('button', { name: /^品种：/ })
const workspaceOf = (page: Page) => new URL(page.url()).hash.replace('#/w/', '')

/** 命令搜索（Ctrl / ⌘ + K）里搜这个名字，返回「切换工作区」的那一行（#2295：别的窗口开着的工作区切不过去，不列）。 */
async function switchRow(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+K')
  const search = page.getByRole('dialog', { name: '命令搜索' })
  await search.getByRole('combobox').fill(name)
  return search.getByRole('option').filter({ hasText: '切换工作区' }).filter({ hasText: name })
}

test('J12 多屏与恢复', async ({ page, lane }) => {
  test.setTimeout(120_000)
  // 新窗口不经夹具开，要自己接上这条流程的车道（跟夹具给第一个窗口放的是同一份）。
  await page.context().addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve(endpoint),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, lane.endpoint)
  const rows = page.getByRole('region', { name: /^自选/ }).getByRole('row')
  let popup: Page | undefined
  const popupOf = () => popup!

  await test.step('1. 把一块面板拖进新窗口，联动跨窗口生效', async () => {
    await openAndConnect(page)
    await expect(symbolOf(page)).toHaveAccessibleName(/SIM1USDT-PERP\.SIM/)
    const opened = page.context().waitForEvent('page')
    await chartBar(page).locator('.kc-pane-actions').click({ button: 'right' })
    await page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitem', { name: '在新窗口中打开' }).click()
    popup = await opened
    await popup.waitForLoadState()
    await popup.bringToFront()
    await expect(symbolOf(popup)).toHaveAccessibleName(/SIM1USDT-PERP\.SIM/, { timeout: 20_000 })
    expect(workspaceOf(popup)).not.toBe(workspaceOf(page))

    await page.bringToFront()
    await rows.filter({ hasText: 'SIM2USDT' }).click()
    await expect(symbolOf(page)).toHaveAccessibleName(/SIM2USDT-PERP\.SIM/)
    await popup.bringToFront()
    await expect(symbolOf(popup)).toHaveAccessibleName(/SIM2USDT-PERP\.SIM/)
  })

  await test.step('2. 关掉这个窗口再从工作区菜单打开，面板和工作区都还是原来那个', async () => {
    const id = workspaceOf(popupOf())
    // 新窗口里是从图表复制出来的新工作区，排在默认工作区后面。
    const tabs = popupOf().getByRole('navigation', { name: '工作区' })
    const tab = tabs.getByRole('link', { name: '工作区 2', exact: true })
    await expect(tab).toBeVisible()
    await expect(tab).toHaveAttribute('aria-current', 'page')
    // 新窗口开着工作区 2：原窗口的命令搜索里没有「切换到工作区 2」；新窗口关了，这一行回来。
    await page.bringToFront()
    await expect(await switchRow(page, '工作区 2')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await popupOf().close()
    await page.bringToFront()
    await expect(await switchRow(page, '工作区 2')).toBeVisible()
    await page.keyboard.press('Escape')
    const opened = page.context().waitForEvent('page')
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: /^工作区/ }).hover()
    await page.getByRole('menuitemcheckbox', { name: /工作区 2/ }).hover()
    await page.getByRole('menuitem', { name: '在新窗口打开：工作区 2' }).click()
    popup = await opened
    await popup.waitForLoadState()
    await popup.bringToFront()
    expect(workspaceOf(popup)).toBe(id)
    await expect(symbolOf(popup)).toHaveAccessibleName(/SIM2USDT-PERP\.SIM/, { timeout: 20_000 })
  })

  await test.step('3. 整页刷新后两个窗口的布局都恢复', async () => {
    const [main, second] = [workspaceOf(page), workspaceOf(popupOf())]
    await page.reload()
    await popupOf().reload()
    await page.bringToFront()
    expect(workspaceOf(page)).toBe(main)
    await expect(symbolOf(page)).toHaveAccessibleName(/SIM2USDT-PERP\.SIM/, { timeout: 20_000 })
    await expect(page.getByRole('region', { name: /^自选/ })).toBeVisible()
    await expect(page.getByRole('region', { name: /^市场深度/ })).toBeVisible()
    await popupOf().bringToFront()
    expect(workspaceOf(popupOf())).toBe(second)
    await expect(symbolOf(popupOf())).toHaveAccessibleName(/SIM2USDT-PERP\.SIM/, { timeout: 20_000 })
    await expect(popupOf().locator('.kc-pane')).toHaveCount(1)
  })

  await test.step('4. 搜索保持打开，关掉另一个窗口后可直接切回原图表', async () => {
    const second = popupOf().url()
    await page.bringToFront()
    await rows.filter({ hasText: 'SIM1USDT' }).click()
    await popupOf().bringToFront()
    await expect(symbolOf(popupOf())).toHaveAccessibleName(/SIM1USDT-PERP\.SIM/)
    await page.bringToFront()
    const row = await switchRow(page, '工作区 2')
    await expect(row).toHaveCount(0)
    // 原窗口已经在前台，不靠重新聚焦或重开搜索触发刷新。
    await popupOf().close()
    await expect(row).toBeVisible()
    await row.click()
    await expect(page).toHaveURL(second)
    await expect(page.locator('.kc-pane')).toHaveCount(1)
    await expect(symbolOf(page)).toHaveAccessibleName(/SIM1USDT-PERP\.SIM/)
  })
})
