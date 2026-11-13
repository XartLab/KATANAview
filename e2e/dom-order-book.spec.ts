// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 品种块的快速搜索顶上列最近选过的品种（#882，OpenMarket 订单簿的「最近 5 个品种」）。
// 经测试台的品种块真的点选，读用户看得见的：最近品种的次序、条数、点一下换回去。

test.use({ viewport: { width: 1200, height: 700 } })

const HEIGHT = 700
async function open(page: Page) {
  await openPanel(page, { kind: 'dom', width: 1200, height: HEIGHT, toolbar: true })
  await expect(page.locator('.kc-dom-rows')).toHaveAccessibleDescription(/买一 /, { timeout: 10_000 })
}

test('最近品种：品种块的快速搜索顶上列最近选过的品种，最新的在前、不重复、最多 5 个，点一下换回去', async ({
  page,
}) => {
  await open(page)
  const block = page.locator('.kc-symbol-block')
  const popup = page.getByRole('dialog', { name: '快速换品种' })
  const recents = popup.getByRole('group', { name: '最近品种' })
  const openQuick = async () => {
    await block.hover()
    await expect(popup).toBeVisible()
  }
  // 还没选过：不列。
  await openQuick()
  await expect(recents).toHaveCount(0)
  await page.mouse.move(5, 5)
  await expect(popup).toBeHidden()
  const picked: string[] = []
  const pickRow = async (index: number) => {
    await openQuick()
    await popup.locator('.kc-qs-row').nth(index).click()
    await expect(popup).toBeHidden()
    const symbols = await page.evaluate(() =>
      window.panelHarness.actions.flatMap((action) =>
        action.type === 'symbol' && action.symbol ? [action.symbol] : [],
      ),
    )
    picked.push(symbols.at(-1)!)
  }
  const listed = async () => {
    await openQuick()
    await expect(recents).toBeVisible()
    const refs = await recents
      .locator('.kc-qs-recent')
      .evaluateAll((items) => items.map((item) => item.getAttribute('title')))
    await page.mouse.move(5, 5)
    await expect(popup).toBeHidden()
    return refs
  }
  for (const index of [0, 1, 2]) await pickRow(index)
  expect(new Set(picked).size).toBe(3)
  expect(await listed()).toEqual([...picked].reverse())
  // 再选三个：最多 5 个，最老的挤掉。
  for (const index of [3, 4, 5]) await pickRow(index)
  expect(new Set(picked).size).toBe(6)
  expect(await listed()).toEqual([...picked].reverse().slice(0, 5))
  // 点最近里排第三的那个：换成它，它挪到最前，其余次序不变。
  const before = await listed()
  await openQuick()
  await recents.getByRole('button', { name: `换成 ${before[2]}` }).click()
  await expect(popup).toBeHidden()
  expect(await listed()).toEqual([before[2], before[0], before[1], before[3], before[4]])
})
