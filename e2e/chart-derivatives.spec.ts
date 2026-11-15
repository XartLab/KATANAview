// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  FAKE_NOW,
  fakeFundingRate,
  fakeFundingTime,
  fakeOpenInterestCcy,
} from '../packages/service/src/dev/fake-okx-data.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { openViaService, startService, type TestService } from './service-feed-support'

// 永续的持仓量、资金费率副图（#1995 M5）：真的服务进程（连假 OKX）、真的数据集请求、真的图。
// 假 OKX 回的资金费率历史与持仓量历史是自己构造的（形状照 2026-11-15 在 OKX 真接口上读到的一行，数值编的、可复算），
// 所以断言能认出每个点画得对不对：持仓量的线要过「柱上那个值」对应的高度，资金费率的柱按正负分色、伸向零线的两侧。
// 强平没有放进浏览器测试：OKX 的强平只收「比现在早不到 60 秒」的推送，而假行情的柱停在 2026-10-20，两边对不上（单测覆盖）。
// dpr 1 与 1.75 各跑一遍（画布上画的东西）。

test.describe.configure({ mode: 'serial' })

const PERP = 'BTCUSDT-PERP.OKX'
let service: TestService | null = null
let fake: FakeOkx | null = null
let dataDir: string | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
  dataDir = null
})

async function start() {
  fake = await startFakeOkx()
  dataDir = mkdtempSync(join(tmpdir(), 'katana-e2e-deriv-'))
  service = await startService({
    KATANA_OKX: 'fake',
    KATANA_OKX_FAKE_URL: fake.url,
    KATANA_OKX_FAKE_WS: fake.wsUrl,
    KATANA_DATA_DIR: dataDir,
  })
}

const OPEN = {
  kind: 'chart',
  symbol: PERP,
  connections: ['service:okx'],
  settings: { timeframe: 'H1' },
  width: 1000,
  height: 560,
  layers: [
    { id: 'oi', ref: 'open-interest', hidden: false },
    { id: 'funding', ref: 'funding-rate', hidden: false },
  ],
}

// 本机服务的用例不分缩放（playwright.config.ts 的 dpr1Only，各自起服务进程）：这一条在 dpr-1 项目里，自己开两个缩放的页面（1 与 1.75）各验一遍。
for (const dpr of [1, 1.75]) {
  test(`持仓量的线与资金费率的柱画在副图里，位置对得上假 OKX 的数（缩放 ${dpr}）`, async ({ browser, baseURL }) => {
    await start()
    const context = await browser.newContext({
      baseURL,
      deviceScaleFactor: dpr,
      viewport: { width: 1040, height: 600 },
    })
    const page = await context.newPage()
    try {
      await openViaService(page, () => service!.main(), OPEN)
      // 柱上带着衍生品数据（指标只读柱）
      await page.waitForFunction(
        () => {
          const bars = window.panelHarness.chart()?.mainSeries().bars() ?? []
          return bars.some((bar) => bar.openInterest !== undefined) && bars.some((bar) => bar.fundingRate !== undefined)
        },
        undefined,
        { timeout: 30_000 },
      )
      const sample = () =>
        page.evaluate(
          ({ fundingScale }) => {
            const chart = window.panelHarness.chart()!
            const bars = chart.mainSeries().bars()
            const range = chart.visibleLogicalRange()!
            const oiPane = chart.panes().find((item) => item.id === 'oi')
            const fundingPane = chart.panes().find((item) => item.id === 'funding')
            if (!oiPane || !fundingPane) return null
            const canvas = chart.screenshot()
            const scale = canvas.width / chart.element.clientWidth
            const g = canvas.getContext('2d')!
            // 副图里这一列（柱中线）从 y0 到 y1（CSS 像素）里有没有这个颜色（通道差之和 < 60）的像素
            const has = (x: number, y0: number, y1: number, color: number[]) => {
              const top = Math.round(Math.min(y0, y1) * scale)
              const height = Math.max(1, Math.round(Math.abs(y1 - y0) * scale))
              const data = g.getImageData(Math.round(x * scale), top, 1, height).data
              for (let at = 0; at < data.length; at += 4)
                if (
                  Math.abs(data[at] - color[0]) +
                    Math.abs(data[at + 1] - color[1]) +
                    Math.abs(data[at + 2] - color[2]) <
                  60
                )
                  return true
              return false
            }
            const BLUE = [0x3c, 0x86, 0xd8]
            const UP = [0x5b, 0xd3, 0x6b]
            const DOWN = [0xff, 0x5a, 0x5a]
            const first = Math.max(0, Math.ceil(range.from))
            const last = Math.min(bars.length - 1, Math.floor(range.to) - 1)
            const oi: boolean[] = []
            const funding: { sign: number; ok: boolean }[] = []
            const empty: boolean[] = []
            // 折线的最后一个点（最后一根有持仓量的柱）后面没有线段，线帽停在中线左边几像素
            let lastWithOi = -1
            for (let k = first; k <= last; k++) if (bars[k].openInterest !== undefined) lastWithOi = k
            for (let k = first; k <= last; k++) {
              const bar = bars[k]
              const x = chart.logicalToCoordinate(k)!
              if (bar.openInterest !== undefined) {
                const y = oiPane.top + chart.priceToCoordinate(bar.openInterest, 'oi')!
                oi.push(
                  has(x, y - 3, y + 3, BLUE) ||
                    (k === lastWithOi && [2, 4, 6, 8].some((back) => has(x - back, y - 3, y + 3, BLUE))),
                )
              } else {
                // 没有持仓量的柱：整个副图这一列都没有线（不拿上一根冒充）
                empty.push(!has(x, oiPane.top + 2, oiPane.top + oiPane.height - 2, BLUE))
              }
              if (bar.fundingRate !== undefined && Math.abs(bar.fundingRate) > fundingScale) {
                const zero = fundingPane.top + chart.priceToCoordinate(0, 'funding')!
                const tip = fundingPane.top + chart.priceToCoordinate(bar.fundingRate, 'funding')!
                const mid = (zero + tip) / 2
                funding.push({
                  sign: Math.sign(bar.fundingRate),
                  ok: has(x, mid - 1, mid + 1, bar.fundingRate > 0 ? UP : DOWN),
                })
              }
            }
            return { oi, empty, funding, bars: bars.length }
          },
          { fundingScale: 0.005 },
        )
      // 画布稳下来（副图的价格轴接上数据后会缓动）：取样里持仓量的点、资金费率的柱都对上为止
      await expect
        .poll(
          async () => {
            const result = await sample()
            return (
              result !== null &&
              result.oi.length > 20 &&
              result.oi.every(Boolean) &&
              result.funding.every((item) => item.ok)
            )
          },
          { timeout: 20_000 },
        )
        .toBe(true)
      const result = (await sample())!
      // 资金费率正负两种柱都在视野里（假数据在 -0.03% 到 +0.03% 之间循环），不会因为只有一种而空过
      expect(result.funding.some((item) => item.sign > 0)).toBe(true)
      expect(result.funding.some((item) => item.sign < 0)).toBe(true)
      // 值是假 OKX 的数：最后一根的资金费率是离它最近的一次结算
      const lastFunding = await page.evaluate(
        () => window.panelHarness.chart()!.mainSeries().bars().at(-1)!.fundingRate,
      )
      expect(lastFunding).toBeCloseTo(fakeFundingRate(fakeFundingTime(0)) * 100, 6)
      // 持仓量也是假 OKX 的数：每根柱上的值是结束在它之前的那个取样点（一小时一个）的值，不是别的数画得过线就算
      const withOi = await page.evaluate(() =>
        window.panelHarness
          .chart()!
          .mainSeries()
          .bars()
          .flatMap((bar) => (bar.openInterest === undefined ? [] : [{ time: bar.time, value: bar.openInterest }])),
      )
      expect(withOi.length).toBeGreaterThan(20)
      const HOUR = 3_600_000
      const latestSample = Math.floor(FAKE_NOW / HOUR) * HOUR
      for (const item of withOi.slice(-5))
        expect(item.value).toBeCloseTo(fakeOpenInterestCcy(Math.min(item.time + HOUR, latestSample)), 6)
    } finally {
      await context.close()
    }
  })
}
