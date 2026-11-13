// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 市场深度补上 OpenMarket 订单簿的几样（#882）：悬停距中间价、单档 / 累计、净买卖压力条、最近品种。
// 经测试车道收行情，固定时间，读用户看得见的：读数文字与位置、画布上量条的长度、占比条两段的宽度、最近品种的次序。
// 量条画在转出去的画布上，页面读不了它的像素，所以截一张图（CSS 像素）在页面里解码后数。

test.use({ viewport: { width: 1200, height: 700 } })

const HEIGHT = 700
const ROW = 20
// 价位合并 1000 个最小变动价位（模拟品种一格 0.1，合起来一档 100）：相邻两档差约 0.1%，读数的两位小数分得开；
// 档距再小，几十档的百分比都被舍成 0.00%（价格 9.6 万，一格 0.1 只差 0.0001%）。
const GROUPING = 1000

async function open(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, { kind: 'dom', width: 1200, height: HEIGHT, toolbar: true, settings })
  await expect(page.locator('.kc-dom-rows')).toHaveAccessibleDescription(/买一 /, { timeout: 10_000 })
}

/** 读屏摘要里的买一、卖一价。 */
async function touch(page: Page): Promise<{ bid: number; ask: number }> {
  const id = (await page.locator('.kc-dom-rows').getAttribute('aria-describedby'))!
  const description = (await page.locator(`[id="${id}"]`).textContent()) ?? ''
  const bid = /买一 ([\d.,]+)/.exec(description)![1]!.replaceAll(',', '')
  const ask = /卖一 ([\d.,]+)/.exec(description)![1]!.replaceAll(',', '')
  return { bid: Number(bid), ask: Number(ask) }
}

/** 中间那一行的序号：跟画家一样 floor(ceil(高 / 行高) / 2)。 */
async function middleRow(page: Page): Promise<number> {
  const box = (await page.locator('.kc-dom-rows').boundingBox())!
  return Math.floor(Math.ceil(box.height / ROW) / 2)
}

const parseDistance = (text: string): number => {
  const match = /距中间价 ([+−]?)(\d+\.\d\d)%$/.exec(text.trim())
  expect(match, `读数「${text}」`).not.toBeNull()
  return (match![1] === '−' ? -1 : 1) * Number(match![2])
}

test('悬停距中间价：停在哪一档就写那一档距中间价的百分比，摆在那一行下面，离开就收', async ({ page }) => {
  await open(page, { grouping: GROUPING })
  const readout = page.locator('.kc-dom-hover')
  await expect(readout).toHaveCount(0)
  const { bid, ask } = await touch(page)
  const mid = (bid + ask) / 2
  // 工具条上价位合并读出来的就是一档多宽；买一那一档的价格 = 买价往下取整到这个档距。
  const step = Number(
    /价位合并：([\d.]+)/.exec(
      (await page.locator('.kc-tool[aria-label^="价位合并："]').getAttribute('aria-label'))!,
    )![1],
  )
  const bestRowPrice = Math.floor(bid / step + 1e-9) * step
  const expected = (offset: number) => ((bestRowPrice + offset * step - mid) / mid) * 100
  const box = (await page.locator('.kc-dom-rows').boundingBox())!
  const middle = await middleRow(page)
  const at = async (row: number) => {
    await page.mouse.move(box.x + 300, box.y + row * ROW + ROW / 2)
    await expect(readout).toBeVisible()
  }
  const shownNow = async () => parseDistance((await readout.textContent())!)
  // 买一那一档（中间那一行）在中间价下面，写负数；往上每一行加一档，往下每一行减一档。
  // 读数由画图 Worker 回报，换档后要等它更新，所以用轮询读到对的数。
  await at(middle)
  expect(await shownNow()).toBeLessThan(0)
  for (const offset of [-3, -2, -1, 0, 1, 2, 3]) {
    await at(middle - offset)
    await expect
      .poll(async () => Math.abs((await shownNow()) - expected(offset)), { message: `离买一 ${offset} 档` })
      .toBeLessThan(0.006)
  }
  // 位置：读数摆在指着的那一行下面 2 像素，左边在指针右边 12 像素。
  await at(middle)
  await expect.poll(async () => (await readout.boundingBox())!.y - box.y).toBeCloseTo((middle + 1) * ROW + 2, 0)
  const placed = (await readout.boundingBox())!
  expect(placed.x - box.x).toBeCloseTo(300 + 12, 0)
  expect(placed.height).toBeGreaterThan(10)
  // 离开梯子：读数收起。
  await page.mouse.move(box.x + 300, box.y - 30)
  await expect(readout).toHaveCount(0)
})

test('悬停距中间价：被指着的那一行提亮（画布像素），离开后恢复', async ({ page }) => {
  await open(page, { grouping: GROUPING })
  const rows = page.locator('.kc-dom-rows')
  const box = (await rows.boundingBox())!
  const middle = await middleRow(page)
  // 取最右边那一列（Delta）靠右边缘的一个像素：那里没有字也没有量条。
  const pixel = async (row: number) => {
    const png = (await rows.screenshot({ scale: 'css' })).toString('base64')
    return page.evaluate(
      async ({ data, x, y }) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
        const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
        g.drawImage(bitmap, 0, 0)
        return Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3))
      },
      { data: png, x: Math.floor(box.width) - 3, y: row * ROW + 6 },
    )
  }
  const gap = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value - b[index]!, 0)
  const before = await pixel(middle - 4)
  await page.mouse.move(box.x + 300, box.y + (middle - 4) * ROW + ROW / 2)
  await expect(page.locator('.kc-dom-hover')).toBeVisible()
  await expect.poll(async () => gap(await pixel(middle - 4), before)).toBeGreaterThan(30)
  // 别的行不变。
  expect(Math.abs(gap(await pixel(middle - 8), before))).toBeLessThan(6)
  await page.mouse.move(box.x + 300, box.y - 30)
  await expect.poll(async () => Math.abs(gap(await pixel(middle - 4), before))).toBeLessThan(6)
})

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
