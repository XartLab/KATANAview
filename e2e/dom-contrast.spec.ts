// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// 市场深度画布上色条里的数字对比度 ≥ 4.5:1（#473，WCAG 1.4.3，来自 #470 的 P-02：黄条上 1.56:1、绿条上 3.21:1）。
// 画布在 Worker 里读不出来，所以在页面里用真的 drawDom 和真的主题颜色（readPalette 读页面上的 CSS 变量）把一组固定的挂单量画到一块真画布上，
// 再读画出来的像素：色条上、整段字都压在条里的那几行，像素里离条色最远的一个（字的笔画中心）对条色的对比度 ≥ 4.5。
// 固定的挂单量让色条正好落在色阶的黄（热度 1）、黄绿之间（0.85）、绿（0.75）上；单元测试（src/panels/dom/dom-contrast.test.ts）按每一档量全。

test.use({ viewport: { width: 700, height: 500 } })

type Measured = { heat: number; bar: string; barLuminance: number; peak: number }

for (const theme of ['console', 'graphite'] as const) {
  for (const kind of ['ocean', 'katana'] as const) {
    test(`${theme} · ${kind}：亮色条上的数字，像素对条色 ≥ 4.5:1`, async ({ page }) => {
      await openPanel(page, { kind: 'dom', connect: false })
      await page.evaluate((name) => document.documentElement.setAttribute('data-theme', name), theme)
      const measured = await page.evaluate(
        async ({ kindName }) => {
          // 测试台把 dom-draw 放在 window 上（e2e/harness/panel.tsx）：打包产物里没有开发服务器的 /@fs 路径可动态引入。
          const draw = (window as unknown as { harnessDomDraw: typeof import('../src/panels/dom/dom-draw') })
            .harnessDomDraw
          const holder = document.createElement('div')
          holder.className = 'kc-dom'
          document.body.append(holder)
          const palette = draw.readPalette(holder, kindName)
          // 一列卖单（条从左往右长）和一列买单（条从右往左长），挂单量 1000 是最大的（热度 1），750 是热度 0.75。
          const levels = [1000, 850, 750]
          const rows = levels.map((amount, index) => ({
            index,
            price: index,
            bid: amount,
            ask: amount,
            bidLevel: amount,
            askLevel: amount,
            buys: null,
            sells: null,
            volume: null,
            delta: null,
            last: null,
            change: null,
            combined: null,
            inside: null,
            above: null,
            below: null,
            best: false,
          }))
          // 只摆原来的六列，每列正好 100 像素：列边落在整像素上，下面按下标读像素才读得到（九列时列宽带小数，读出 NaN）。
          const ids = ['bids', 'buys', 'price', 'sells', 'asks', 'delta'] as const
          const columns = draw.layoutDomColumns(
            ids.map((id) => ({ id, visible: true, width: 100 })),
            600,
          )
          const canvas = document.createElement('canvas')
          canvas.width = 600
          canvas.height = rows.length * 20
          document.body.append(canvas)
          const g = canvas.getContext('2d', { willReadFrequently: true })!
          draw.drawDom(g, rows, columns, {
            width: 600,
            height: rows.length * 20,
            rowHeight: 20,
            palette,
            sensitivity: 50,
            decimals: 0,
            font: '600 12px sans-serif',
          })
          // WCAG 相对亮度、对比度；半透明的像素叠在画布后面的底色上。
          const back = (() => {
            const probe = document.createElement('canvas').getContext('2d')!
            probe.fillStyle = palette.background
            probe.fillRect(0, 0, 1, 1)
            return probe.getImageData(0, 0, 1, 1).data
          })()
          const over = (data: Uint8ClampedArray, at: number): [number, number, number] => {
            const alpha = data[at + 3]! / 255
            return [0, 1, 2].map((i) => data[at + i]! * alpha + back[i]! * (1 - alpha)) as [number, number, number]
          }
          const luminance = ([r, gr, b]: number[]) => {
            const channel = (v: number) => {
              const u = v / 255
              return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4
            }
            return 0.2126 * channel(r!) + 0.7152 * channel(gr!) + 0.0722 * channel(b!)
          }
          const ratio = (a: number[], b: number[]) => {
            const [x, y] = [luminance(a), luminance(b)]
            return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
          }
          const pixels = g.getImageData(0, 0, 600, rows.length * 20).data
          const result: { heat: number; bar: string; barLuminance: number; peak: number }[] = []
          for (const [index, amount] of levels.entries()) {
            for (const id of ['bids', 'asks'] as const) {
              const column = columns.find((c) => c.id === id)!
              const scan = index * 20 + 2
              // 条上没有字的那一行（字在行中间）取条色。
              const barAt = (column.id === 'bids' ? column.x + column.width - 3 : column.x + 2) + scan * 600
              const bar = over(pixels, barAt * 4)
              // 字压在 [列左 + 5, 列左 + 0.6 列宽 + 2]，只量落在条里的那一段；热度 ≥ 0.75 时条 ≥ 0.75 列宽，整段字都在条里。
              const span = (amount / 1000) * column.width
              const from = id === 'bids' ? column.x + column.width - span : column.x
              const to = id === 'bids' ? column.x + column.width : column.x + span
              let peak = 0
              for (let y = index * 20 + 4; y < index * 20 + 16; y++)
                for (let x = Math.max(from, column.x + 5); x < Math.min(to, column.x + column.width * 0.6 + 2); x++)
                  peak = Math.max(peak, ratio(over(pixels, (x + y * 600) * 4), bar))
              result.push({
                heat: amount / 1000,
                bar: `${id} ${bar.map(Math.round).join(',')}`,
                barLuminance: luminance(bar),
                peak,
              })
            }
          }
          holder.remove()
          canvas.remove()
          return result
        },
        { kindName: kind },
      )
      const lines = measured.map(
        (m: Measured) => `${m.heat} ${m.bar} 亮度 ${m.barLuminance.toFixed(2)} → ${m.peak.toFixed(2)}:1`,
      )
      for (const m of measured) expect(m.peak, lines.join('\n')).toBeGreaterThanOrEqual(4.5)
      // 确实量到了亮色条（黄、黄绿）：否则这条检查什么也没证明。
      if (kind === 'ocean') expect(measured.some((m: Measured) => m.barLuminance > 0.4)).toBe(true)
    })
  }
}
