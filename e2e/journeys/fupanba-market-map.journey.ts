// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, expectClean, openTab, openTemplate, tile } from './ashare-kit'
import { expect, journeyStep, observe, test } from './verify-kit'

// 旅程「大盘云图」（`pnpm verify drive fupanba-market-map`，#2200、#2164；功能地图 fupanba-market-map）：从模板新建「大盘云图」，
// 行业板块铺成云图、按涨跌着色，旁边是指数与涨跌结构。对照表：fupanba.md 的 Z21。
test.use({ laneTime: A_SHARE_EVENING })

const cells = (page: Parameters<typeof tile>[0]) => tile(page, 'map').locator('[data-slot="heatmap-cell"]')

/** 云图里每个格子的名字、大小与底色（读的是画出来的样子）。 */
const read = (list: ReturnType<typeof cells>) =>
  list.evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect()
      return {
        label: el.getAttribute('aria-label') ?? '',
        x: box.x,
        y: box.y,
        w: box.width,
        h: box.height,
        color: getComputedStyle(el).backgroundColor,
      }
    }),
  )

test('大盘云图：行业板块铺满、按涨跌着色，旁边有指数与涨跌结构', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '大盘云图')

  await journeyStep(page, '四格都在', async () => {
    for (const id of ['strip', 'map', 'indices', 'breadth'])
      await expect(tile(page, id), `大盘云图里有格子「${id}」`).toBeVisible()
  })

  await journeyStep(page, '行业云图：三个板块铺满，按涨跌着色', async () => {
    await expect(cells(page), '行业云图三个格子').toHaveCount(3, { timeout: 30_000 })
    const list = await read(cells(page))
    await observe('行业云图的格子', list)
    expect(
      list.map((cell) => cell.label),
      '格子的名字带涨跌幅',
    ).toEqual(['模拟行业 C 模拟行业 C +2.30%', '半导体 半导体 −2.10%', '机器人 机器人 +1.90%'])
    for (const cell of list) {
      expect(cell.w, `「${cell.label}」宽度不为零`).toBeGreaterThan(20)
      expect(cell.h, `「${cell.label}」高度不为零`).toBeGreaterThan(20)
    }
    expect(list[0]!.color, '两个上涨的板块同色').toBe(list[2]!.color)
    expect(list[1]!.color, '下跌的板块跟上涨的不同色').not.toBe(list[0]!.color)
    // 铺满：格子彼此挨着不重叠、没有缝，总面积等于它们外框的面积。
    const left = Math.min(...list.map((cell) => cell.x))
    const right = Math.max(...list.map((cell) => cell.x + cell.w))
    const top = Math.min(...list.map((cell) => cell.y))
    const bottom = Math.max(...list.map((cell) => cell.y + cell.h))
    const area = list.reduce((sum, cell) => sum + cell.w * cell.h, 0)
    expect(area / ((right - left) * (bottom - top)), '云图铺满没有缝').toBeGreaterThan(0.99)
    const map = (await tile(page, 'map').boundingBox())!
    await observe('云图外框占这一格的宽', (right - left) / map.width)
    expect((right - left) / map.width, '云图横向铺满这一格').toBeGreaterThan(0.9)
    // 竖向只记不断言：复盘吧写「铺满一屏」，车道里三个板块的云图只有 240 像素高（占这一格的比例见 facts），不确定是不是设计（待核对）。
    await observe('云图外框占这一格的高', (bottom - top) / map.height)
  })

  await journeyStep(page, '概念云图换一批板块', async () => {
    await openTab(tile(page, 'map'), '概念云图')
    const labels = (await read(cells(page))).map((cell) => cell.label)
    expect(labels, '概念云图是三个概念板块').toEqual([
      '模拟概念 C 模拟概念 C +0.40%',
      '模拟概念 B 模拟概念 B −1.60%',
      '模拟概念 A 模拟概念 A +2.50%',
    ])
  })

  await journeyStep(page, '旁边的指数与涨跌结构有数', async () => {
    await expect(tile(page, 'indices').locator('[data-row]'), '九只指数').toHaveCount(9)
    await expect(tile(page, 'breadth').locator('.kc-an-bucket-count'), '涨跌分布十一档').toHaveCount(11)
  })

  await expectClean(page, diagnostics.pageErrors)
})
