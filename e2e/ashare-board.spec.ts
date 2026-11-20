// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'

// 「A 股盘面」模板（#1945，#448 的验收）：整个应用连测试车道的模拟 A 股数据（cn.* 数据集，2026-09-30 周三 20:00 北京时间，交易日已收盘）。
// 走用户的路：新建 › 从模板新建 › A 股盘面；每格有数；换到往日、格子里的数跟着换；点板块、同组的涨停梯队筛到这个板块；断开数据源、每格写原因。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

async function openBoard(page: Page) {
  lane = await lanes.create(EVENING)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(EVENING)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: 'A 股盘面' }).click()
}

/**
 * 格里每个表：要么每个表头的右边缘都在格子里，要么表能在格内横向滚动（overflow-x 是 auto 或 scroll），滚到最右后最后一个表头完整可见；
 * 被裁掉又不能滚就是「clipped」。返回走的是哪一种；滚过的表滚回原位。
 */
const reach = (wrap: Locator) =>
  wrap.evaluate((el) => {
    const cell = el.closest('.kc-board-tile')!.getBoundingClientRect()
    const heads = [...el.querySelectorAll('[role="columnheader"]')].filter((head) => head.getClientRects().length > 0)
    const last = heads[heads.length - 1]
    if (!last) return 'empty'
    if (last.getBoundingClientRect().right <= cell.right + 0.5) return 'fits'
    const scroller = el.querySelector<HTMLElement>('.k-grid-scroll')!
    const overflow = getComputedStyle(scroller).overflowX
    if (scroller.scrollWidth <= scroller.clientWidth || (overflow !== 'auto' && overflow !== 'scroll')) return 'clipped'
    scroller.scrollLeft = scroller.scrollWidth
    const seen = last.getBoundingClientRect().right <= cell.right + 0.5
    scroller.scrollLeft = 0
    return seen ? 'scrolls' : 'clipped'
  })

const board = (page: Page) => page.locator('.kc-board')
const tile = (page: Page, name: string) => board(page).locator(`.kc-board-tile[aria-label="${name}"]`)

test('从模板新建「A 股盘面」：每格有数，换往日数跟着换，点板块梯队筛到它，断开数据源每格写原因', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page)

  await expect(
    page.getByRole('navigation', { name: '工作区' }).getByRole('link', { name: /A 股盘面/ }),
  ).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.kc-pane')).toHaveCount(1)
  const tiles = board(page).locator('.kc-board-tile')
  await expect(tiles).toHaveCount(7)
  // 七格：顶上的市场状态，中间板块与涨停梯队，右边盘中异动，下面三格（页签里有第二个工具）。
  const names = ['市场状态', '热门板块', '涨停梯队', '盘中异动', '市场宽度', '涨幅榜', '成交额榜']
  for (const name of names) await expect(tile(page, name)).toBeVisible()
  await expect(tiles.locator('.kc-board-tile-index')).toHaveText(['01', '02', '03', '04', '05', '06'])

  // 每格有数（车道的模拟数据），没有一格停在原因铭牌上。
  await expect(tile(page, '市场状态').getByText('上证指数')).toBeVisible({ timeout: 30_000 })
  await expect(tile(page, '市场状态').locator('.kc-an-headline-value').first()).toHaveText(/\d,\d{3}\.\d{2}/)
  await expect(tile(page, '热门板块').getByText('模拟概念 A')).toBeVisible()
  const ladder = tile(page, '涨停梯队')
  await expect(ladder.getByText('模拟沪主板')).toBeVisible()
  await expect(ladder.getByText('模拟创业板')).toBeVisible()
  await expect(tile(page, '盘中异动').getByText('模拟科创板').first()).toBeVisible()
  await expect(tile(page, '市场宽度').getByText('上证指数', { exact: true })).toBeVisible()
  await expect(tile(page, '涨幅榜').locator('[data-row]').first()).toContainText('模拟')
  await expect(tile(page, '成交额榜').locator('[data-row]').first()).toContainText('模拟创业板')
  await expect(board(page).locator('.kc-board-idle')).toHaveCount(0)

  // 表比格子宽就在格内横向滚动，不裁：每一格的表都走得到最后一列；1600 宽下热门板块的表走的是横向滚动，第一列固定不动。
  for (const name of names) {
    const wraps = tile(page, name).locator('.kc-an-table-wrap')
    for (const wrap of await wraps.all()) await expect.poll(() => reach(wrap)).not.toBe('clipped')
  }
  const boardsWrap = tile(page, '热门板块').locator('.kc-an-table-wrap')
  await expect.poll(() => reach(boardsWrap)).toBe('scrolls')
  await boardsWrap.evaluate((el) => (el.querySelector('.k-grid-scroll')!.scrollLeft = 1e6))
  await expect
    .poll(() =>
      boardsWrap.evaluate((el) => {
        const first = el.querySelector('[data-row] [data-col]')!.getBoundingClientRect().left
        return Math.abs(first - el.getBoundingClientRect().left) < 1
      }),
    )
    .toBe(true)
  await boardsWrap.evaluate((el) => (el.querySelector('.k-grid-scroll')!.scrollLeft = 0))

  // 题材轮动：板块格的第二个页签，题材 × 最近 5 个交易日，列头从旧到新。
  await tile(page, '热门板块').getByRole('tab', { name: '题材轮动' }).click()
  await expect(tile(page, '题材轮动').locator('[role="columnheader"]')).toHaveText([
    '题材',
    '前 4 日',
    '前 3 日',
    '前 2 日',
    '前 1 日',
    '当日',
    '合计',
  ])
  await expect(tile(page, '题材轮动').locator('[data-row]').first().locator('[data-col]').first()).toHaveText(
    '模拟题材 A',
  )
  await tile(page, '题材轮动').getByRole('tab', { name: '热门板块' }).click()

  await tile(page, '热门板块').getByRole('tab', { name: '题材热点' }).click()
  const themes = tile(page, '题材热点')
  await expect(themes.locator('[data-row]').first().locator('[data-col]')).toHaveText([
    '模拟题材 A',
    '2',
    '3',
    '模拟沪主板',
  ])
  await tile(page, '题材热点').getByRole('tab', { name: '热门板块' }).click()
  await expect(ladder.getByText('3 板')).toBeVisible()
  await expect(ladder.getByText('晋级 1/1')).toBeVisible()

  // 换到往日（2026-09-29）：涨停梯队与题材热点都换成那天的数（最高板 3 板落到 2 板，沪主板晋级 1/3），不是空态、加载中或报错。
  await fillDateTime(page.locator('.kc-pane'), '交易日的日期', '2026-09-29')
  await expect(ladder.getByText('2 板', { exact: true })).toBeVisible()
  await expect(ladder.getByText('晋级 1/3')).toBeVisible()
  await expect(ladder.getByText('3 板', { exact: true })).toHaveCount(0)
  await expect(ladder.getByText('模拟沪主板')).toBeVisible()
  await expect(ladder.getByText('模拟创业板')).toBeVisible()
  await expect(ladder.locator('.kc-board-idle, .kc-board-lack')).toHaveCount(0)
  await tile(page, '热门板块').getByRole('tab', { name: '题材热点' }).click()
  await expect(themes.locator('[data-row]').first().locator('[data-col]')).toHaveText([
    '模拟题材 A',
    '2',
    '2',
    '模拟沪主板',
  ])
  await tile(page, '题材热点').getByRole('tab', { name: '热门板块' }).click()
  // 只有当天行情的格（市场宽度）不装成往日：照旧是当天的数，数据时间写着 9 月 30 日。
  await expect(tile(page, '市场宽度').getByText('2026-09-30')).toBeVisible()
  // 格底一行来源（点阵字），长说明在格头的信息按钮里；模拟源的指数名、领涨股都是 A 股的中文名。
  await expect(ladder.locator('.kc-board-source')).toHaveText(/^SOURCE · 模拟行情 · \d+ 秒刷新 · 非官方 API$/)
  await expect(ladder.getByRole('button', { name: '「涨停梯队」的说明' })).toBeVisible()
  await expect(tile(page, '热门板块').getByText('模拟沪主板')).toBeVisible()
  await expect(tile(page, '热门板块').getByText(/USDT/)).toHaveCount(0)

  // 点概念板块：梯队只能按行业筛，写原因，不写「这一天没有涨停」。
  await tile(page, '热门板块').getByRole('gridcell', { name: '模拟概念 A' }).click()
  await expect(ladder.getByText('梯队只能按行业筛，概念板块筛不了')).toBeVisible()
  await expect(ladder.getByText('这一天没有涨停')).toHaveCount(0)

  // 点板块：同组的涨停梯队筛到这个板块（行业）。梯队本来有创业板（半导体）与沪主板（机器人）。
  await tile(page, '热门板块').getByRole('combobox', { name: '板块类型' }).click()
  await page.getByRole('option', { name: '行业', exact: true }).click()
  await tile(page, '热门板块').getByRole('gridcell', { name: '机器人' }).click()
  await expect(ladder.getByText('模拟沪主板')).toBeVisible()
  await expect(ladder.getByText('模拟创业板')).toHaveCount(0)

  // 断开数据源：每一格写原因，不留旧数、不放样本。
  await page.getByRole('button', { name: /个连接/ }).click()
  await page.getByRole('button', { name: '管理连接…' }).click()
  await page.getByRole('button', { name: '断开 sim 公开行情' }).click()
  await page.keyboard.press('Escape')
  // 入口只在看板顶上给一次；各格只写一行原因，不放按钮、不写数据集编号，指数带的提示不被裁掉。
  await expect(board(page).locator('.kc-board-banner')).toContainText('未连接 A 股数据源')
  await expect(page.getByRole('button', { name: '连接…', exact: true })).toHaveCount(1)
  for (const name of names) {
    const lack = tile(page, name).locator('.kc-board-lack')
    await expect(lack.locator('.kc-board-lack-text')).toContainText('没有数据源提供', { timeout: 30_000 })
    await expect(tile(page, name).getByRole('button', { name: '连接…' })).toHaveCount(0)
    await expect(tile(page, name).locator('[data-col]')).toHaveCount(0)
  }
  await expect(board(page).locator('.kc-board-source')).toHaveCount(0)
  await expect(board(page)).not.toContainText(/cn\.[a-zA-Z]+/)
  const stripText = tile(page, '市场状态').locator('.kc-board-lack-text')
  await expect(stripText).toBeVisible()
  await expect.poll(() => stripText.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(errors).toEqual([])
})
