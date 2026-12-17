// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'

// 「A 股盘面」模板（#1945，#448 的验收）：整个应用连测试车道的模拟 A 股数据（cn.* 数据集，2026-09-30 周三 20:00 北京时间，交易日已收盘）。
// 走用户的路：新建 › 从模板新建 › A 股复盘（#2355 前叫「A 股盘面」）；每格有数；换到往日、格子里的数跟着换；点板块、同组的涨停梯队筛到这个板块；断开数据源、每格写原因。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let lane: Lane | null = null

test.afterEach(async () => {
  if (lane) await lanes.remove(lane).catch(() => {})
  lane = null
})

async function connect(page: Page) {
  lane = await lanes.create(EVENING)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(EVENING)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
}

async function openBoard(page: Page, template = 'A 股复盘') {
  await connect(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: template }).click()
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

/**
 * 数字列与状态列不裁（#2878）：格里每个数字格、状态格的字放得下（scrollWidth <= clientWidth），每行看得见的格子右沿不出这一格。
 * 连板梯队是分组列表（DataGrid 的格子带 data-col），盘中异动是时间流（时间、类型、数值三格）。返回出问题的格（「列 字」），空数组是都放得下。
 */
const NUMBER_COLUMNS = ['changePercent', 'firstSealedAt', 'sealAmount', 'breaks', 'status']
const clippedCells = (cell: Locator) =>
  cell.evaluate((el, keys) => {
    const right = el.getBoundingClientRect().right
    const shown = (node: Element) => node.getClientRects().length > 0
    const reads = [
      ...keys.map((key) => `[data-row] [data-col="${key}"]`),
      '.kc-an-feed-time',
      '.kc-an-feed-type',
      '.kc-an-feed-value',
    ]
    const bad: string[] = []
    for (const node of el.querySelectorAll<HTMLElement>(reads.join(', ')))
      if (shown(node) && node.scrollWidth > node.clientWidth) bad.push(`裁了 ${node.textContent}`)
    for (const row of el.querySelectorAll('[data-row], .kc-an-feed > li'))
      for (const part of row.children)
        if (shown(part) && part.getBoundingClientRect().right > right + 0.5) bad.push(`出格 ${part.textContent}`)
    return bad
  }, NUMBER_COLUMNS)

/** 把这一格压到 width 像素宽（等同在宽屏上把它拖窄；210 是看板一格最窄的宽，board-fit.ts 的 MIN_TILE_PX），返回还原的函数。 */
async function narrowTile(cell: Locator, width: number) {
  await cell.evaluate((el, px) => {
    el.style.width = `${px}px`
    el.style.maxWidth = `${px}px`
  }, width)
  return () =>
    cell.evaluate((el) => {
      el.style.width = ''
      el.style.maxWidth = ''
    })
}

const board = (page: Page) => page.locator('.kc-board')
const tile = (page: Page, name: string) => board(page).locator(`.kc-board-tile[aria-label="${name}"]`)

test('从模板新建「A 股盘面」：每格有数，换往日数跟着换，点板块梯队筛到它，断开数据源每格写原因', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page)

  await expect(
    page.getByRole('navigation', { name: '工作区' }).getByRole('link', { name: /A 股复盘/ }),
  ).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.kc-pane')).toHaveCount(1)
  const tiles = board(page).locator('.kc-board-tile')
  await expect(tiles).toHaveCount(7)
  // 七格：顶上的市场状态，中间板块与涨停梯队，右边盘中异动，下面三格（页签里有第二个工具）。
  const names = ['市场状态', '热门板块', '连板梯队', '盘中异动', '市场宽度', '涨幅榜', '成交额榜']
  for (const name of names) await expect(tile(page, name)).toBeVisible()
  await expect(tiles.locator('.kc-board-tile-index')).toHaveText(['01', '02', '03', '04', '05', '06'])

  // 每格有数（车道的模拟数据），没有一格停在原因铭牌上。
  await expect(tile(page, '市场状态').getByText('上证指数')).toBeVisible({ timeout: 30_000 })
  await expect(tile(page, '市场状态').locator('.kc-an-headline-value').first()).toHaveText(/\d,\d{3}\.\d{2}/)
  await expect(tile(page, '热门板块').getByText('模拟概念 A')).toBeVisible()
  const ladder = tile(page, '连板梯队')
  await expect(ladder.getByText('模拟沪主板').first()).toBeVisible()
  await expect(ladder.getByText('模拟创业板').first()).toBeVisible()
  await expect(tile(page, '盘中异动').getByText('模拟科创板').first()).toBeVisible()
  await expect(tile(page, '市场宽度').getByText('上证指数', { exact: true })).toBeVisible()
  await expect(tile(page, '涨幅榜').locator('[data-row]').first()).toContainText('模拟')
  await expect(tile(page, '成交额榜').locator('[data-row]').first()).toContainText('模拟创业板')
  await expect(board(page).locator('.kc-board-idle')).toHaveCount(0)

  // 数字列与状态列不裁（#2878）：1600×900 整板下连板梯队的状态胶囊、盘中异动的涨跌幅都在格内、字写全；挤不下先省略名字，再收次要列。
  // 再把两格各压到 210px（看板一格最窄的宽）：照样不裁、整行不出格，涨跌幅照旧涨红跌绿带正负号。
  const changes = tile(page, '盘中异动')
  await expect(ladder.locator('[data-row] [data-col="status"]').first()).toBeVisible()
  await expect(changes.locator('.kc-an-feed-value').first()).toBeVisible()
  for (const cell of [ladder, changes]) await expect.poll(() => clippedCells(cell)).toEqual([])
  for (const cell of [ladder, changes]) {
    const restore = await narrowTile(cell, 210)
    await expect.poll(() => cell.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(210)
    await expect.poll(() => clippedCells(cell)).toEqual([])
    // 210px 的连板梯队：涨跌幅的小条在窄格里不画，列宽不给它留地方，状态列留得下（名字先省略，状态最后才收）。
    if (cell === ladder) await expect(ladder.locator('[data-row] [data-col="status"]').first()).toBeVisible()
    if (cell === changes) {
      const up = changes.locator('.kc-an-feed-value.is-up').first()
      const down = changes.locator('.kc-an-feed-value.is-down').first()
      await expect(up).toHaveText(/^\+\d/)
      await expect(down).toHaveText(/^[−-]\d/)
      // 涨红跌绿（A 股）：两种颜色都在、不一样，也不是名字的白字。
      const colorOf = (value: Locator) => value.evaluate((el) => getComputedStyle(el).color)
      const name = await colorOf(changes.locator('.kc-an-feed-name').first())
      await expect.poll(async () => new Set([await colorOf(up), await colorOf(down), name]).size).toBe(3)
    }
    await restore()
  }

  // 表比格子宽不裁：每一格的表要么收起低优先级的列、表头写「+N 列」（KatanaUI#122），要么在格内横向滚动，走得到最后一列；
  // 1600 宽下热门板块的表收起了列：点「+N 列」摊开全部、转成横向滚动，第一列固定不动，再点「收起」回来。
  for (const name of names) {
    const wraps = tile(page, name).locator('.kc-an-table-wrap')
    for (const wrap of await wraps.all()) await expect.poll(() => reach(wrap)).not.toBe('clipped')
  }
  const boardsWrap = tile(page, '热门板块').locator('.kc-an-table-wrap')
  await expect.poll(() => reach(boardsWrap)).toBe('fits')
  const moreColumns = boardsWrap.getByRole('button', { name: /^\+\d+ 列$/ })
  await expect(moreColumns).toBeVisible()
  await moreColumns.click()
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
  await boardsWrap.getByRole('button', { name: '收起' }).click()
  await expect(moreColumns).toBeVisible()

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

  // 题材热点是题材卡（#2194）：一个题材一张卡，写涨停家数与最高板，卡里是涨停成员。
  await tile(page, '热门板块').getByRole('tab', { name: '题材热点' }).click()
  const themes = tile(page, '题材热点')
  const firstCard = themes.locator('[data-slot="theme-card"]').first()
  await expect(firstCard).toContainText('模拟题材 A')
  await expect(firstCard.locator('[data-slot="theme-count"]')).toHaveText('2涨停')
  await expect(firstCard.locator('[data-slot="theme-board"]')).toHaveText('3板')
  await expect(firstCard.locator('[data-slot="theme-member"]').first()).toContainText('模拟')
  await tile(page, '题材热点').getByRole('tab', { name: '热门板块' }).click()
  await expect(ladder.getByText('3 板', { exact: true })).toBeVisible()
  await expect(ladder.getByText('晋级 1/1')).toBeVisible()

  // 换到往日（2026-09-29）：涨停梯队与题材热点都换成那天的数（最高板 3 板落到 2 板，沪主板晋级 1/3），不是空态、加载中或报错。
  await fillDateTime(page.locator('.kc-pane'), '交易日的日期', '2026-09-29')
  await expect(ladder.getByText('2 板', { exact: true })).toBeVisible()
  await expect(ladder.getByText('晋级 1/3')).toBeVisible()
  await expect(ladder.getByText('3 板', { exact: true })).toHaveCount(0)
  await expect(ladder.getByText('模拟沪主板').first()).toBeVisible()
  await expect(ladder.getByText('模拟创业板').first()).toBeVisible()
  await expect(ladder.locator('.kc-board-idle, .kc-board-lack')).toHaveCount(0)
  await tile(page, '热门板块').getByRole('tab', { name: '题材热点' }).click()
  await expect(firstCard.locator('[data-slot="theme-board"]')).toHaveText('2板')
  await tile(page, '题材热点').getByRole('tab', { name: '热门板块' }).click()
  // 只有当天行情的格（市场宽度）不装成往日：照旧是当天的数，数据时间写着 9 月 30 日。
  await expect(tile(page, '市场宽度').getByText('2026-09-30')).toBeVisible()
  // 来源在看板头上写一次（点阵字，各格同源就不重复，#2271）；长说明在格头的信息按钮里；模拟源的指数名、领涨股都是 A 股的中文名。
  await expect(board(page).locator('.kc-board-sources')).toHaveText(/^来源 · 模拟行情 · \d+ 秒刷新 · 非官方 API$/)
  await expect(ladder.locator('.kc-board-source')).toHaveCount(0)
  await expect(ladder.getByRole('button', { name: '「连板梯队」的说明' })).toBeVisible()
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
  await expect(ladder.getByText('模拟沪主板').first()).toBeVisible()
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
  await expect(board(page).locator('.kc-board-source, .kc-board-sources')).toHaveCount(0)
  await expect(board(page)).not.toContainText(/cn\.[a-zA-Z]+/)
  const stripText = tile(page, '市场状态').locator('.kc-board-lack-text')
  await expect(stripText).toBeVisible()
  await expect.poll(() => stripText.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(errors).toEqual([])
})

// 「题材涨停」首屏（#2194）：上面市场全景条，中间题材卡，下面涨停时间线与连板梯队两个页签。走用户的路：新建 › 从模板新建 › 题材涨停，
// 看每块有数、悬停题材卡成员出涨停原因小卡、切到梯队页签。
test('从模板新建「题材涨停」：全景条、题材卡、涨停时间线有数，悬停成员出涨停原因，梯队在第二个页签', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '题材涨停')
  await expect(tile(page, '市场全景')).toBeVisible()
  await expect(tile(page, '题材热点')).toBeVisible()
  await expect(tile(page, '最新涨停')).toBeVisible()
  // 全景条：五个大数是家数，没有来源的读数写「—」不写 0。
  const pulse = tile(page, '市场全景').locator('[data-slot="market-pulse"]')
  await expect(pulse.locator('[data-slot="pulse-count"]')).toHaveCount(5, { timeout: 30_000 })
  await expect(pulse.locator('[data-slot="pulse-reading"]').filter({ hasText: '主力净流入' })).toContainText('—')
  // 题材卡：一个题材一张卡，成员是涨停票；悬停成员出小卡，写涨停原因与封单额（万 / 亿），移开就收。
  const card = tile(page, '题材热点').locator('[data-slot="theme-card"]').first()
  await expect(card).toContainText('模拟题材 A')
  // 成员右边是连板（首板、3板），不是一排「—」；分布柱的档名不被省略号截掉（区间档上下两行写两端）。
  await expect(card.locator('[data-slot="theme-member"]')).toContainText(['首板', '3板'])
  await expect(tile(page, '市场全景').locator('.kc-an-bin').first()).toBeVisible()
  const member = card.locator('[data-slot="theme-member"]').first()
  await member.hover()
  const hover = page.locator('.kc-an-hovercard')
  await expect(hover).toContainText('涨停原因')
  await expect(hover).toContainText('模拟题材 A')
  await expect(hover).toContainText(/封单额\s*[\d.,]+[万亿]/)
  await page.mouse.move(0, 0)
  await expect(hover).toHaveCount(0)
  // 涨停时间线是蛇形时刻轴，按封板的分钟聚合；第二个页签是连板梯队。
  await expect(tile(page, '最新涨停').locator('[data-slot="limit-up-timeline"]')).toBeVisible()
  await tile(page, '最新涨停').getByRole('tab', { name: '涨停梯队' }).click()
  // 梯队的报头「龙头」也写这只票的名字（#2463），数据先到时同名的有两处：取表里那一行（名字列）。
  await expect(tile(page, '涨停梯队').locator('.kc-an-symbol-name', { hasText: '模拟沪主板' })).toBeVisible()
  expect(errors).toEqual([])
})

// 「盘前盘中盘后」（#2194）：一张看板、三个页签，盘前、盘中、盘后；原来分开的几份模板合进来了。选的页刷新后还在（存在看板布局里）。
test('从模板新建「盘前盘中盘后」：盘前、盘中、盘后三个页签各一整屏，选的页刷新后保持', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '盘前盘中盘后')
  const pages = board(page).getByRole('tablist', { name: '看板的页' })
  await expect(pages.getByRole('tab')).toHaveText(['盘前', '盘中', '盘后'])
  await expect(pages.getByRole('tab', { name: '盘前' })).toHaveAttribute('aria-selected', 'true')
  await expect(tile(page, '早报')).toBeVisible()
  await expect(tile(page, '连板梯队')).toHaveCount(0)

  await pages.getByRole('tab', { name: '盘中', exact: true }).click()
  await expect(pages.getByRole('tab', { name: '盘中', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(tile(page, '连板梯队')).toBeVisible()
  // 报头（市场状态）已有封板率与最高连板，梯队那格不再画一遍；晋级率几项还在（0059 同屏不重复）。
  await expect(tile(page, '连板梯队')).not.toContainText('封板率')
  await expect(tile(page, '连板梯队')).not.toContainText('最高板')
  await expect(tile(page, '连板梯队')).toContainText('1 进 2 晋级率')
  await expect(tile(page, '早报')).toHaveCount(0)

  await pages.getByRole('tab', { name: '盘后' }).click()
  await expect(tile(page, '复盘总结')).toBeVisible()
  await expect(tile(page, '市场宽度')).toBeVisible()
  // 刷新后还在盘后这一页。
  await page.reload()
  await expect(
    board(page).getByRole('tablist', { name: '看板的页' }).getByRole('tab', { name: '盘后' }),
  ).toHaveAttribute('aria-selected', 'true', { timeout: 40_000 })
  await expect(tile(page, '复盘总结')).toBeVisible()
  expect(errors).toEqual([])
})

// 同一份数据换画法（issue #2225，决策记录 0058「落地」第 2 步）：「盘前盘中盘后」盘中页里炸板的涨停池从表格换成条形榜，再换回默认，选了刷新后还在；
// 快讯从消息流换成时间线。走用户的路：指到格头点「画法」，从下拉里选。
test('看板换画法：涨停池表格换成条形榜再换回，刷新后保持；快讯换成时间线', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '盘前盘中盘后')
  // 盘中一页：原来的「综合看盘」（#2194 合进「盘前盘中盘后」的页签）。
  await page.getByRole('tab', { name: '盘中', exact: true }).click()

  // 炸板的涨停池：这一格叠着「涨停池」与「回封」两个页签，当前是涨停池（预选炸板池）。
  const pool = board(page).locator('.kc-board-tile', { has: page.getByRole('tab', { name: '回封' }) })
  await expect(pool.locator('[data-row]').first()).toBeVisible({ timeout: 40_000 })
  await expect(pool.locator('[role="columnheader"]').first()).toBeVisible()
  await expect(pool.locator('.kc-an-barlist')).toHaveCount(0)

  const choose = async (tileLocator: Locator, tool: string, view: string | RegExp) => {
    await tileLocator.getByRole('button', { name: `「${tool}」的画法` }).click()
    await page.getByRole('menuitemradio', { name: view }).click()
  }
  // 候选：原来的表格标「默认」排第一，后面按目录顺序。
  await pool.getByRole('button', { name: '「涨停池」的画法' }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText([/表格（默认）/, '分组列表', '条形榜', '矩形树'])
  await expect(page.getByRole('menuitemradio', { name: '表格（默认）' })).toBeChecked()
  await page.getByRole('menuitemradio', { name: '条形榜' }).click()

  // 换成条形榜：名称 + 涨跌幅的正负条，表头没了；联动字段带过来，点一行还是换同组的品种。
  await expect(pool.locator('.kc-an-barlist li').first()).toBeVisible()
  await expect(pool.locator('[role="columnheader"]')).toHaveCount(0)
  await expect(pool.locator('.kc-an-barlist-name').first()).toContainText('模拟')
  await expect(pool.locator('.kc-an-barlist-value').first()).toHaveText(/%$/)
  // 别的格不受影响：跌停那一格还是表格。
  await expect(
    board(page)
      .locator('.kc-board-tile', { has: page.getByRole('tab', { name: '炸板回落' }) })
      .locator('[role="columnheader"]')
      .first(),
  ).toBeVisible()

  // 刷新后保持：选择存在看板布局里，跟着工作区存。
  await page.reload()
  await expect(pool.locator('.kc-an-barlist li').first()).toBeVisible({ timeout: 40_000 })
  await expect(pool.locator('[role="columnheader"]')).toHaveCount(0)

  // 换回默认：表格回来，布局里不再留这一项。
  await choose(pool, '涨停池', '表格（默认）')
  await expect(pool.locator('[role="columnheader"]').first()).toBeVisible()
  await expect(pool.locator('.kc-an-barlist')).toHaveCount(0)

  // 矩形树有、贡献条没有（#2231）：大小只从数据集标了「可相加」的字段里挑（成交额、市值），按「第一个 value」会绑到现价上；
  // 贡献条要能正能负的量，可相加区分不了，仍不出。
  await pool.getByRole('button', { name: '「涨停池」的画法' }).click()
  await expect(page.getByRole('menuitemradio', { name: '贡献条' })).toHaveCount(0)
  await page.getByRole('menuitemradio', { name: '矩形树' }).click()
  await expect(pool.locator('[role="columnheader"]')).toHaveCount(0)
  const sizes = pool.getByRole('combobox', { name: '大小来自' })
  await expect(sizes).toBeVisible()
  await expect(sizes).toHaveText(/成交额/)
  await sizes.click()
  const sizeOptions = page.getByRole('option')
  await expect(sizeOptions.filter({ hasText: '成交额' })).toHaveCount(1)
  await expect(sizeOptions.filter({ hasText: /现价|价格/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await choose(pool, '涨停池', '表格（默认）')
  await expect(pool.locator('[role="columnheader"]').first()).toBeVisible()

  // 快讯：右边栏的「大盘直播」，消息流换成时间线；换的是这一个页签，别的页签不动。
  const rail = board(page).locator('.kc-board-tile.is-rail')
  await rail.getByRole('tab', { name: '大盘直播' }).click()
  await expect(rail.locator('.kc-an-feed li').first()).toBeVisible({ timeout: 30_000 })
  await rail.getByRole('button', { name: '「大盘直播」的画法' }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText([/消息流（默认）/, '表格', '时间线'])
  await page.getByRole('menuitemradio', { name: '时间线' }).click()
  await expect(rail.locator('.kc-an-feed li')).toHaveCount(0)
  await expect(rail.getByRole('region', { name: '大盘直播' })).toBeVisible()
  await expect(rail.locator('.k-tl-marker').first()).toHaveAccessibleName(/模拟快讯/)
  // 只换了这一个页签：切到别的页签，它自己的画法不受影响；回到大盘直播还是时间线。
  await rail.getByRole('tab', { name: '最新涨停' }).click()
  await expect(rail.locator('[data-slot="limit-up-timeline"]')).toBeVisible()
  await rail.getByRole('tab', { name: '大盘直播' }).click()
  await expect(rail.getByRole('region', { name: '大盘直播' })).toBeVisible()
  expect(errors).toEqual([])
})

// 独立的分析面板也能换：画法存在面板设置 views 里，工具条上的「画法」改它；排名类的工具先列条形榜（意图 ranking，#2224）。
test('分析面板换画法：涨幅榜换成条形榜，刷新后保持，换回表格', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await connect(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新面板' }).click()
  await page.getByRole('menuitem', { name: '涨幅榜', exact: true }).click()
  const pane = page.locator('.kc-pane', { has: page.getByRole('button', { name: '「涨幅榜」的画法' }) })
  await expect(pane.locator('[data-row]').first()).toBeVisible({ timeout: 40_000 })

  await pane.getByRole('button', { name: '「涨幅榜」的画法' }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText([/表格（默认）/, '条形榜', '分组列表', '矩形树'])
  await page.getByRole('menuitemradio', { name: '条形榜' }).click()
  await expect(pane.locator('[role="columnheader"]')).toHaveCount(0)
  await expect(pane.locator('.kc-an-barlist li').first()).toBeVisible()

  await page.reload()
  await expect(pane.getByRole('button', { name: '「涨幅榜」的画法' })).toBeVisible({ timeout: 40_000 })
  await expect(pane.locator('[role="columnheader"]')).toHaveCount(0)
  await expect(pane.locator('.kc-an-barlist li').first()).toBeVisible()

  await pane.getByRole('button', { name: '「涨幅榜」的画法' }).click()
  await page.getByRole('menuitemradio', { name: '表格（默认）' }).click()
  await expect(pane.locator('[role="columnheader"]').first()).toBeVisible()
  expect(errors).toEqual([])
})

// 还没接数据源的块不占主位（#2271 第 1 条）：「选股分析」里的「历史牛股」没接数据源，格子里只剩接上的；底下一行「还没接上」，点开写缺什么；
// 整份都没接上的「基金与 ETF」不在「从模板新建」里。
test('从模板新建「选股分析」：主位只有接上的格，没接上的收在底下一行，点开写缺什么；「基金与 ETF」不在模板里', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '选股分析')

  await expect(tile(page, 'RPS 强度')).toBeVisible()
  await expect(tile(page, '百日新高')).toBeVisible()
  await expect(board(page).locator('.kc-board-tile')).toHaveCount(3)
  await expect(board(page).locator('.kc-board-tile.is-pending')).toHaveCount(0)
  await expect(board(page).getByText('未接数据源')).toHaveCount(0)
  await expect(board(page).getByRole('tab', { name: '历史牛股' })).toHaveCount(0)

  const waiting = board(page).getByRole('group', { name: '还没接上的组件' })
  await expect(waiting).toContainText('还没接上')
  await waiting.getByRole('button', { name: '历史牛股' }).click()
  const detail = page.getByRole('dialog', { name: '「历史牛股」还没接上' })
  await expect(detail).toContainText('260 个交易日')
  await expect(detail).toContainText('还没有能给的连接')
  await page.keyboard.press('Escape')

  // 「情绪恐贪」里的恐贪指数接上了（#2483，#2679 改成按历史校准）：三格都在主位，读数是 0 到 100 的数，底下没有「还没接上」。
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  const menu = page.getByRole('menu', { name: '从模板新建' })
  await expect(menu.getByRole('menuitem', { name: '基金与 ETF' })).toHaveCount(0)
  await expect(menu.getByText('A 股 · 实用工具')).toHaveCount(0)
  await menu.getByRole('menuitem', { name: '情绪恐贪' }).click()
  await expect(tile(page, '市场宽度')).toBeVisible()
  await expect(board(page).locator('.kc-board-tile')).toHaveCount(3)
  await expect(tile(page, '恐贪指数')).toContainText(/分位等权合成/)
  await expect(tile(page, '恐贪指数').locator('.kc-an-fg-score')).toHaveText(/^\d{1,3}$/)
  await expect(board(page).getByRole('group', { name: '还没接上的组件' })).toHaveCount(0)
  expect(errors).toEqual([])
})
