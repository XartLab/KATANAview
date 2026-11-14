// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'

// 布局稳定（Precision Instrument §3「行情刷新：数值变，列宽、对齐、整体布局不动」，#1934）：行情表（自选）、盘口梯、成交明细三处，
// 经本机服务的测试车道连着往后拨时间，每拨一次服务就推一轮新行情；每一轮之后读用户看得见的几何，跟第一轮比，必须一样。
//
// 次数 N = 12：模拟行情每 7 秒的步长下，自选的价格、涨跌与成交额每一步都在变（探测 2026-11-14：4 个品种一步里 3～8 个读数变），
// 12 步足够让价格跨过位数边界以外的各种数字组合，再多只是更慢；每处另外断言「读数真的变了」，免得什么都没推也算过。
// 容差：DOM 的矩形用布局单位的精度 1/64 px（Blink 的 LayoutUnit），不是目测的「差不多」；画布上的文字边缘取 2 px：
// 等宽数字每个字符的步进一样，但字形的左右留白不一样（1 与 0 的墨迹边相差不到 1 px，2026-11-14 在成交明细上测得全部行与帧的跳动为 1 px），2 px 是它的上限，
// 一个字符宽（约 8 px）的跳动一定超出。
//
// 画在画布上的两处（盘口梯、成交明细）的格子不是 DOM：列头与状态条读 DOM 矩形，行里的文字读像素（截下画布数每行每列墨迹的左右边）。

const STEPS = 12
const STEP_MS = 7_000
const LAYOUT_UNIT = 1 / 64
const INK_EDGE = 2
const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']

type Rect = [number, number, number, number]

/** selector 选中的所有元素的矩形（左、上、宽、高），原点取面板容器 #pane 的左上角：截画布时页面可能被滚动，不跟着滚动走。 */
const rects = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const origin = document.querySelector('#pane')!.getBoundingClientRect()
    return [...document.querySelectorAll(selector)].map((el): [number, number, number, number] => {
      const r = el.getBoundingClientRect()
      return [r.x - origin.x, r.y - origin.y, r.width, r.height]
    })
  }, selector)

const same = (a: Rect, b: Rect) => a.every((value, i) => Math.abs(value - b[i]!) <= LAYOUT_UNIT)

/** 往后拨一步；等页面用上这一步的数据（读数文字变了）再返回。 */
async function push(page: Page, step: number) {
  await setTime(page, FIXED_TIME + step * STEP_MS)
  await page.evaluate(() => window.panelHarness.settle())
}

test('自选：连推行情，每一格的位置与大小不变，数字右缘不动，字符数不变时宽度也不变', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    width: 700,
    height: 300,
    watchlists: [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }],
  })
  const rows = page.locator('.kc-wl-row')
  await expect(rows).toHaveCount(4)
  await expect(rows.first().locator('.kc-wl-value').first()).not.toHaveText('—')
  // 格子：表头、每行与行里每一格；读数：每格里的数字（宽度随字符数变，右缘不动）。
  const cells = '.kc-wl-head, .kc-wl-col, .kc-wl-row, .kc-wl-symbol, .kc-wl-num'
  const values = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.kc-wl-value')].map((el) => {
        const r = el.getBoundingClientRect()
        return { text: el.textContent ?? '', right: r.right, width: r.width }
      }),
    )
  const baseCells = await rects(page, cells)
  expect(baseCells.length).toBeGreaterThan(20)
  const baseValues = await values()
  let changed = 0
  let previous = baseValues
  for (let step = 1; step <= STEPS; step++) {
    await push(page, step)
    await expect
      .poll(async () => (await values()).map((v) => v.text).join('|'))
      .not.toBe(previous.map((v) => v.text).join('|'))
    const now = await rects(page, cells)
    expect(now.length, `第 ${step} 步格子数`).toBe(baseCells.length)
    now.forEach((rect, i) =>
      expect(same(rect, baseCells[i]!), `第 ${step} 步第 ${i} 格 ${rect} 对 ${baseCells[i]}`).toBe(true),
    )
    const after = await values()
    after.forEach((value, i) => {
      expect(Math.abs(value.right - baseValues[i]!.right), `第 ${step} 步第 ${i} 个读数右缘`).toBeLessThanOrEqual(
        LAYOUT_UNIT,
      )
      const before = previous[i]!
      // 同一列同样的精度：字符数一样，等宽数字下宽度必须一样（不一样就是 tabular-nums 没生效）。
      if (value.text.length === before.text.length)
        expect(
          Math.abs(value.width - before.width),
          `第 ${step} 步第 ${i} 个读数「${before.text}」→「${value.text}」的宽度`,
        ).toBeLessThanOrEqual(LAYOUT_UNIT)
    })
    changed += after.filter((value, i) => value.text !== previous[i]!.text).length
    previous = after
  }
  expect(changed).toBeGreaterThan(STEPS)
})

type Band = { name: string; x0: number; x1: number; align: 'left' | 'right' | 'center' }
/** 每行每列墨迹的左右边 [左, 右]；没有字的格子是 null。 */
type Edges = (null | [number, number])[][]

/**
 * 截下画布（它交给了离屏线程，页面读不了像素），按行（rowHeight 高）× 列（bands）读墨迹的左右边：字的像素是任一通道 ≥ 120
 * （深色底在 20 上下，同 pane-pixels.ts 的 ink）。返回每行每列的边和整张图的指纹（看有没有更新）。
 */
async function inkEdges(page: Page, selector: string, bands: Band[], rowHeight: number) {
  const png = (await page.locator(selector).screenshot()).toString('base64')
  return page.evaluate(
    async ({ png, bands, rowHeight }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const scale = window.devicePixelRatio
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const rows = Math.floor(height / scale / rowHeight)
      const edges: (null | [number, number])[][] = []
      for (let row = 0; row < rows; row++) {
        const top = Math.ceil(row * rowHeight * scale)
        const bottom = Math.floor((row + 1) * rowHeight * scale)
        const line: (null | [number, number])[] = []
        for (const band of bands) {
          let left = Infinity
          let right = -Infinity
          for (let x = Math.round(band.x0 * scale); x < Math.round(band.x1 * scale); x++)
            for (let y = top; y < bottom; y++) {
              const i = (y * width + x) * 4
              if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) >= 120) {
                left = Math.min(left, x)
                right = Math.max(right, x + 1)
              }
            }
          line.push(right < 0 ? null : [left / scale, right / scale])
        }
        edges.push(line)
      }
      let hash = 0
      for (let i = 0; i < data.length; i += 4) hash = (hash * 31 + data[i]! + data[i + 1]! * 3 + data[i + 2]! * 7) | 0
      return { edges, hash }
    },
    { png, bands, rowHeight },
  )
}

/** 各帧里每一列对齐那一侧（左对齐看左缘、右对齐看右缘、居中看中线）的墨迹位置：跨所有行、所有帧，最大值减最小值。 */
function spreads(frames: Edges[], bands: Band[]) {
  return bands.map((band, b) => {
    const xs = frames.flatMap((edges) =>
      edges.flatMap((line) => {
        const edge = line[b]
        // 整段都有墨迹的行是中间价那一行上下画的横线（整行宽），不是字。
        if (!edge || edge[1] - edge[0] > (band.x1 - band.x0) * 0.9) return []
        return [band.align === 'left' ? edge[0] : band.align === 'right' ? edge[1] : (edge[0] + edge[1]) / 2]
      }),
    )
    return { name: band.name, samples: xs.length, spread: xs.length ? Math.max(...xs) - Math.min(...xs) : 0 }
  })
}

test('成交明细：连推成交，列头与状态条的格子不动，价格左缘、数量与时间的右缘在每一行每一帧都对齐', async ({ page }) => {
  const ROW = 20
  await page.setViewportSize({ width: 900, height: 700 })
  await openPanel(page, { kind: 'smartTape', width: 700, height: 500, settings: { rowHeight: ROW } })
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒', { timeout: 20_000 })
  const head =
    '.kc-canvas-table, .kc-canvas-table-status, .kc-canvas-table-head, .kc-canvas-table-col, .kc-canvas-table-rows, .kc-canvas-table-canvas, .kc-tape-speed'
  const baseHead = await rects(page, head)
  const bands: Band[] = (
    await page.evaluate(() =>
      [...document.querySelectorAll('.kc-canvas-table-col')].map((el) => {
        const r = el.getBoundingClientRect()
        return {
          name: el.textContent ?? '',
          x0: r.x,
          x1: r.right,
          align: el.classList.contains('is-end') ? 'right' : 'left',
        }
      }),
    )
  ).filter((band): band is Band => band.name !== '') as Band[]
  expect(bands.map((band) => band.name)).toEqual(['价格', '数量', '时间'])
  const frames: Edges[] = []
  let hash: number | null = null
  let changed = 0
  for (let step = 1; step <= STEPS; step++) {
    await push(page, step)
    const sample = await inkEdges(page, '.kc-canvas-table-canvas', bands, ROW)
    if (hash !== null && sample.hash !== hash) changed++
    hash = sample.hash
    frames.push(sample.edges)
    const now = await rects(page, head)
    expect(now.length).toBe(baseHead.length)
    now.forEach((rect, i) =>
      expect(same(rect, baseHead[i]!), `第 ${step} 步第 ${i} 个元素 ${rect} 对 ${baseHead[i]}`).toBe(true),
    )
  }
  expect(changed, '画面真的在更新').toBeGreaterThan(STEPS / 2)
  for (const { name, samples, spread } of spreads(frames, bands)) {
    expect(samples, `${name}列读到的行数`).toBeGreaterThan(STEPS * 3)
    expect(spread, `${name}列对齐边的跳动`).toBeLessThanOrEqual(INK_EDGE)
  }
})

test('盘口梯：连推行情，工具条与买卖占比的格子不动，价格列的数字在每一行每一帧都居中对齐', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 })
  const WIDTH = 700
  const columns = ['bids', 'buys', 'price', 'sells', 'asks', 'delta'].map((id) => ({ id, visible: true, width: 100 }))
  await openPanel(page, { kind: 'dom', width: WIDTH, height: 500, toolbar: true, columns })
  await expect(page.locator('.kc-dom-rows')).toHaveAccessibleDescription(/买一 /, { timeout: 20_000 })
  // 价格列画在中间；左边 LAST_MARK_WIDTH（3 px）是最新成交的竖条，不是字，读墨迹时让开 10 px。
  const price = await page.evaluate(
    ([columns, width]) => {
      const draw = (window as unknown as { harnessDomDraw: typeof import('../src/panels/dom/dom-draw') }).harnessDomDraw
      const laid = draw.layoutDomColumns(columns as never, width as number).find((column) => column.id === 'price')!
      return { x0: laid.x + 10, x1: laid.x + laid.width }
    },
    [columns, WIDTH] as const,
  )
  const bands: Band[] = [{ name: '价格', ...price, align: 'center' }]
  // 工具条的按钮与读数、买卖占比的两个标签：宽度由标签固定，数字变了位置也不能动（占比条本身的宽度就是数据，不在其中）。
  const fixed =
    '.kc-panel-header, .k-toolbar, .k-tool-slot, .kc-tool, .kc-dom-rows, .kc-dom-canvas, .kc-dom-pressure-label'
  const baseFixed = await rects(page, fixed)
  expect(baseFixed.length).toBeGreaterThan(8)
  const frames: Edges[] = []
  let hash: number | null = null
  let changed = 0
  for (let step = 1; step <= STEPS; step++) {
    await push(page, step)
    const sample = await inkEdges(page, '.kc-dom-canvas', bands, 20)
    if (hash !== null && sample.hash !== hash) changed++
    hash = sample.hash
    frames.push(sample.edges)
    const now = await rects(page, fixed)
    expect(now.length).toBe(baseFixed.length)
    now.forEach((rect, i) =>
      expect(same(rect, baseFixed[i]!), `第 ${step} 步第 ${i} 个元素 ${rect} 对 ${baseFixed[i]}`).toBe(true),
    )
  }
  expect(changed, '画面真的在更新').toBeGreaterThan(STEPS / 2)
  for (const { name, samples, spread } of spreads(frames, bands)) {
    expect(samples, `${name}列读到的行数`).toBeGreaterThan(STEPS * 10)
    expect(spread, `${name}列对齐线的跳动`).toBeLessThanOrEqual(INK_EDGE)
  }
})
