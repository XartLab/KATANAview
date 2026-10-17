// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// 价格轴宽度只在量出来的宽度差超过 2px 时才改（免得行情一跳价格轴跟着抖）。第一次量时网页字体还没到、用后备字体，量出的宽度跟
// Inter 差不到 2px 的话，字体到了也不改，绘图区就差 1~2px：同一张图因为字体先到还是后到，画面不一样（#299，Console 的 TPO 截图在 CI 上偶发差 3%）。
// 这里把「字体到之前」量出的文字宽度改一点（模拟后备字体比 Inter 窄或宽 2~3%），字体到了（loadingdone）再恢复，看价格轴宽度有没有跟着改过来。
for (const squeeze of [0.98, 0.97, 1.02, 1.03]) {
  test(`网页字体载完后价格轴宽度按新字体重算（后备字体量出的宽度是 Inter 的 ${Math.round(squeeze * 100)}%）`, async ({
    page,
  }) => {
    await open(page)
    // 参照：字体一直是对的时候，第 0 根柱在图上的横坐标。
    const expected = await page.evaluate(() => window.harness.chart!.logicalToCoordinate(0))
    const { stale, fixed } = await page.evaluate(async (squeeze) => {
      const proto = CanvasRenderingContext2D.prototype
      const measure = proto.measureText
      let fallback = true
      proto.measureText = function (text: string) {
        const metrics = measure.call(this, text)
        return fallback ? ({ width: metrics.width * squeeze } as TextMetrics) : metrics
      }
      try {
        await window.harness.mount()
        const stale = window.harness.chart!.logicalToCoordinate(0)
        fallback = false
        document.fonts.dispatchEvent(new Event('loadingdone'))
        await window.harness.frames(3)
        return { stale, fixed: window.harness.chart!.logicalToCoordinate(0) }
      } finally {
        proto.measureText = measure
      }
    }, squeeze)
    // 先确认模拟起了作用（旧宽度确实跟参照差了 1~2px），再看字体到了之后回到参照。
    expect(stale).not.toBe(expected)
    expect(Math.abs((stale ?? 0) - (expected ?? 0))).toBeLessThanOrEqual(2)
    expect(fixed).toBe(expected)
  })
}
