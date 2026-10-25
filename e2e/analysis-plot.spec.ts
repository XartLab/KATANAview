// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 分析组件的图与输入控件（决策记录 0039，#1026）：三个示例工具接服务测试车道里的模拟行情。
// 断言用户看到的：画布上有画出来的像素（不是元素在不在）、切下拉后画面变了、改输入后读数变了、改动写回面板设置。
// 不做截图对比：基线要在 Playwright 官方镜像里生成，交给 CI（见 docs/contributing/testing.md）。

const SIMS = ['SIM1USDT.P@sim', 'SIM2USDT.P@sim', 'SIM3USDT@sim', 'SIM4USDT@sim']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]

/** 画布上跟背景色不同的像素数、强调色（橙）的像素数、整张画布的指纹。 */
const pixels = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.kc-an-plot canvas')
    if (!canvas) return null
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let other = 0
    let accent = 0
    let hash = 0
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 30) other++
      if (data[i] > 200 && data[i + 1] < 140 && data[i + 2] < 80) accent++
      hash = (hash * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7) | 0
    }
    return { other, accent, hash, width: canvas.width, height: canvas.height }
  })

const readouts = (page: Page) => page.locator('.kc-an-readout-value').allTextContents()
const saved = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) =>
      action.type === 'set' && action.key === 'params' ? [String(action.value)] : [],
    ),
  )

test('analysis-scatter：自选里每个品种一个点，画布上有橙色的点', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    width: 560,
    height: 420,
    watchlists: lists,
    settings: { tool: 'watchlist-scatter' },
  })
  await expect(page.locator('.kc-an-plot canvas')).toHaveCount(1)
  await expect.poll(async () => (await pixels(page))?.accent ?? 0).toBeGreaterThan(20)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
  const box = await page.locator('.kc-an-plot canvas').boundingBox()
  expect(box!.width).toBeGreaterThan(300)
  expect(box!.height).toBeGreaterThan(200)
})

test('analysis-histogram：切周期后直方图变了；选的周期写回面板设置', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    width: 560,
    height: 460,
    settings: { tool: 'return-histogram' },
  })
  await expect.poll(async () => (await pixels(page))?.accent ?? 0).toBeGreaterThan(500)
  const before = await pixels(page)
  await page.getByRole('combobox', { name: '周期' }).click()
  await page.getByRole('option', { name: '日线' }).click()
  await expect.poll(async () => (await pixels(page))?.hash).not.toBe(before!.hash)
  expect((await pixels(page))!.accent).toBeGreaterThan(500)
  await expect.poll(async () => (await saved(page)).at(-1)).toContain('"interval":"D"')
})

test('analysis-position：改输入后读数变；存下的值盖在默认值上', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    connect: false,
    width: 560,
    height: 260,
    settings: { tool: 'position-calculator', params: JSON.stringify({ stop: 90 }) },
  })
  // 没有连接也能用：不需要行情。权益 10000、风险 1%、入场 100、止损 90（存下的）：风险 100，每份亏 10，10 份。
  await expect(page.locator('.kc-an-readout-value').first()).toHaveText('10.0000')
  expect(await readouts(page)).toEqual(['10.0000', '100.00', '1000.00'])
  const equity = page.getByRole('spinbutton', { name: '账户权益' })
  await equity.fill('20000')
  await expect(page.locator('.kc-an-readout-value').first()).toHaveText('20.0000')
  expect(await readouts(page)).toEqual(['20.0000', '200.00', '2000.00'])
  // 写回设置：整份 /params（含没改的），刷新后从这里读。
  await expect
    .poll(async () => JSON.parse((await saved(page)).at(-1) ?? '{}'))
    .toEqual({
      equity: 20000,
      risk: 1,
      entry: 100,
      stop: 90,
    })
  // 入场价等于止损价：算不出，读数写「—」。
  await page.getByRole('spinbutton', { name: '入场价' }).fill('90')
  await expect(page.locator('.kc-an-readout-value').first()).toHaveText('—')
})
