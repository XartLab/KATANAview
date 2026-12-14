// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, column, expectClean, hasLaneData, openTemplate, tile } from './ashare-kit'
import { expect, journeyStep, observe, test } from './verify-kit'

// 旅程「题材异动」（`pnpm verify drive fupanba-theme-moves`，#2200、#2164；功能地图 fupanba-theme-moves）：从模板新建「题材异动」，
// 题材按涨停家数排，涨停一只一行带原因。对照表：fupanba.md 的 Z17。车道没有资金流向：这一格照实记「车道缺数据」，Z04 不挂。
test.use({ laneTime: A_SHARE_EVENING })

test('题材异动：题材按涨停家数排，涨停一只一行带原因', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '题材异动')

  await journeyStep(page, '五格都在', async () => {
    for (const [id, name] of [
      ['strip', '市场状态'],
      ['breadth', '市场宽度'],
      ['flow', '资金流向'],
      ['themes', '题材热点'],
      ['feed', '最新涨停'],
    ] as const)
      await expect(tile(page, id), `题材异动里有「${name}」这一格`).toBeVisible()
  })

  await journeyStep(page, '题材按涨停家数从多到少排', async () => {
    const themes = tile(page, 'themes')
    await expect(themes.locator('[data-row]'), '两个题材').toHaveCount(2, { timeout: 30_000 })
    const names = await column(themes, '题材')
    const counts = (await column(themes, '涨停')).map(Number)
    await observe('题材与涨停只数', { names, counts })
    expect(names, '题材名').toEqual(['模拟题材 A', '模拟题材 B'])
    expect(counts, '涨停只数从多到少').toEqual([2, 1])
    expect(await column(themes, '最高板'), '每个题材写最高板').toEqual(['3', '3'])
    expect(await column(themes, '龙头'), '每个题材写龙头').toEqual(['模拟沪主板', '模拟沪主板'])
  })

  await journeyStep(page, '涨停一只一行，第二行是原因', async () => {
    const rows = tile(page, 'feed').locator('.kc-an-feed li')
    await expect(rows, '两只涨停，一只一行').toHaveCount(2)
    await expect(rows.nth(0).locator('.kc-an-feed-name'), '第一只').toHaveText('模拟沪主板')
    await expect(rows.nth(0).locator('.kc-an-feed-detail'), '第一只写着涨停原因').toHaveText('模拟题材 A+模拟题材 B')
    await expect(rows.nth(1).locator('.kc-an-feed-name'), '第二只').toHaveText('模拟创业板')
    await expect(rows.nth(1).locator('.kc-an-feed-detail'), '第二只写着涨停原因').toHaveText('模拟题材 A')
    await expect(rows.nth(0).locator('.kc-an-feed-value'), '涨幅带正号').toHaveText('+10.00%')
  })

  await journeyStep(page, '车道里没有数据的格子照实写原因', async () => {
    await hasLaneData(tile(page, 'flow'), '资金流向')
  })

  await expectClean(page, diagnostics.pageErrors)
})
