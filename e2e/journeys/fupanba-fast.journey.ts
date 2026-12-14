// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, expectClean, openTemplate, tile } from './ashare-kit'
import { expect, journeyStep, observe, test } from './verify-kit'

// 旅程「快速涨跌」（`pnpm verify drive fupanba-fast`，#2200、#2164；功能地图 fupanba-fast）：从模板新建「快速涨跌」，
// 四条时间流并排：涨速、跌速、大单异动、全部盘口异动。对照表：fupanba.md 的 Z20。
test.use({ laneTime: A_SHARE_EVENING })

test('快速涨跌：四条时间流并排，各有异动', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '快速涨跌')

  await journeyStep(page, '四条时间流并排', async () => {
    const boxes = []
    for (const [id, name] of [
      ['up', '涨速'],
      ['down', '跌速'],
      ['big', '大单异动'],
      ['all', '盘中异动'],
    ] as const) {
      await expect(tile(page, id).locator('.kc-board-tile-title'), `第 ${boxes.length + 1} 条是「${name}」`).toHaveText(
        name,
      )
      boxes.push((await tile(page, id).boundingBox())!)
    }
    await observe(
      '四条时间流的位置与大小',
      boxes.map((box) => [box.x, box.y, box.width, box.height]),
    )
    for (const box of boxes) {
      expect(box.height, '每条都占满一屏的高').toBeGreaterThan(500)
      expect(box.y, '四条在同一行').toBe(boxes[0]!.y)
    }
    expect(
      boxes.map((box) => box.x),
      '从左到右依次排开',
    ).toEqual(boxes.map((box) => box.x).sort((a, b) => a - b))
    expect(boxes[0]!.x + boxes[0]!.width, '一条紧挨着下一条').toBeLessThanOrEqual(boxes[1]!.x + 1)
  })

  await journeyStep(page, '各条里是对的异动', async () => {
    await expect(tile(page, 'up').locator('.kc-an-feed li'), '涨速一条').toHaveCount(1)
    await expect(tile(page, 'up').locator('.kc-an-feed li').first(), '涨速里是火箭发射，涨幅带正号').toContainText(
      '火箭发射',
    )
    await expect(tile(page, 'up').locator('.kc-an-feed-value').first()).toHaveText('+6.50%')
    await expect(tile(page, 'down').locator('.kc-an-feed li').first(), '跌速里是高台跳水').toContainText('高台跳水')
    const big = tile(page, 'big').locator('.kc-an-feed li')
    await expect(big, '大单异动两条').toHaveCount(2)
    await expect(big.first(), '大单里最新的是大笔卖出，跌幅带负号').toContainText('大笔卖出')
    await expect(big.first().locator('.kc-an-feed-value')).toHaveText('−3.40%')
    await expect(big.nth(1), '再往下是大笔买入').toContainText('大笔买入')
    const all = tile(page, 'all')
    await expect(all.getByRole('combobox', { name: '看哪一类' }), '全部盘口异动默认看全部').toContainText('全部')
    const rows = all.locator('.kc-an-feed li')
    await expect.poll(() => rows.count(), { message: '全部盘口异动比单类多' }).toBeGreaterThan(5)
    const times = await all.locator('.kc-an-feed-time').allTextContents()
    expect(times, '新的在上面').toEqual([...times].sort().reverse())
    const types = await all.locator('.kc-an-feed-type').allTextContents()
    for (const type of types) expect(type, '类型写成中文名，不是编号').toMatch(/^[一-鿿0-9 ]+$/)
  })

  await expectClean(page, diagnostics.pageErrors)
})
