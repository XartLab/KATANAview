// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { openViaService, startService, type TestService } from './service-feed-support'

// A 股分钟线的长历史（#3031，TSP X02）的浏览器测试：真的服务进程（A 股公开数据指向本机的假上游，分钟线往回 12 个交易日）、真的图。
// 5 分钟图一开 500 根（腾讯最近 320 根 + 东方财富更早的 180 根），往回拖，图一页一页往左补到东方财富的最早一根，到头时状态牌写
// 「分钟线更早的没有：东方财富最早到 <日期>」和可接本地通达信。图上的柱一根不多（12 × 48），没有补假柱。

test.describe.configure({ mode: 'serial' })

let service: TestService | null = null
let fake: FakeAshare | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

/**
 * 假上游分钟线往回几个交易日：12 × 48 = 576 根 5 分钟线，比一开的 500 根多一页不到。假上游用墙钟（品种目录要当天的盘后包，同 tdx-local.spec.ts），
 * 盘中跑时今天只到现在，所以总根数与最早一根由假上游自己说（东方财富 beg=0 回它有的全部）。
 */
const DAYS = 12

/** 假上游东方财富的 5 分钟线全部（beg=0 时不管 lmt）：几根、最早一根是哪天。 */
async function upstreamAll(upstream: FakeAshare): Promise<{ count: number; firstDay: string }> {
  const url = new URL(upstream.endpoints.eastmoneyKline)
  url.search = new URLSearchParams({
    secid: '0.300750',
    klt: '5',
    fqt: '0',
    beg: '0',
    end: '20500101',
    lmt: '1',
  }).toString()
  const lines = ((await (await fetch(url)).json()) as { data: { klines: string[] } }).data.klines
  upstream.requests.length = 0
  return { count: lines.length, firstDay: lines[0]!.slice(0, 10) }
}

/** 图上状态牌有几摞、摞里哪几块的包围盒相交（文字取前 8 个字，方便看是谁压了谁）。 */
const stackLayout = (page: Page) =>
  page.evaluate(() => {
    // 一摞 = 图上一块绝对定位的状态区（role=status）；另起一块浮在图上的说明也算一摞。
    const stacks = [...document.querySelectorAll('.kc-chart [role=status]')].filter(
      (element) => getComputedStyle(element).position === 'absolute' && (element.textContent ?? '') !== '',
    )
    const items = stacks.flatMap((stack) => [...stack.children])
    const boxes = items
      .map((item) => ({ text: (item.textContent ?? '').slice(0, 8), rect: item.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0)
    const overlaps: string[] = []
    for (let i = 0; i < boxes.length; i += 1)
      for (let j = i + 1; j < boxes.length; j += 1) {
        const [a, b] = [boxes[i]!.rect, boxes[j]!.rect]
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
          overlaps.push(`${boxes[i]!.text} × ${boxes[j]!.text}`)
      }
    return { stacks: stacks.length, overlaps }
  })

const barCount = (page: Page) => page.evaluate(() => window.panelHarness.chart()?.mainSeries().bars().length ?? 0)

test('5 分钟图往回拖到东方财富的最早一根：状态牌写明来源与日期、指出可接本地通达信，不补假柱', async ({ page }) => {
  fake = await startFakeAshare({ now: () => Date.now(), minuteDays: DAYS })
  const all = await upstreamAll(fake)
  expect(all.count).toBeGreaterThan(500)
  service = await startService({ KATANA_ASHARE: JSON.stringify({ endpoints: fake.endpoints }) })
  const lane = await service.lane(Date.now())
  await openViaService(page, () => lane.endpoint, {
    kind: 'chart',
    symbol: '300750.XSHE',
    settings: { timeframe: 'M5' },
    connections: ['service:ashare'],
    width: 900,
    height: 480,
  })
  // 一开 500 根：腾讯只给 320 根，多出来的是东方财富补的。
  await expect.poll(() => barCount(page), { timeout: 20_000 }).toBe(500)
  const status = page.getByRole('status').filter({ hasText: '分钟线更早的没有' })
  await expect(status).toHaveCount(0)

  // 按住图往右拖（看更早的），拖几次直到图说到头了。
  const plot = page.locator('.kc-chart canvas').first()
  const box = (await plot.boundingBox())!
  for (let drag = 0; drag < 12 && (await status.count()) === 0; drag += 1) {
    await page.mouse.move(box.x + 40, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 40, box.y + box.height / 2, { steps: 8 })
    await page.mouse.up()
    // 拖完等这一页补完（状态牌上「正在补更早的 K 线…」消失）再看到没到头。
    await expect(page.getByText('正在补更早的 K 线…')).toHaveCount(0)
  }
  // 日期的连字符是不断行的（U+2011，窄的时候不在连字符处折行）。
  const shown = all.firstDay.replaceAll('-', '\u2011')
  await expect(status).toContainText(`分钟线更早的没有：东方财富最早到 ${shown}`, { timeout: 10_000 })
  await expect(status).toContainText('本地通达信的 1、5 分钟文件')
  await expect(status.getByText(/东方财富最早到/)).toBeVisible()
  // 状态牌只有一摞（到头的说明与别的状态牌在同一摞里），摞里的牌子互不遮挡。
  await expect.poll(() => stackLayout(page)).toEqual({ stacks: 1, overlaps: [] })
  // 到头了：图上正好是假上游有的那么多，最早一根是那天北京时间 09:30 开的，没有补假柱。
  await expect.poll(() => barCount(page)).toBe(all.count)
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars()[0]!.time))
    .toBe(Date.parse(`${all.firstDay}T09:30:00+08:00`))
  // 东方财富被问到的分钟线请求不是 beg=0（那会不管 lmt、回全部历史）。
  const asked = fake.requests.filter((path) => path.startsWith('/eastmoney/') && path.includes('klt=5&'))
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.every((path) => !path.includes('beg=0&'))).toBe(true)
})
