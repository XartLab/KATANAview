// SPDX-License-Identifier: AGPL-3.0-only
import { fillDateTime } from '../date-time-input'
import { A_SHARE_EVENING, board, connectSim, expectClean, newFromTemplate, openTab, tile } from './ashare-kit'
import { expect, journeyStep, observe, test } from './verify-kit'

// 旅程「看板工作台」（`pnpm verify drive fupanba-workbench`，#2200、#2164；功能地图 fupanba-workbench）：在「A 股盘面」「龙虎榜」两张看板上走工作台功能：
// 点一行联动（品种、板块、交易日）、看原数与来源时点、编辑布局（换位、加页签、移除）、组件库（搜、加）、断开数据源每格写原因。
// 对照表：fupanba.md 的 Z80、Z81、Z84、Z85、Z86。
test.use({ laneTime: A_SHARE_EVENING })

test('看板工作台：联动、原数与来源、编辑布局、组件库、取不到写原因', async ({ page, diagnostics }) => {
  test.setTimeout(120_000)

  await journeyStep(page, '打开应用、连上模拟行情、新建「龙虎榜」', async () => {
    await connectSim(page)
    await newFromTemplate(page, '龙虎榜')
  })

  await journeyStep(page, '联动：点榜上一只票，席位格跟着换品种', async () => {
    const list = tile(page, 'list')
    const seats = tile(page, 'seats')
    await expect(list.locator('[data-row]'), '龙虎榜三行').toHaveCount(3, { timeout: 30_000 })
    await expect(seats, '没选票时席位格写怎么选').toContainText('选择一个品种看「龙虎榜席位」')
    await list.locator('[data-row]').first().click()
    await expect(seats.locator('.kc-an-badge').first(), '点了一行，席位格出买入榜').toBeVisible()
    expect(new Set(await seats.locator('.kc-an-badge').allTextContents()), '席位分买入榜与卖出榜').toEqual(
      new Set(['买入榜', '卖出榜']),
    )
  })

  await journeyStep(page, '新建「A 股盘面」', async () => {
    await newFromTemplate(page, 'A 股盘面')
    await expect(tile(page, 'ladder').getByText('模拟沪主板'), '梯队有数').toBeVisible({ timeout: 30_000 })
    await expect(tile(page, 'ladder').getByText('模拟创业板'), '梯队里本来有创业板这一行').toBeVisible()
  })

  await journeyStep(page, '联动：点板块筛梯队、换交易日换数', async () => {
    const boards = tile(page, 'boards')
    const ladder = tile(page, 'ladder')
    await boards.getByRole('combobox', { name: '板块类型' }).click()
    await page.getByRole('option', { name: '行业', exact: true }).click()
    await boards.getByRole('gridcell', { name: '机器人' }).click()
    await expect(ladder.getByText('模拟沪主板'), '点了机器人，梯队只剩机器人行业的沪主板').toBeVisible()
    await expect(ladder.getByText('模拟创业板'), '半导体行业的创业板被筛掉了').toHaveCount(0)
    await fillDateTime(page.locator('.kc-pane'), '交易日的日期', '2026-09-29')
    await expect(ladder.getByText('2 板', { exact: true }), '换到 9 月 29 日，梯队最高 2 板').toBeVisible()
    await expect(ladder.getByText('3 板', { exact: true }), '3 板没了').toHaveCount(0)
  })

  await journeyStep(page, '数据来源与时点：格底一行来源，原数写来源与数据时点', async () => {
    const breadth = tile(page, 'breadth')
    await expect(breadth.locator('.kc-board-source'), '每格格底一行来源').toHaveText(
      /^SOURCE · 模拟行情 · \d+ 秒刷新 · 非官方 API$/,
    )
    const ladder = tile(page, 'ladder')
    await ladder.getByRole('button', { name: /的原数$/ }).click()
    for (const label of ['来源', '数据时点', '拿得到的时刻'])
      await expect(ladder.getByText(label, { exact: true }).first(), `原数里写了「${label}」`).toBeVisible()
    await expect(ladder.getByText('2026-09-29').first(), '数据时点是所选的交易日').toBeVisible()
    await ladder.getByRole('button', { name: /的原数$/ }).click()
    await expect(ladder.locator('[data-row]').first(), '再点一下回到表').toBeVisible()
  })

  await journeyStep(page, '编辑布局：拖格头换位置', async () => {
    await page.getByRole('button', { name: '编辑布局' }).click()
    await expect(page.getByRole('button', { name: '编辑布局' }), '编辑布局按下去了').toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const movers = tile(page, 'movers')
    const before = (await movers.boundingBox())!
    const head = (await movers.locator('.kc-board-tile-head').boundingBox())!
    const target = (await tile(page, 'boards').boundingBox())!
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2)
    await page.mouse.down()
    await page.mouse.move(head.x + head.width / 2 + 10, head.y - 40, { steps: 5 })
    await page.mouse.move(target.x + 60, target.y + 20, { steps: 15 })
    await page.mouse.up()
    await expect
      .poll(async () => (await movers.boundingBox())!.y, { message: '「涨幅榜」拖到了上面，位置变了' })
      .toBeLessThan(before.y)
    await observe('涨幅榜拖动前后的位置', [
      [before.x, before.y],
      [(await movers.boundingBox())!.x, (await movers.boundingBox())!.y],
    ])
  })

  await journeyStep(page, '组件库：搜、给一格加页签、新开一格、移除', async () => {
    const tiles = board(page).locator('.kc-board-tile')
    const count = await tiles.count()
    // 给「市场宽度」这一格加页签。
    const breadth = tile(page, 'breadth')
    const tabsBefore = await breadth.getByRole('tab').count()
    await breadth.getByRole('button', { name: /这一格加页签$/ }).click()
    const library = page.getByRole('complementary', { name: '组件库' })
    await expect(library, '组件库从右边出来').toBeVisible()
    await library.getByRole('textbox', { name: '搜索组件' }).fill('龙虎榜')
    const items = library.locator('.kc-board-library-item')
    await expect(items, '搜龙虎榜只剩龙虎榜相关的').not.toHaveCount(0)
    for (const text of await items.allInnerTexts()) expect(text, '每一项名字或描述里有龙虎榜').toContain('龙虎榜')
    await library.getByRole('textbox', { name: '搜索组件' }).fill('恐贪')
    await expect(library.getByText('没有匹配的组件'), '还没接数据源的占位模块（恐贪指数）不列在库里').toBeVisible()
    await library.getByRole('textbox', { name: '搜索组件' }).fill('龙虎榜')
    await items.first().click()
    await expect(library, '加页签后抽屉收起').toHaveCount(0)
    await expect(breadth.getByRole('tab'), '这一格多了一个页签').toHaveCount(tabsBefore === 0 ? 2 : tabsBefore + 1)
    // 新开一格。
    await page.getByRole('button', { name: '添加组件' }).first().click()
    await page.getByRole('textbox', { name: '搜索组件' }).fill('龙虎榜')
    await page.locator('.kc-board-library-item').first().click()
    await expect(tiles, '看板多了一格').toHaveCount(count + 1)
    await page.getByRole('button', { name: '关闭组件库' }).click()
    // 移除刚加的那一格。
    const added = tiles.last()
    await added.getByRole('button', { name: /^移除/ }).click()
    await expect(tiles, '移除后回到原来的格数').toHaveCount(count)
    await page.getByRole('button', { name: '编辑布局' }).click()
    await expect(page.getByRole('button', { name: '编辑布局' }), '点完成布局，退出编辑').toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  await journeyStep(page, '取不到：断开数据源，每格写原因，不写 0 也不留旧数', async () => {
    await page.getByRole('button', { name: /个连接/ }).click()
    await page.getByRole('button', { name: '管理连接…' }).click()
    await page.getByRole('button', { name: '断开 sim 公开行情' }).click()
    await page.keyboard.press('Escape')
    await expect(board(page).locator('.kc-board-banner'), '看板顶上写没连数据源').toContainText('未连接 A 股数据源')
    for (const id of ['strip', 'boards', 'ladder', 'changes', 'breadth', 'movers', 'active']) {
      const cell = tile(page, id)
      await expect(cell.locator('.kc-board-lack-text'), `「${id}」这一格写没有数据源提供`).toContainText(
        '没有数据源提供',
        { timeout: 30_000 },
      )
      await expect(cell.locator('[data-col]'), `「${id}」没有留着旧数`).toHaveCount(0)
    }
    await openTab(tile(page, 'boards'), '题材热点')
    await expect(tile(page, 'boards').locator('.kc-board-lack-text'), '换页签也一样写原因').toContainText(
      '没有数据源提供',
    )
  })

  await expectClean(page, diagnostics.pageErrors)
})
