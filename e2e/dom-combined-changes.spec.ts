// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 市场深度的「增减与成交」列（#737，ATAS 7.0.10 Combined Changes + Trades）：测试车道的模拟行情往前走几秒，盘口有增有减、也有成交；
// 打开新列后读画布上真画出来的数字（截 fillText 得到：用户看到的就是画出来的）。
// 断言：右半格的成交量跟同一行「成交量」列写的一样；没有成交的行，左半格跟「挂单增减」列一样；有成交的行里至少有一行
// 左半格跟「挂单增减」不同（被成交吃掉的那部分不算撤）；每一行改判成被吃掉的量（左半格比挂单增减少负的那部分）不超过这一行的
// 成交量（右半格），成交只抵它吃的那一侧（审查时的漏洞：按价位不分买卖配，主动买会把买盘的撤单也改判掉）；
// 按 Ctrl/Cmd+Shift+R 清空后这一列一个数都不写。

const ROW = 20

type Drawn = { text: string; x: number; y: number }

/** 截画布的 fillText：之后每画一帧都把这一帧写的字记下来（只留最近一帧）。测试台默认在页面里画（不开 Worker），画家是同一个。 */
async function watchText(page: Page) {
  await page.evaluate(() => {
    const scope = window as unknown as { drawnText: { text: string; x: number; y: number }[] }
    scope.drawnText = []
    for (const proto of [OffscreenCanvasRenderingContext2D.prototype, CanvasRenderingContext2D.prototype]) {
      const fill = proto.fillText
      const clear = proto.clearRect
      proto.clearRect = function (x: number, y: number, w: number, h: number) {
        // 每画一帧先清整块画布：从这里开始记新的一帧。
        if (x === 0 && y === 0) scope.drawnText = []
        clear.call(this, x, y, w, h)
      }
      proto.fillText = function (text: string, x: number, y: number, maxWidth?: number) {
        scope.drawnText.push({ text, x, y })
        if (maxWidth === undefined) fill.call(this, text, x, y)
        else fill.call(this, text, x, y, maxWidth)
      }
    }
  })
  return async (): Promise<Drawn[]> => {
    await page.evaluate(() => window.panelHarness.settle())
    return page.evaluate(() => (window as unknown as { drawnText: Drawn[] }).drawnText)
  }
}

/** 画出来的数字读回数值与它的舍入误差（末位的一半）：「+1.23」「−0.50」「12.3K」，没写的格当 0。 */
function parseShown(text: string | undefined): { value: number; error: number } {
  if (text === undefined) return { value: 0, error: 0 }
  const match = /^([+−-]?)(\d+)(?:\.(\d+))?([KMB]?)$/.exec(text)
  if (!match) throw new Error(`读不懂的数字：${text}`)
  const [, sign, whole, fraction = '', suffix] = match
  const scale = suffix === 'K' ? 1e3 : suffix === 'M' ? 1e6 : suffix === 'B' ? 1e9 : 1
  const value = Number(`${whole}.${fraction || '0'}`) * scale * (sign === '−' || sign === '-' ? -1 : 1)
  return { value, error: (0.5 * scale) / 10 ** fraction.length }
}

/** 各列在画布里的左右边（CSS 像素），从列头量。 */
async function columnSpans(page: Page) {
  const rows = (await page.locator('.kc-dom-rows').boundingBox())!
  const span = async (id: string) => {
    const box = (await page.locator(`.kc-dom-head .is-${id}`).boundingBox())!
    return { left: box.x - rows.x, right: box.x - rows.x + box.width }
  }
  return { changes: await span('changes'), volume: await span('volume'), combined: await span('combined') }
}

/**
 * 数「增减与成交」列左、右半格里画了多少个墨点像素（跟底色差得远的）：文字断言只证明调了 fillText，这里证明画布上真有东西。
 * 截图按 CSS 像素出，和列头的 CSS 坐标对齐；买一上下横穿所有列的线不算。
 */
async function combinedInk(page: Page, span: { left: number; right: number }) {
  const rows = page.locator('.kc-dom-rows')
  const png = (await rows.screenshot({ scale: 'css' })).toString('base64')
  return page.evaluate(
    async ({ data, span }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const g = canvas.getContext('2d')!
      g.drawImage(bitmap, 0, 0)
      const { data: pixels, width, height } = g.getImageData(0, 0, bitmap.width, bitmap.height)
      const tally = new Map<number, number>()
      for (let i = 0; i < pixels.length; i += 4) {
        const key = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!
        tally.set(key, (tally.get(key) ?? 0) + 1)
      }
      const common = [...tally].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
      const back = [(common >> 16) & 255, (common >> 8) & 255, common & 255]
      const far = (x: number, y: number) => {
        const i = (y * width + x) * 4
        return (
          Math.abs(pixels[i]! - back[0]!) + Math.abs(pixels[i + 1]! - back[1]!) + Math.abs(pixels[i + 2]! - back[2]!) >
          60
        )
      }
      const lines = new Set<number>()
      for (let y = 0; y < height; y += 1) {
        let count = 0
        for (let x = 0; x < width; x += 1) if (far(x, y)) count += 1
        if (count > width * 0.8) lines.add(y)
      }
      const mid = (span.left + span.right) / 2
      let left = 0
      let right = 0
      for (let y = 0; y < height; y += 1)
        if (!lines.has(y))
          for (let x = Math.ceil(span.left) + 3; x < Math.min(width, Math.floor(span.right) - 3); x += 1)
            if (far(x, y)) {
              if (x < mid) left += 1
              else right += 1
            }
      return { left, right }
    },
    { data: png, span },
  )
}

test('增减与成交列：成交量跟成交量列对得上，被吃掉的不算撤，清空后归零', async ({ page }) => {
  await openPanel(page, {
    kind: 'dom',
    height: 600,
    width: 700,
    columns: [
      { id: 'bids', visible: false, width: 100 },
      { id: 'buys', visible: false, width: 100 },
      { id: 'price', visible: true, width: 100 },
      { id: 'sells', visible: false, width: 100 },
      { id: 'asks', visible: false, width: 100 },
      { id: 'delta', visible: false, width: 100 },
      { id: 'volume', visible: true, width: 100 },
      { id: 'last', visible: false, width: 100 },
      { id: 'changes', visible: true, width: 100 },
      { id: 'combined', visible: true, width: 200 },
    ],
  })
  await expect(page.locator('.kc-dom-head .is-combined')).toHaveText('增减与成交')
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  const read = await watchText(page)
  const spans = await columnSpans(page)
  // 车道的时钟往前拨：模拟盘口每 100 毫秒一条增量，成交照模拟的节奏来。
  for (let second = 1; second <= 20; second += 1) await setTime(page, FIXED_TIME + second * 500)
  const inside = (x: number, span: { left: number; right: number }) => x > span.left && x < span.right
  const byRow = async () => {
    const texts = await read()
    const rows = new Map<number, { changes?: string; volume?: string; left?: string; right?: string }>()
    for (const { text, x, y } of texts) {
      const row = Math.floor(y / ROW)
      const entry = rows.get(row) ?? {}
      rows.set(row, entry)
      const mid = (spans.combined.left + spans.combined.right) / 2
      if (inside(x, spans.changes)) entry.changes = text
      else if (inside(x, spans.volume)) entry.volume = text
      else if (inside(x, spans.combined)) entry[x < mid ? 'left' : 'right'] = text
    }
    return [...rows.values()]
  }
  let rows = await byRow()
  const traded = rows.filter((row) => row.right !== undefined)
  const message = JSON.stringify(rows)
  // 有成交：右半格就是同一行成交量列写的数。
  expect(traded.length, message).toBeGreaterThan(0)
  for (const row of traded) expect(row.right, message).toBe(row.volume)
  // 没有成交的行：只有撤单与加单，左半格跟挂单增减列一样。
  const quiet = rows.filter((row) => row.right === undefined && row.changes !== undefined)
  expect(quiet.length, message).toBeGreaterThan(0)
  for (const row of quiet) expect(row.left, message).toBe(row.changes)
  // 有成交的行里，被吃掉的那部分不算撤：至少有一行左半格跟挂单增减列不同。
  expect(
    traded.some((row) => row.left !== row.changes),
    message,
  ).toBe(true)
  // 每一行改判成被吃掉的（左半格比挂单增减列多出来的）不超过这一行的成交量，容差是三个数的舍入误差。
  for (const row of rows) {
    const left = parseShown(row.left)
    const changes = parseShown(row.changes)
    const right = parseShown(row.right)
    expect(left.value - changes.value, message).toBeLessThanOrEqual(
      right.value + left.error + changes.error + right.error,
    )
  }
  // 画布上真画出来了：左半格（挂单增减）和右半格（成交量）都有墨点。
  const drawn = await combinedInk(page, spans.combined)
  expect(drawn.left, JSON.stringify(drawn)).toBeGreaterThan(0)
  expect(drawn.right, JSON.stringify(drawn)).toBeGreaterThan(0)
  // 清空挂单增减（Ctrl/Cmd+Shift+R）也清这一列。
  await page.locator('.kc-dom').focus()
  await page.keyboard.press('ControlOrMeta+Shift+KeyR')
  rows = await byRow()
  expect(
    rows.filter((row) => row.left !== undefined || row.right !== undefined),
    JSON.stringify(rows),
  ).toEqual([])
  // 画布上这一列也空了。
  expect(await combinedInk(page, spans.combined)).toEqual({ left: 0, right: 0 })
  // 成交量列不归它清。
  expect(rows.some((row) => row.volume !== undefined && row.volume !== '-')).toBe(true)
})
