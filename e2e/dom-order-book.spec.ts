// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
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

async function open(page: Page, settings: Record<string, unknown> = {}, width = 1200) {
  await openPanel(page, { kind: 'dom', width, height: HEIGHT, toolbar: true, settings })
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

test('悬停距中间价：停在哪一档就写那一档距中间价的百分比，贴在价格列旁边、跟那一行居中，离开就收', async ({ page }) => {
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
  // 位置：读数贴在价格列右边（左边缘 = 价格列右边缘），竖直跟指着的那一行居中。
  await at(middle)
  const priceHead = (await page.locator('.kc-dom-col.is-price').boundingBox())!
  await expect.poll(async () => (await readout.boundingBox())!.x).toBeCloseTo(priceHead.x + priceHead.width, 0)
  await expect
    .poll(async () => {
      const now = (await readout.boundingBox())!
      return now.y + now.height / 2 - (box.y + middle * ROW + ROW / 2)
    })
    .toBeCloseTo(0, 0)
  const placed = (await readout.boundingBox())!
  expect(placed.height).toBeGreaterThan(10)
  // 指针在同一行里横向挪动，读数不跟着动。
  await page.mouse.move(box.x + 700, box.y + middle * ROW + ROW / 2)
  expect((await readout.boundingBox())!.x).toBeCloseTo(placed.x, 0)
  // 离开梯子：读数收起。
  await page.mouse.move(box.x + 300, box.y - 30)
  await expect(readout).toHaveCount(0)
})

test('悬停距中间价：面板窄的时候读数也整个在梯子里，没被截断', async ({ page }) => {
  await open(page, { grouping: GROUPING }, 170)
  const box = (await page.locator('.kc-dom-rows').boundingBox())!
  const middle = await middleRow(page)
  await page.mouse.move(box.x + 20, box.y + middle * ROW + ROW / 2)
  const readout = page.locator('.kc-dom-hover')
  await expect(readout).toBeVisible()
  const placed = (await readout.boundingBox())!
  expect(placed.x).toBeGreaterThanOrEqual(box.x - 0.5)
  expect(placed.x + placed.width).toBeLessThanOrEqual(box.x + box.width + 0.5)
  // 读数没被截断：文字没溢出读数条。
  await expect.poll(() => readout.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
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

/** 买单（Bids）与卖单（Asks）两列里每一行量条的长度（CSS 像素）；没有条的行是 0。 */
async function barLengths(page: Page): Promise<{ bids: number[]; asks: number[]; span: number }> {
  const rows = page.locator('.kc-dom-rows')
  const box = (await rows.boundingBox())!
  const head = async (name: string) => {
    const found = (await page.locator('.kc-dom-head > span', { hasText: new RegExp(`^${name}$`) }).boundingBox())!
    return { left: found.x - box.x, right: found.x - box.x + found.width }
  }
  const bids = await head('买单')
  const asks = await head('卖单')
  const png = (await rows.screenshot({ scale: 'css' })).toString('base64')
  return page.evaluate(
    async ({ data, bids, asks }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
      const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
      g.drawImage(bitmap, 0, 0)
      const { data: pixels, width, height } = g.getImageData(0, 0, bitmap.width, bitmap.height)
      // 底色取出现最多的颜色。
      const tally = new Map<number, number>()
      for (let i = 0; i < pixels.length; i += 4) {
        const key = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!
        tally.set(key, (tally.get(key) ?? 0) + 1)
      }
      const common = [...tally].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
      const back = [(common >> 16) & 255, (common >> 8) & 255, common & 255]
      const far = (x: number, y: number) => {
        const i = (y * width + x) * 4
        const gap =
          Math.abs(pixels[i]! - back[0]!) + Math.abs(pixels[i + 1]! - back[1]!) + Math.abs(pixels[i + 2]! - back[2]!)
        return gap > 60
      }
      // 每行的条画在行顶往下 1 像素起、到行底前 1 像素：取行顶往下 3 像素那一条线，那里还没有字。
      const lengths = (span: { left: number; right: number }, grow: 'left' | 'right') => {
        const out: number[] = []
        for (let y = 3; y < height; y += 20) {
          let length = 0
          const first = Math.round(span.left) + 1
          const last = Math.round(span.right) - 2
          if (grow === 'left') for (let x = last; x >= first && far(x, y); x -= 1) length += 1
          else for (let x = first; x <= last && far(x, y); x += 1) length += 1
          out.push(length)
        }
        return out
      }
      return { bids: lengths(bids, 'left'), asks: lengths(asks, 'right'), span: bids.right - bids.left }
    },
    { data: png, bids, asks },
  )
}

const bars = (lengths: number[]) => lengths.flatMap((length, row) => (length > 0 ? [{ row, length }] : []))
const total = (shot: { bids: number[]; asks: number[] }) =>
  [...bars(shot.bids), ...bars(shot.asks)].reduce((sum, bar) => sum + bar.length, 0)

test('单档 / 累计：工具条切到累计，量条按累计长度画（越往外越长、末档接近满格），切回来恢复', async ({ page }) => {
  await open(page, { grouping: GROUPING })
  const single = await barLengths(page)
  expect(bars(single.bids).length).toBeGreaterThan(2)
  expect(bars(single.asks).length).toBeGreaterThan(2)

  const group = page.getByRole('group', { name: '买卖单深度' })
  await expect(group.getByRole('button', { name: '单档' })).toHaveAttribute('aria-pressed', 'true')
  await group.getByRole('button', { name: '累计' }).click()
  await expect(group.getByRole('button', { name: '累计' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => total(await barLengths(page))).toBeGreaterThan(total(single) * 1.3)
  const cumulative = await barLengths(page)
  const cumulativeBids = bars(cumulative.bids)
  const cumulativeAsks = bars(cumulative.asks)
  // 买单从买一往下加：往下（行号大）条越来越长；卖单从卖一往上加：往上（行号小）条越来越长。
  for (let i = 1; i < cumulativeBids.length; i += 1)
    expect(cumulativeBids[i]!.length, `买单第 ${i} 档`).toBeGreaterThanOrEqual(cumulativeBids[i - 1]!.length - 1)
  for (let i = 1; i < cumulativeAsks.length; i += 1)
    expect(cumulativeAsks[i - 1]!.length, `卖单第 ${i} 档`).toBeGreaterThanOrEqual(cumulativeAsks[i]!.length - 1)
  // 买卖两侧按同一把尺画：看得见的最大累计（两侧最外一档里大的那个）是满格（列宽 span，留出两边各 1–2 像素），另一侧不超过它。
  const outerBid = cumulativeBids.at(-1)!.length
  const outerAsk = cumulativeAsks[0]!.length
  expect(Math.max(outerBid, outerAsk)).toBeGreaterThan(cumulative.span * 0.9)
  expect(Math.min(outerBid, outerAsk)).toBeGreaterThan(cumulative.span * 0.1)
  // 切回单档，条回到原来的样子。
  await group.getByRole('button', { name: '单档' }).click()
  await expect.poll(async () => total(await barLengths(page))).toBeLessThan(total(cumulative) * 0.85)
})

const percentOf = async (label: Locator) => Number(/(\d+)%/.exec((await label.textContent())!)![1])

test('净买卖压力：顶部一条占比条，两段宽度比等于写出来的买 % / 卖 %；滚到只剩买单时变成买 100%', async ({ page }) => {
  await open(page, { grouping: GROUPING })
  const bar = page.locator('.kc-dom-pressure')
  const buyLabel = bar.locator('.kc-dom-pressure-label.is-buy')
  const sellLabel = bar.locator('.kc-dom-pressure-label.is-sell')
  await expect(buyLabel).toHaveText(/^买 \d+%$/)
  const buy = await percentOf(buyLabel)
  const sell = await percentOf(sellLabel)
  expect(buy + sell).toBe(100)
  expect(buy).toBeGreaterThan(0)
  expect(sell).toBeGreaterThan(0)
  const widths = async () => {
    const buyBox = await bar.locator('.kc-dom-pressure-bar > i.is-buy').boundingBox()
    const sellBox = await bar.locator('.kc-dom-pressure-bar > i.is-sell').boundingBox()
    return { buy: buyBox?.width ?? 0, sell: sellBox?.width ?? 0 }
  }
  const w = await widths()
  expect(w.buy + w.sell).toBeGreaterThan(100)
  expect(Math.abs(w.buy / (w.buy + w.sell) - buy / 100)).toBeLessThan(0.01)
  // 占比条在列头上面。
  const barBox = (await bar.boundingBox())!
  const headBox = (await page.locator('.kc-dom-head').boundingBox())!
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(headBox.y + 1)
  // 往下滚过买一，画出来的档里就没有卖单了：买 100%、卖 0%，卖的那段宽度为 0。
  const rows = (await page.locator('.kc-dom-rows').boundingBox())!
  await page.mouse.move(rows.x + 300, rows.y + 100)
  // 一次滚两行，滚到出现为止（高缩放下浏览器给的滚动量不是整数行，不按固定行数滚）。
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, ROW * 2)
        return buyLabel.textContent()
      },
      { timeout: 20_000 },
    )
    .toBe('买 100%')
  await expect(sellLabel).toHaveText('卖 0%')
  expect((await widths()).sell).toBeLessThan(1)
  // 回到中间又有两边了。
  await page.getByRole('button', { name: '回到中间' }).click()
  await expect(buyLabel).toHaveText(/^买 (?!100%)\d+%$/)
})

for (const [theme, buyToken, sellToken] of [
  ['ocean', '--pnl-up', '--pnl-down'],
  ['katana', '--bid', '--ask'],
] as const) {
  test(`净买卖压力：${theme} 主题下两段的颜色是买卖两侧的 token（${buyToken} / ${sellToken}）`, async ({ page }) => {
    await open(page, { grouping: GROUPING, theme })
    const bar = page.locator('.kc-dom-pressure-bar')
    await expect(bar).toBeVisible()
    const tokenColor = (token: string) =>
      bar.evaluate((el, name) => {
        const probe = document.createElement('i')
        probe.style.background = `var(${name})`
        el.append(probe)
        const color = getComputedStyle(probe).backgroundColor
        probe.remove()
        return color
      }, token)
    const color = (side: 'buy' | 'sell') =>
      bar.locator(`i.is-${side}`).evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(await color('buy')).toBe(await tokenColor(buyToken))
    expect(await color('sell')).toBe(await tokenColor(sellToken))
    expect(await color('buy')).not.toBe(await color('sell'))
  })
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
