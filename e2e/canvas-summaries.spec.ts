// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel, setTime } from './support'
import { waitFrames } from './settle'

// 画布面板的读屏名字与摘要（#474，来自 #470 的 P-06）：图表、市场深度、热力图、磁带画在画布上，读屏原本一片空白。
// 现在画布对读屏隐藏，外层容器有短名字（品种 + 面板）和一段视觉隐藏的摘要（accessible description），里面有现价；
// 摘要限频（图表、深度、磁带 1 秒，热力图 2 秒），文字没变不写 DOM。断言浏览器算出来的无障碍名和描述，不拍截图。
// 没有在真实读屏器（NVDA / VoiceOver）上听过：未验证。

test.use({ viewport: { width: 1000, height: 640 } })

/** 数字的写法：整数部分可带千分位。 */
const PRICE = '\\d[\\d,]*\\.\\d+'

const container = (page: Page, kind: 'chart' | 'dom' | 'heatmap' | 'tape'): Locator => {
  switch (kind) {
    case 'chart':
      return page.locator('.kc-chart-plot')
    case 'dom':
      return page.locator('.kc-dom-rows')
    case 'heatmap':
      return page.locator('.kc-heatmap-plot')
    case 'tape':
      return page.locator('.kc-canvas-table')
  }
}

test('图表：绘图区名字是「品种 图表」，描述里有最新一根的开高低收、涨跌和现价，两块画布对读屏隐藏', async ({
  page,
}) => {
  await openPanel(page, { kind: 'chart' })
  const plot = container(page, 'chart')
  await expect(plot).toHaveAccessibleName(/^SIM1USDT\.P 图表$/)
  await expect(plot).toHaveAccessibleDescription(
    new RegExp(`开 ${PRICE}，高 ${PRICE}，低 ${PRICE}，收 ${PRICE}，涨跌 [+-]${PRICE}`),
  )
  await expect(plot).toHaveAccessibleDescription(new RegExp(`现价 ${PRICE}`))
  await expect(plot).toHaveAccessibleDescription(/敲数字改周期/)
  // 描述里的现价就是图例里最新一根的收盘价。
  const close = (await page.locator('.kc-legend-kv.is-value').nth(3).innerText()).replace(/\D*([\d,.]+)$/, '$1')
  const description = await plot.evaluate((element) => {
    const id = element.getAttribute('aria-describedby')!
    return document.getElementById(id)!.textContent ?? ''
  })
  expect(description).toContain(`收 ${close.replace(/,/g, '')}`)
  const canvases = plot.locator('canvas')
  expect(await canvases.count()).toBeGreaterThanOrEqual(2)
  for (const hidden of await canvases.evaluateAll((all) => all.map((canvas) => canvas.getAttribute('aria-hidden'))))
    expect(hidden).toBe('true')
})

test('市场深度：名字是「品种 市场深度」，描述有买一卖一的价与量、价差和现价', async ({ page }) => {
  await openPanel(page, { kind: 'dom' })
  const rows = container(page, 'dom')
  await expect(rows).toHaveAccessibleName('SIM1USDT.P 市场深度')
  await expect(rows).toHaveAccessibleDescription(
    new RegExp(`买一 ${PRICE}，量 [\\d.,KM]+；卖一 ${PRICE}，量 [\\d.,KM]+；价差 ${PRICE}`),
    {
      timeout: 10_000,
    },
  )
  await expect(rows).toHaveAccessibleDescription(new RegExp(`现价 ${PRICE}`))
  await expect(rows.locator('canvas')).toHaveAttribute('aria-hidden', 'true')
})

test('热力图：名字是「品种 订单簿热力图」，描述说明是挂单热度并给出最大挂单价位', async ({ page }) => {
  await openPanel(page, { kind: 'heatmap' })
  const plot = container(page, 'heatmap')
  await expect(plot).toHaveAccessibleName('SIM1USDT.P 订单簿热力图')
  await expect(plot).toHaveAccessibleDescription(/挂单的热度，不是成交/)
  await expect(plot).toHaveAccessibleDescription(new RegExp(`最大挂单在 ${PRICE}（[买卖]单），量 [\\d.,KM]+`), {
    timeout: 15_000,
  })
  await expect(plot).toHaveAccessibleDescription(new RegExp(`现价 ${PRICE}`))
})

test('磁带：描述在 #472 的速率之外加了现价和最近 3 笔，仍没有实时区域', async ({ page }) => {
  await openPanel(page, { kind: 'smartTape' })
  const tape = container(page, 'tape')
  await expect(tape).toHaveAccessibleDescription(/笔\/秒/, { timeout: 10_000 })
  await expect(tape).toHaveAccessibleDescription(new RegExp(`现价 ${PRICE}`))
  await expect(tape).toHaveAccessibleDescription(new RegExp(`最近 3 笔，最新的在前：.*[买卖成交] ${PRICE}，量`))
  await expect(page.locator('#pane [role="status"], #pane [aria-live]')).toHaveCount(0)
})

test('没连上读「未连接」，不放样本数', async ({ page }) => {
  await openPanel(page, { kind: 'dom', connect: false })
  // 没有数据源时品种状态页替代了面板主体：没有画布，也就没有带数的摘要。
  await expect(page.locator('.kc-dom-rows')).toHaveCount(0)
  await expect(page.locator('#pane')).not.toContainText(new RegExp(`现价 ${PRICE}`))
})

/** 在 ms 毫秒里数这个摘要节点被写了几次（文字节点或子节点变动）。 */
async function writes(target: Locator, ms: number): Promise<{ count: number; texts: string[] }> {
  return target.evaluate(
    (element, window) =>
      new Promise<{ count: number; texts: string[] }>((resolve) => {
        const node = document.getElementById(element.getAttribute('aria-describedby')!.split(' ').at(-1)!)!
        const texts: string[] = []
        let count = 0
        const observer = new MutationObserver((records) => {
          count += records.length
          texts.push(node.textContent ?? '')
        })
        observer.observe(node, { characterData: true, childList: true, subtree: true })
        setTimeout(() => {
          observer.disconnect()
          resolve({ count, texts })
        }, window)
      }),
    ms,
  )
}

test.describe('节流', () => {
  const cases = [
    { name: '图表', kind: 'chart' as const, open: { kind: 'chart' }, every: 1000 },
    { name: '市场深度', kind: 'dom' as const, open: { kind: 'dom' }, every: 1000 },
    { name: '磁带', kind: 'tape' as const, open: { kind: 'smartTape' }, every: 1000 },
    { name: '热力图', kind: 'heatmap' as const, open: { kind: 'heatmap' }, every: 2000 },
  ]
  for (const { name, kind, open, every } of cases) {
    test(`${name}：行情一秒推十次，摘要节点每 ${every / 1000} 秒最多写一次，且每次写的文字都不一样`, async ({
      page,
    }) => {
      await openPanel(page, open)
      const target = container(page, kind)
      await expect(target).toHaveAccessibleDescription(new RegExp(PRICE), { timeout: 15_000 })
      const seconds = 6
      // 测试车道的时钟是手拨的，行情不拨不动：观察期间每 100 毫秒往前拨 400 毫秒，行情一秒推十次。
      const watching = writes(target, seconds * 1000)
      const stop = Date.now() + seconds * 1000 - 300
      for (let at = FIXED_TIME; Date.now() < stop; at += 400) {
        await setTime(page, at)
        await waitFrames(page, 6)
      }
      const { count, texts } = await watching
      // 行情真的在变：摘要至少写了一次。
      expect(count).toBeGreaterThanOrEqual(1)
      // 窗口里最多 seconds / every + 1 次（边界上多一次）。
      expect(count).toBeLessThanOrEqual(Math.floor((seconds * 1000) / every) + 1)
      // 文字没变就不写：相邻两次写入的文字不同。
      for (let i = 1; i < texts.length; i += 1) expect(texts[i]).not.toBe(texts[i - 1])
    })
  }
})
