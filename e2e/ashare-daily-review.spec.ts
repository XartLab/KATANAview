// SPDX-License-Identifier: AGPL-3.0-only
import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'

const expect = baseExpect.configure({ timeout: 30_000 })
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

/** 旗头的高是 16、行高 18（packages/chart 的 event-flags.ts）：旗子画在画布上，没有 DOM，按指针与手型认。 */
const HEADER_Y = 8
const ROW = 18

/**
 * 同一分钟（09:35）多塞 20 条异动：模拟数据一分钟最多 3 条，凑不出要分页的旗。改的是服务回的那一帧，走的还是真的取数与画图。
 * 最后一条（列表里排最后）是模拟概念 B，其余是模拟概念 A。
 */
async function crowd(page: Page) {
  await page.routeWebSocket(/./, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (typeof message !== 'string' || !message.includes('rocket_launch')) return socket.send(message)
      const frame: unknown = JSON.parse(message, (_key, value: unknown) => {
        const rows = value as { type?: unknown; clock?: string; board?: string }[]
        if (!Array.isArray(value)) return value
        const first = rows.find((row) => row?.type === 'rocket_launch')
        if (!first) return value
        const extra = Array.from({ length: 20 }, (_, i) => ({ ...first, board: i < 19 ? '模拟概念 A' : '模拟概念 B' }))
        return [...rows, ...extra]
      })
      socket.send(JSON.stringify(frame))
    })
  })
}

async function openReview(page: Page) {
  lane = await lanes.create(EVENING)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve(endpoint),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(EVENING)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '每日复盘' }).click()
}

const pane = (page: Page, text: string) => page.locator('.kc-pane').filter({ hasText: text }).last()

/** 换页在下一帧才重画：等两帧再看指着的是什么。 */
const painted = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** 指针挪到这里，是不是手型（指着可点的东西）。 */
async function pointerAt(page: Page, x: number, y: number) {
  await page.mouse.move(x, y)
  return page.evaluate(([px, py]) => getComputedStyle(document.elementFromPoint(px, py)!).cursor === 'pointer', [x, y])
}

/** 沿旗道找第一面旗（09:35 那面），停在上面展开列表。返回旗里的一点。 */
async function openFlag(page: Page, host: Locator) {
  const box = (await host.boundingBox())!
  for (let x = box.x + 2; x < box.x + box.width; x += 6) {
    if (await pointerAt(page, x, box.y + HEADER_Y)) {
      await painted(page)
      return { x: x + 4, top: box.y, height: box.height }
    }
  }
  throw new Error('旗道上没有旗')
}

/** 当前交易日（热点概览表头的日期框）。 */
const tradeDate = async (overview: Locator) =>
  overview
    .getByRole('group', { name: '交易日的日期' })
    .getByRole('spinbutton')
    .evaluateAll((segments) => segments.map((one) => (one as HTMLInputElement).value || one.textContent).join('-'))

test('每日复盘：事件图画得出来，旗子展开、翻页、点到最后一项联动板块，换日后日线滚到那天', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await crowd(page)
  await openReview(page)

  const host = page.locator('.kc-an-series-events-chart')
  await expect(async () => {
    const box = (await host.locator('canvas').first().boundingBox())!
    expect(box.width).toBeGreaterThan(300)
    expect(box.height).toBeGreaterThan(100)
  }).toPass()
  // 右边两张图换到一只票。
  await page
    .getByRole('row', { name: /^在联动组里换到 3097/ })
    .first()
    .click()
  const daily = pane(page, '个股日线')
  await expect(daily).toContainText(/现价 \d/)
  await page.screenshot({ path: test.info().outputPath('page.png') })

  // 宽窗格：悬停旗子展开，点第二行，联动组的板块换过去。
  const members = pane(page, '板块成分')
  const flag = await openFlag(page, host)
  expect(await pointerAt(page, flag.x, flag.top + 16 + ROW / 2)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('flag.png') })
  await page.mouse.click(flag.x, flag.top + 16 + ROW * 1.5)
  await members.getByRole('tab', { name: /^板块成分/ }).click()
  await expect(pane(page, '板块成分')).toContainText('联动板块模拟概念 C')

  // 窄窗格（180 px）：一列放不下，翻到最后一页，点最后一项。
  await host.evaluate((element) => (element.parentElement!.style.width = '180px'))
  await expect.poll(async () => (await host.boundingBox())!.width).toBeLessThan(200)
  await page.mouse.move(0, 0)
  // 换宽后下一帧重铺重画：等到旗头指得着。
  await painted(page)
  let narrow!: Awaited<ReturnType<typeof openFlag>>
  await expect(async () => {
    narrow = await openFlag(page, host)
  }).toPass()
  let bottom = narrow.top + 16
  while (bottom + 3 < narrow.top + narrow.height && (await pointerAt(page, narrow.x, bottom + 3))) bottom += 3
  const pager = bottom - ROW / 2
  await page.mouse.move(0, 0)
  await openFlag(page, host)
  // 末页不满：翻页行上面那一行空着。
  let turned = 0
  while (await pointerAt(page, narrow.x, pager - ROW)) {
    expect(++turned, '翻页行点不动').toBeLessThan(6)
    await page.mouse.click(narrow.x, pager)
    await painted(page)
  }
  expect(turned).toBeGreaterThan(0)
  await page.screenshot({ path: test.info().outputPath('narrow.png') })
  let last = pager - ROW
  while (!(await pointerAt(page, narrow.x, last))) last -= ROW
  await page.mouse.click(narrow.x, last)
  await expect(pane(page, '板块成分')).toContainText('联动板块模拟概念 B')
  await host.evaluate((element) => (element.parentElement!.style.width = ''))

  // 换日：日线图滚到那天。这天比图上已经到的柱都早，要先分页补历史。点图的左右两端读日期（点 K 线就是选那天）。
  const overview = pane(page, '热点概览')
  const target = '2024-03-05'
  const edge = async (side: 'left' | 'right') => {
    const box = (await daily.boundingBox())!
    const before = await tradeDate(overview)
    await page.mouse.click(side === 'left' ? box.x + 60 : box.x + box.width - 90, box.y + box.height / 2)
    await expect.poll(() => tradeDate(overview)).not.toBe(before)
    return tradeDate(overview)
  }
  expect((await edge('left')) > target).toBe(true)
  // 换到这天并等补历史结束：同组的分时图补不到这么早的分钟线，出限制提示就是这一轮补完了。
  const goTo = async () => {
    await fillDateTime(overview, '交易日的日期', target)
    await expect(page.getByText(/的分钟线取不到/)).toBeVisible()
    await expect(page.getByText(/正在补/)).toHaveCount(0)
    await painted(page)
  }
  await expect(async () => {
    await goTo()
    const left = await edge('left')
    await goTo()
    const right = await edge('right')
    expect(left <= target && target <= right, `${left} ~ ${right}`).toBe(true)
  }).toPass({ timeout: 60_000 })
  await goTo()
  await page.mouse.move(0, 0)
  await painted(page)
  await page.screenshot({ path: test.info().outputPath('date.png') })
  expect(errors).toEqual([])
})
