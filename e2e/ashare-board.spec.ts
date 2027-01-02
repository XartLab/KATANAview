// SPDX-License-Identifier: AGPL-3.0-only
import { openConnectionWindow } from './journeys/app'
import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { newFromTemplate } from './new-from-template'

// 每格要等自己的首次取数，几条测试一起跑、机器忙时常超过默认的 5 秒：整份文件统一等到 30 秒，不逐行补。
const expect = baseExpect.configure({ timeout: 30_000 })
// 整条测试的总时限也跟着放宽（默认 30 秒，等一次首次取数就用完了）；自己写了 setTimeout 的照自己的。
test.describe.configure({ timeout: 90_000 })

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
}

async function openBoard(page: Page, template = 'A 股复盘') {
  await connect(page)
  await newFromTemplate(page, template)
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
      '.k-move-value',
      '.k-move-type',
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
/** 看过的页切走后还留着（BoardPage.tsx），只找亮着的这一页。 */
const shownPage = (page: Page) => board(page).locator('.kc-board-page[data-shown="true"]')
/** 换页在面板的工具条上（#3124），不在看板里。 */
const pagesOf = (page: Page) => page.getByRole('tablist', { name: '看板的页' })
/** 这一格不管现在停在哪个页签：按它叠着的一个页签找。 */
const withTab = (page: Page, name: string) =>
  shownPage(page).locator('.kc-board-tile', { has: page.getByRole('tab', { name, exact: true }) })
const tile = (page: Page, name: string) => shownPage(page).locator(`.kc-board-tile[aria-label="${name}"]`)

test('从模板新建「A 股盘面」：每格有数，换往日数跟着换，点板块梯队筛到它，断开数据源每格写原因', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page)

  await expect(page.getByRole('navigation', { name: '工作区' }).getByRole('tab', { name: /A 股复盘/ })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(page.locator('.kc-pane')).toHaveCount(1)
  const tiles = board(page).locator('.kc-board-tile')
  await expect(tiles).toHaveCount(7)
  // 七格：顶上的市场状态，中间板块与涨停梯队，右边盘中异动，下面三格（页签里有第二个工具）。
  const names = ['市场状态', '热门板块', '连板梯队', '盘中异动', '市场宽度', '涨幅榜', '成交额榜']
  for (const name of names) await expect(tile(page, name)).toBeVisible()
  await expect(tiles.locator('.kc-board-tile-index')).toHaveText(['01', '02', '03', '04', '05', '06'])

  // 每格有数（车道的模拟数据），没有一格停在原因铭牌上。
  await expect(tile(page, '市场状态').getByText('上证指数', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(tile(page, '市场状态').locator('.kc-mh-value').first()).toHaveText(/\d,\d{3}\.\d{2}/)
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
  await expect(changes.locator('[data-row] [data-col="changePercent"]').first()).toBeVisible()
  for (const cell of [ladder, changes]) await expect.poll(() => clippedCells(cell)).toEqual([])
  for (const cell of [ladder, changes]) {
    const restore = await narrowTile(cell, 210)
    await expect.poll(() => cell.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(210)
    await expect.poll(() => clippedCells(cell)).toEqual([])
    // 210px 的连板梯队：涨跌幅的小条在窄格里不画，列宽不给它留地方，状态列留得下（名字先省略，状态最后才收）。
    if (cell === ladder) await expect(ladder.locator('[data-row] [data-col="status"]').first()).toBeVisible()
    if (cell === changes) {
      // 信号聚合（#2689）默认按信号优先级排：名称跟信号是主列，210px 里涨跌幅收进「+N 列」；时间流里照旧涨红跌绿带正负号。
      await changes.getByRole('button', { name: '时间流', exact: true }).click()
      const value = (direction: string) =>
        changes.locator(`[data-slot="move-value"][data-direction="${direction}"]`).first()
      await expect(value('up')).toHaveText(/^\+\d/)
      await expect(value('down')).toHaveText(/^[−-]\d/)
      // 涨红跌绿（A 股）：两种颜色都在、不一样，也不是名字的白字。
      const colorOf = (node: Locator) => node.evaluate((el) => getComputedStyle(el).color)
      const name = await colorOf(changes.locator('.k-move-name').first())
      await expect
        .poll(
          async () =>
            new Set([
              await colorOf(value('up').locator('.k-move-main')),
              await colorOf(value('down').locator('.k-move-main')),
              name,
            ]).size,
        )
        .toBe(3)
      await expect.poll(() => clippedCells(cell)).toEqual([])
      await changes.getByRole('button', { name: '信号', exact: true }).click()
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

  // 点概念板块：梯队只能按行业筛，写原因，不写「这一天没有涨停」。
  await tile(page, '热门板块').getByRole('gridcell', { name: '模拟概念 A' }).click()
  await expect(ladder.getByText('这个板块筛不到涨停的票：梯队只能按行业筛，概念板块筛不了')).toBeVisible()
  await expect(ladder.getByText('这一天没有涨停')).toHaveCount(0)

  // 点板块：同组的涨停梯队筛到这个板块（行业）。梯队本来有创业板（半导体）与沪主板（机器人）。
  await tile(page, '热门板块').getByRole('combobox', { name: '板块类型' }).click()
  await page.getByRole('option', { name: '行业', exact: true }).click()
  await tile(page, '热门板块').getByRole('gridcell', { name: '机器人' }).click()
  await expect(ladder.getByText('模拟沪主板').first()).toBeVisible()
  await expect(ladder.getByText('模拟创业板')).toHaveCount(0)

  // 换到往日（2026-09-29，梯队还筛着机器人）：涨停梯队与题材热点都换成那天的数（最高板 3 板落到 2 板，沪主板晋级 1/3），不是空态、加载中或报错。
  await fillDateTime(page.locator('.kc-pane'), '交易日的日期', '2026-09-29')
  await expect(ladder.getByText('2 板', { exact: true })).toBeVisible()
  await expect(ladder.getByText('晋级 1/3')).toBeVisible()
  await expect(ladder.getByText('3 板', { exact: true })).toHaveCount(0)
  await expect(ladder.getByText('模拟沪主板').first()).toBeVisible()
  await expect(ladder.locator('.kc-board-idle, .kc-board-lack')).toHaveCount(0)
  await tile(page, '热门板块').getByRole('tab', { name: '题材热点' }).click()
  await expect(firstCard.locator('[data-slot="theme-board"]')).toHaveText('2板')
  await tile(page, '题材热点').getByRole('tab', { name: '热门板块' }).click()
  // 市场宽度也按选的那天取：那天没存过就写没有，不拿 9 月 30 日的数顶。
  await expect(tile(page, '市场宽度')).toContainText('2026-09-29 这一天没有存档')
  await expect(tile(page, '市场宽度')).not.toContainText('数据时间 2026-09-30')
  // 往日的页面不论哪个布局，每一格都过往日判断：热门板块、涨幅榜、成交额榜只有 9 月 30 日的，写这天没有，不拿 30 日的顶；
  // 涨跌分布下面的指数分时也是（它不带日期）。
  await expect(tile(page, '热门板块')).toContainText('这天没有')
  await expect(tile(page, '热门板块').getByText('模拟概念 A')).toHaveCount(0)
  await expect(tile(page, '涨幅榜')).toContainText('这天没有')
  await expect(tile(page, '涨幅榜').locator('[data-row]')).toHaveCount(0)
  await expect(tile(page, '成交额榜')).toContainText('这天没有')
  await expect(tile(page, '成交额榜').locator('[data-row]')).toHaveCount(0)
  // 看板头与格底都不写来源（#3124）：来源和长说明在格头的信息按钮里；模拟源的指数名、领涨股都是 A 股的中文名。
  await expect(board(page)).not.toContainText('来源 ·')
  await ladder.getByRole('button', { name: '「连板梯队」的说明' }).click()
  await expect(page.locator('.kc-board-info-pop')).toContainText(/模拟行情.*\d+ 秒刷新/)
  await page.keyboard.press('Escape')
  await expect(tile(page, '热门板块').getByText(/USDT/)).toHaveCount(0)

  // 取到过、重取失败（决策记录 0037，#2874）：市场状态里的数照旧是最后一次的，下面写停在什么时候、为什么，不装成现价。
  // 指数表 5 秒重取一次，打开故障后下一轮就停住；三只指数经 transform 按编号筛出来，说明要跟着带到读数上。
  await lanes.setDatasetFault(lane!, { code: 'timeout', text: '上游超时' })
  const strip = tile(page, '市场状态')
  const staleNote = strip.locator('.kc-stale-note').first()
  await expect(staleNote).toContainText(/停在 \d{2}:\d{2} · (A 股主要指数：)?上游超时/, { timeout: 20_000 })
  await expect(staleNote).toBeVisible()
  await expect(strip.locator('.kc-mh-value').first()).toHaveText(/\d,\d{3}\.\d{2}/)
  await lanes.setDatasetFault(lane!, null)

  // 断开数据源：每一格写原因，不留旧数、不放样本。
  await openConnectionWindow(page)
  const feeds = page.getByRole('region', { name: '行情数据', exact: true })
  const sim = feeds.getByRole('listitem', { name: /^(sim|模拟行情)/ })
  await sim.getByRole('button', { name: /的更多操作$/ }).click()
  await page.getByRole('menuitem', { name: '断开', exact: true }).click()
  await expect(sim).toContainText('已断开')
  await page.getByRole('button', { name: '关闭连接' }).click()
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

// 「题材涨停」首屏（#2194、#2739，复盘吧 Z90）：顶条是市场全景与预测成交，下面题材卡加涨停瀑布图（时间线与梯队在页签里）。
// 走用户的路：新建 › 从模板新建 › 题材涨停；看预测成交写了「估算」与口径、题材卡有家数与成员板数、瀑布图每只一根条；
// 搜一个题材后瀑布图只剩它的条；悬停一根条出封板时刻小卡；时间线与梯队还在页签里。
test('从模板新建「题材涨停」：预测成交带口径，题材卡与瀑布图有数，搜题材后瀑布只剩它的条，悬停出封板时刻', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '题材涨停')
  await expect(tile(page, '市场全景')).toBeVisible()
  await expect(tile(page, '预测成交')).toBeVisible()
  const desk = tile(page, '题材涨停')
  await expect(desk).toBeVisible()

  // 预测成交：收盘后是全天的预测（万亿 / 亿），旁边写「估算 · 按近 5 日分时节奏」；全景条里的「预测成交」不再是「—」。
  const forecast = tile(page, '预测成交').locator('[data-slot="turnover-forecast"]')
  await expect(forecast.locator('[data-slot="turnover-forecast-value"]')).toHaveText(/^[\d.]+[万亿]+$/, {
    timeout: 30_000,
  })
  await expect(forecast.locator('[data-slot="turnover-method"]')).toContainText('估算 · 按近 5 日分时节奏')
  const pulse = tile(page, '市场全景').locator('[data-slot="market-pulse"]')
  await expect(pulse.locator('[data-slot="pulse-count"]')).toHaveCount(5, { timeout: 30_000 })
  await expect(pulse.locator('[data-key="turnoverForecast"]')).not.toHaveAttribute('data-unavailable', 'true')

  // 题材卡：模拟的两只涨停都归「模拟题材 A」（原因第一段），卡头 2 家，成员右边写几板。
  const card = desk.locator('[data-slot="limit-theme-card"]').first()
  await expect(card).toContainText('模拟题材 A', { timeout: 30_000 })
  await expect(card).toContainText('2 家')
  await expect(card.locator('.kc-ld-boards')).toHaveCount(2)
  await expect(card.locator('[data-slot="limit-theme-catalyst"]')).toHaveAttribute('title', /模拟题材 A/)

  // 瀑布图：两只涨停加一只炸板，每只一行；封住的条有宽度（不是只有元素）。
  const rows = desk.locator('[data-slot="limit-fall-row"]')
  await expect(rows).toHaveCount(3)
  const sealedWidth = await rows
    .filter({ has: page.locator('.kc-ld-seg.is-sealed') })
    .first()
    .locator('.kc-ld-seg.is-sealed')
    .evaluate((el) => el.getBoundingClientRect().width)
  expect(sealedWidth).toBeGreaterThan(20)

  // 搜「模拟题材 B」：只有模拟沪主板的涨停原因里有它，瀑布只剩它一根条，计数写「筛出 1 / 3」。
  // 搜之前鼠标先停在第一行（另一只票）：那一行被筛掉、新行补到鼠标下面，鼠标没动，小卡也要换成新行的（#3667）。
  const hover = page.locator('.kc-an-hovercard')
  await expect(rows.first()).not.toHaveAttribute('data-code', '605990.XSHG')
  await rows.first().hover()
  await expect(hover).toContainText('首封')
  await desk.getByRole('searchbox', { name: '搜涨停' }).fill('模拟题材 B')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toHaveAttribute('data-code', '605990.XSHG')
  await expect(desk.locator('[data-slot="limit-desk-count"]')).toHaveText('筛出 1 / 3')

  // 悬停那根条：小卡写题材、首封与最后封板的钟点、封单额。
  await expect(hover).toContainText('605990.XSHG')
  await rows.first().hover()
  await expect(hover).toContainText('首封')
  await expect(hover).toContainText(/09:30:00/)
  await expect(hover).toContainText(/封单额\s*[\d.,]+[万亿]/)
  await page.mouse.move(0, 0)
  await expect(hover).toHaveCount(0)

  // 时间线与连板梯队退到同一格的页签里。
  await desk.getByRole('tab', { name: '涨停梯队' }).click()
  await expect(tile(page, '涨停梯队').locator('.kc-an-symbol-name', { hasText: '模拟沪主板' }).first()).toBeVisible()
  expect(errors).toEqual([])
})

// 「盘前盘中盘后」（#2194）：一张看板、三个页签，盘前、盘中、盘后；原来分开的几份模板合进来了。选的页刷新后还在（存在看板布局里）。
test('从模板新建「盘前盘中盘后」：盘前、盘中、盘后三个页签各一整屏，选的页刷新后保持', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '盘前盘中盘后')
  const pages = pagesOf(page)
  await expect(pages.getByRole('tab')).toHaveText(['盘前', '主线', '盘中', '盘后'])
  // 晚上八点打开，没手动换过页：落在盘后。
  await expect(pages.getByRole('tab', { name: '盘后' })).toHaveAttribute('aria-selected', 'true')
  await expect(tile(page, '收盘一览')).toContainText('昨涨停今天')
  await expect(board(page)).not.toContainText('未接入')
  await pages.getByRole('tab', { name: '盘前' }).click()
  await expect(tile(page, '今天看什么').locator('.kc-df-card').first()).toBeVisible({ timeout: 40_000 })
  await expect(board(page)).not.toContainText('未接入')
  await expect(tile(page, '昨天涨停的').locator('.kc-ps-tier').first()).toBeVisible()
  await expect(tile(page, '连板回放')).toHaveCount(0)

  await pages.getByRole('tab', { name: '盘中', exact: true }).click()
  await expect(pages.getByRole('tab', { name: '盘中', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(tile(page, '全景与情绪')).toContainText('情绪分')
  await expect(board(page)).not.toContainText('未接入')
  await expect(tile(page, '题材热点').locator('.k-theme-card').first()).toBeVisible({ timeout: 40_000 })
  await withTab(page, '题材龙头').getByRole('tab', { name: '题材龙头' }).click()
  await withTab(page, '打板盈亏').getByRole('tab', { name: '打板盈亏' }).click()
  await expect(tile(page, '题材龙头').getByTestId('theme-lanes')).toBeVisible({ timeout: 40_000 })
  await expect(tile(page, '打板盈亏').getByTestId('seal-outcome')).toBeVisible()
  // 时间拖回开盘：换成那一分钟的只数，写出全天几只（键盘走同一条路）。
  const lanes = tile(page, '题材龙头')
  const lanesSay = lanes.getByTestId('theme-lanes-say')
  await expect(lanesSay).not.toContainText('全天')
  await lanes.getByRole('slider').press('Home')
  await expect(lanesSay).toContainText(/09:30.*全天 \d+ 只/)
  // 框的左边那头往右拖：早盘封的出了框，昨天封的只数跟着变，写出框的是几点到几点。
  const outcome = tile(page, '打板盈亏')
  const outcomeSay = outcome.getByTestId('seal-outcome-say')
  await expect(outcomeSay).toContainText('昨天涨停')
  const track = (await outcome.getByTestId('seal-span').boundingBox())!
  await page.mouse.move(track.x + track.width * 0.05, track.y + track.height / 2)
  await page.mouse.down()
  await page.mouse.move(track.x + track.width * 0.9, track.y + track.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect(outcomeSay).toContainText(/昨天 \d\d:\d\d–\d\d:\d\d 涨停/)
  await expect(outcomeSay).toContainText('今天同时段0 只')
  await expect(outcomeSay.getByText('仍封住')).toBeVisible()
  const replaySay = tile(page, '连板回放').getByTestId('ladder-say')
  await tile(page, '连板回放').getByRole('slider').first().press('Home')
  await expect(replaySay.getByText('封住', { exact: false }).first()).toBeVisible()
  await tile(page, '连板回放').getByRole('tab', { name: '连板梯队' }).click()
  await expect(tile(page, '连板梯队')).toContainText('1 进 2 晋级率')
  await expect(tile(page, '隔夜外盘')).toHaveCount(0)

  await pages.getByRole('tab', { name: '盘后' }).click()
  await expect(tile(page, '龙虎榜')).toBeVisible()
  await withTab(page, '今昨对比').getByRole('tab', { name: '今昨对比' }).click()
  await expect(tile(page, '今昨对比')).toBeVisible()
  await withTab(page, '复盘总结').getByRole('tab', { name: '复盘总结' }).click()
  await expect(tile(page, '复盘总结')).toBeVisible()
  // 刷新后还在盘后这一页，那一格停在切过去的「复盘总结」。
  await page.reload()
  await expect(pagesOf(page).getByRole('tab', { name: '盘后' })).toHaveAttribute('aria-selected', 'true', {
    timeout: 40_000,
  })
  await expect(tile(page, '复盘总结')).toBeVisible()
  await expect(tile(page, '龙虎榜')).toBeVisible()
  expect(errors).toEqual([])
})

// 看板开着就留在自己的标签里：切走再切回来，手动换过的页留着。入口是「+」› 从模板（顶栏「看盘」按钮已拿掉）。
test('「盘前盘中盘后」切走再切回同一张，手动换过的页不跳', async ({ page }) => {
  test.setTimeout(120_000)
  const tabs = page.getByRole('navigation', { name: '工作区' }).getByRole('tab')
  await openBoard(page, '盘前盘中盘后')
  const opened = await tabs.count()
  await expect(pagesOf(page).getByRole('tab', { name: '盘后' })).toHaveAttribute('aria-selected', 'true')
  await pagesOf(page).getByRole('tab', { name: '盘中' }).click()

  await tabs.first().click()
  await expect(board(page)).toHaveCount(0)
  await tabs.last().click()
  await expect(tabs).toHaveCount(opened)
  await expect(pagesOf(page).getByRole('tab', { name: '盘中' })).toHaveAttribute('aria-selected', 'true')
  await page.reload()
  await expect(pagesOf(page).getByRole('tab', { name: '盘中' })).toHaveAttribute('aria-selected', 'true', {
    timeout: 40_000,
  })

  // 点完页签马上切走：换页晚两帧才写进设置，这中间面板卸载了也不能丢。
  const pre = await pagesOf(page).getByRole('tab', { name: '盘前' }).elementHandle()
  await tabs.first().evaluate((away, tab) => {
    ;(tab as HTMLElement).click()
    ;(away as HTMLElement).click()
  }, pre)
  await expect(board(page)).toHaveCount(0)
  await tabs.last().click()
  await expect(pagesOf(page).getByRole('tab', { name: '盘前' })).toHaveAttribute('aria-selected', 'true')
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

  // 涨停池叠在「打板盈亏」后面（预选跌停池），跟「回封」同一格：先切过去。
  const pool = board(page).locator('.kc-board-tile', { has: page.getByRole('tab', { name: '回封' }) })
  await pool.getByRole('tab', { name: '涨停池' }).click()
  await expect(pool.locator('[data-row]').first()).toBeVisible({ timeout: 40_000 })
  await expect(pool.locator('[role="columnheader"]').first()).toBeVisible()
  await expect(pool.locator('.kc-an-barlist')).toHaveCount(0)

  // 画法按钮平时不占格头，指到这一格才出（#3124）。
  const choose = async (tileLocator: Locator, tool: string, view: string | RegExp) => {
    await tileLocator.locator('.kc-board-tile-head').hover()
    await tileLocator.getByRole('button', { name: `「${tool}」的画法` }).click()
    await page.getByRole('menuitemradio', { name: view }).click()
  }
  // 候选：原来的表格标「默认」排第一，后面按目录顺序。
  await pool.locator('.kc-board-tile-head').hover()
  await pool.getByRole('button', { name: '「涨停池」的画法' }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText([/表格（默认）/, '分组列表', '条形榜', '矩形树'])
  await expect(page.getByRole('menuitemradio', { name: '表格（默认）' })).toBeChecked()
  await page.getByRole('menuitemradio', { name: '条形榜' }).click()

  // 换成条形榜：名称 + 涨跌幅的正负条，表头没了；联动字段带过来，点一行还是换同组的品种。
  await expect(pool.locator('.kc-an-barlist li').first()).toBeVisible()
  await expect(pool.locator('[role="columnheader"]')).toHaveCount(0)
  await expect(pool.locator('.kc-an-barlist-name').first()).toContainText('模拟')
  await expect(pool.locator('.kc-an-barlist-value').first()).toHaveText(/%$/)
  // 别的格不受影响：涨停明细那一格还是表格。
  await withTab(page, '涨停明细').getByRole('tab', { name: '涨停明细' }).click()
  await expect(tile(page, '涨停明细').locator('[role="columnheader"]').first()).toBeVisible()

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
  await pool.locator('.kc-board-tile-head').hover()
  await pool.getByRole('button', { name: '「涨停池」的画法' }).click()
  await expect(page.getByRole('menuitemradio', { name: '贡献条' })).toHaveCount(0)
  await page.getByRole('menuitemradio', { name: '矩形树' }).click()
  await expect(pool.locator('[role="columnheader"]')).toHaveCount(0)
  // 停得住：矩形树按自己的高定画不画控件，高要是由内容撑的，每帧都在拆了重画。
  await expect(pool.locator('.k-mheat-cell').first()).toBeVisible()
  const churn = await pool.evaluate(async (tile) => {
    let changes = 0
    const watch = new MutationObserver((records) => (changes += records.length))
    watch.observe(tile, { childList: true, subtree: true })
    for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame)
    watch.disconnect()
    return changes
  })
  expect(churn).toBeLessThan(30)
  // 格头的钮指到格头才出；双击格头空白处放大，再双击还原。
  const head = pool.locator('.kc-board-tile-head')
  const max = pool.getByRole('button', { name: '放大「涨停池」' })
  // 刚从画法菜单回来，焦点还停在钮上。
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.mouse.move(0, 0)
  await expect(max).toHaveCSS('opacity', '0')
  await head.hover()
  await expect(max).toHaveCSS('opacity', '1')
  const blank = await head.evaluate((el) => {
    const box = el.getBoundingClientRect()
    for (let x = box.left + 2; x < box.right; x += 3)
      if (document.elementFromPoint(x, box.top + box.height / 2) === el) return x - box.left
    return null
  })
  const spot = { position: { x: blank!, y: 10 } }
  await head.dblclick(spot)
  await expect(pool).toHaveClass(/is-max/)
  await head.dblclick(spot)
  await expect(pool).not.toHaveClass(/is-max/)
  // 矮格子只画图，控件放大了才有。
  await pool.locator('.kc-board-tile-head').hover()
  await pool.getByRole('button', { name: '放大「涨停池」' }).click()
  const sizes = pool.getByRole('combobox', { name: '大小来自' })
  await expect(sizes).toBeVisible()
  await expect(sizes).toHaveText(/成交额/)
  await sizes.click()
  const sizeOptions = page.getByRole('option')
  await expect(sizeOptions.filter({ hasText: '成交额' })).toHaveCount(1)
  await expect(sizeOptions.filter({ hasText: /现价|价格/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await pool.getByRole('button', { name: '还原「涨停池」' }).click()
  await choose(pool, '涨停池', '表格（默认）')
  await expect(pool.locator('[role="columnheader"]').first()).toBeVisible()

  // 快讯：跟盘中异动叠在一格的「大盘直播」，消息流换成时间线；换的是这一个页签，别的页签不动。
  const rail = board(page).locator('.kc-board-tile', { has: page.getByRole('tab', { name: '大盘直播' }) })
  await rail.getByRole('tab', { name: '大盘直播' }).click()
  await expect(rail.locator('.kc-an-feed li').first()).toBeVisible({ timeout: 30_000 })
  await rail.locator('.kc-board-tile-head').hover()
  await rail.getByRole('button', { name: '「大盘直播」的画法' }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText([/消息流（默认）/, '表格', '时间线'])
  await page.getByRole('menuitemradio', { name: '时间线' }).click()
  await expect(rail.locator('.kc-an-feed li')).toHaveCount(0)
  await expect(rail.getByRole('region', { name: '大盘直播' })).toBeVisible()
  await expect(rail.locator('.k-tl-marker').first()).toHaveAccessibleName(/模拟快讯/)
  // 只换了这一个页签：切到别的页签，它自己的画法不受影响；回到大盘直播还是时间线。
  await rail.getByRole('tab', { name: '涨速', exact: true }).click()
  await expect(rail.getByRole('region', { name: '大盘直播' })).toHaveCount(0)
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

// 整份都没接上的「基金与 ETF」不在「从模板新建」里。
test('从模板新建「选股分析」：三格都接上，历史牛股跟百日新高同格做成页签；「基金与 ETF」不在模板里', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '选股分析')

  await expect(tile(page, 'RPS 强度')).toBeVisible()
  await expect(tile(page, '历史牛股')).toBeVisible()
  await expect(board(page).locator('.kc-board-tile')).toHaveCount(3)
  await expect(board(page).locator('.kc-board-tile.is-pending')).toHaveCount(0)
  await expect(board(page).getByText('未接数据源')).toHaveCount(0)
  await board(page).getByRole('tab', { name: '百日新高' }).click()
  await expect(tile(page, '百日新高')).toBeVisible()

  // 「情绪恐贪」里的恐贪指数接上了（#2483，#2679 改成按历史校准）：三格都在主位，读数是 0 到 100 的数。
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '从模板新建…' }).click()
  const library = page.getByRole('dialog', { name: '模板库' })
  const cards = library.getByRole('list', { name: '模板' })
  await expect(cards.getByRole('button', { name: '基金与 ETF', exact: true })).toHaveCount(0)
  await expect(library.getByText('A 股 · 实用工具')).toHaveCount(0)
  await cards.getByRole('button', { name: '情绪恐贪', exact: true }).click()
  await expect(tile(page, '市场宽度')).toBeVisible()
  await expect(board(page).locator('.kc-board-tile')).toHaveCount(3)
  await expect(tile(page, '恐贪指数')).toContainText(/分位等权合成/)
  await expect(tile(page, '恐贪指数').locator('.kc-an-fg-score')).toHaveText(/^\d{1,3}$/)
  expect(errors).toEqual([])
})

// 复盘总结的四段条（#2977，复盘吧 Z40）：盘后页「复盘总结」格顶上，没连 Agent 也在。上证分时切成开盘 / 上午 / 下午 / 尾盘四格，
// 每格有段涨跌、形态词、成交占比；点「上午」展开这一段的分钟明细；切到「并排」三个指数各一行。
test('刚点完换页就点格子的页签：页签不会被换页盖回去', async ({ page }) => {
  test.setTimeout(120_000)
  await openBoard(page, '盘前盘中盘后')
  const after = pagesOf(page).getByRole('tab', { name: '盘后' })
  await after.click()
  const tab = withTab(page, '复盘总结').getByRole('tab', { name: '复盘总结' })
  await expect(tab).toBeVisible({ timeout: 40_000 })
  await expect(after).toHaveAttribute('aria-selected', 'true')
  // 换页隔两帧才落下去：同一刻点两下，第二下就落在这两帧里。
  await tab.evaluate((el) => {
    const pages = [...document.querySelectorAll<HTMLElement>('.kc-board-pages [role="tab"]')]
    pages.find((item) => item.getAttribute('aria-selected') === 'true')!.click()
    ;(el as HTMLElement).click()
  })
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 200)))),
  )
  await expect(tile(page, '复盘总结')).toBeVisible()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
})

test('「盘前盘中盘后」切回看过的页是原来那一份，马上有内容；换了日期，藏着的页丢掉，不摆旧日期的数', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openBoard(page, '盘前盘中盘后')
  const go = (name: string) => pagesOf(page).getByRole('tab', { name }).click()
  const pages = board(page).locator('.kc-board-page')
  const ladder = shownPage(page).locator('[data-testid="ladder-replay"] [data-slot="ladder-row"]')
  await go('盘中')
  // 盘后也有连板回放：先等盘中真亮出来，记号才不会打在盘后上。
  await expect(withTab(page, '封板盘口')).toBeVisible({ timeout: 40_000 })
  await expect(ladder.first()).toBeVisible({ timeout: 40_000 })
  await shownPage(page).evaluate((el) => el.setAttribute('data-mark', '旧'))
  await go('盘后')
  await expect(withTab(page, '复盘总结')).toBeVisible({ timeout: 40_000 })
  // 藏着的那页点不到、读屏也念不到。
  await expect(board(page).locator('.kc-board-page[data-mark="旧"]')).toHaveAttribute('aria-hidden', 'true')
  await go('盘中')
  await expect(shownPage(page)).toHaveAttribute('data-mark', '旧')
  await expect(ladder).not.toHaveCount(0)

  await go('盘后')
  await expect(withTab(page, '复盘总结')).toBeVisible()
  await fillDateTime(page.locator('.kc-pane'), '交易日的日期', '2026-09-29')
  await expect(pages).toHaveCount(1)
  await go('盘中')
  await expect(shownPage(page)).not.toHaveAttribute('data-mark', '旧')
})

test('「盘前盘中盘后」整页只有一只当前选中：在涨停池点一只，人气榜跟着亮；再到人气榜点另一只，涨停池那行不再亮', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘中' }).click()
  const rail = page.locator('.kc-stock-rail')
  const rowOf = (name: string, symbol: string) => tile(page, name).locator(`.k-grid-row[data-symbol="${symbol}"]`)
  for (const name of ['人气榜', '涨停池']) await withTab(page, name).getByRole('tab', { name, exact: true }).click()
  // 一张表里像「当前」的行：有强调线，或点过还留着底色。
  const lit = async (name: string) =>
    tile(page, name)
      .locator('.k-grid-row[data-symbol]:is(.is-opened, .is-selected)')
      .evaluateAll((rows) =>
        rows
          .filter((row) => row.matches('.is-opened') || getComputedStyle(row).backgroundColor !== 'rgba(0, 0, 0, 0)')
          .map((row) => (row as HTMLElement).dataset.symbol),
      )
  // 模拟数据里创业板那只的代码不是真号段，右栏不认，挑沪主板和科创板的点。
  const first = '605990.XSHG'
  const second = '689990.XSHG'
  await expect(rowOf('人气榜', second)).toBeVisible({ timeout: 40_000 })
  // 盘中这一格默认看跌停池。
  await tile(page, '涨停池').getByRole('combobox', { name: '池子' }).click()
  await page.getByRole('option', { name: '涨停', exact: true }).click()
  await rowOf('涨停池', first).click({ timeout: 40_000 })
  await expect(rail).toContainText('605990')
  await page.mouse.move(0, 0)
  await expect.poll(() => lit('涨停池')).toEqual([first])
  await expect.poll(() => lit('人气榜')).toEqual([first])

  await rowOf('人气榜', second).click()
  await expect(rail).toContainText('689990')
  await page.mouse.move(0, 0)
  await expect.poll(() => lit('人气榜')).toEqual([second])
  // 涨停池里没有这只：一行都不亮，刚才点过的那行也不亮。
  await expect.poll(() => lit('涨停池')).toEqual([])
})

test('复盘总结的四段条：四格各有涨跌、形态与成交占比，点一段看分钟明细，三个指数能并排', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘后' }).click()
  await withTab(page, '复盘总结').getByRole('tab', { name: '复盘总结' }).click()
  const strip = tile(page, '复盘总结').getByRole('group', { name: '上证指数 四个时段' })
  await expect(strip).toBeVisible({ timeout: 40_000 })
  const cells = strip.getByRole('button')
  await expect(cells).toHaveCount(4)
  // 每格的读屏名是整句：段名、时段、段涨跌、形态、成交占比（2026-09-30 收盘后，四段都齐）。
  const shape = '(单边上行|单边下行|冲高回落|探底回升|窄幅震荡)'
  for (const [i, name] of [
    [0, '开盘 09:30 到 10:00'],
    [1, '上午 10:00 到 11:30'],
    [2, '下午 13:00 到 14:30'],
    [3, '尾盘 14:30 到 15:00'],
  ] as const)
    await expect(cells.nth(i)).toHaveAccessibleName(
      new RegExp(`^上证指数 ${name}：([+−]\\d+\\.\\d{2}%|0\\.00%)，${shape}，成交占 (\\d+%|<1%)$`),
    )
  // 迷你走势画出来了：每格一条有长度的线。
  await expect
    .poll(async () =>
      Math.min(
        ...(await cells.evaluateAll((els) =>
          els.map((el) => (el.querySelector('svg path') as SVGPathElement | null)?.getTotalLength() ?? 0),
        )),
      ),
    )
    .toBeGreaterThan(10)
  // 四段成交占比加起来约是 100%（各自取整，差几个点以内）。
  await expect
    .poll(async () => {
      const shares = await cells.evaluateAll((els) =>
        els.map((el) => Number(/成交占 (\d+)%/.exec(el.getAttribute('aria-label') ?? '')?.[1] ?? 'NaN')),
      )
      return Math.abs(shares.reduce((a, b) => a + b, 0) - 100)
    })
    .toBeLessThanOrEqual(3)

  await cells.nth(1).click()
  await expect(cells.nth(1)).toHaveAttribute('aria-expanded', 'true')
  const detail = tile(page, '复盘总结').getByRole('region', { name: /上证指数 · 上午 10:00–11:30 的分钟明细/ })
  await expect(detail).toBeVisible()
  await expect(detail.getByText('段首', { exact: true })).toBeVisible()
  await expect(detail).toContainText('10:00')
  await expect(detail).toContainText('90/90')
  await detail.getByRole('button', { name: '收起' }).click()
  await expect(detail).toHaveCount(0)

  await tile(page, '复盘总结').getByRole('button', { name: '并排', exact: true }).click()
  for (const name of ['上证指数', '深证成指', '创业板指'])
    await expect(tile(page, '复盘总结').getByRole('group', { name: `${name} 四个时段` })).toBeVisible()
  expect(errors).toEqual([])
})

// 小窗口（#3124）：1257×896 下一格只有 314×341，图和名单都得留得下，不许被说明文字压没。
test('「盘前盘中盘后」在 1257×896 的窗口里，涨停留存、板块强弱图、连板回放、明日连板概率都看得见图和名单', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1257, height: 896 })
  await openBoard(page, '盘前盘中盘后')
  const tall = async (selector: string, least: number) => {
    const part = board(page).locator(selector)
    await expect(part).toBeVisible({ timeout: 40_000 })
    await expect.poll(async () => (await part.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(least)
  }
  await pagesOf(page).getByRole('tab', { name: '盘前' }).click()
  await board(page).getByRole('tab', { name: '涨停留存', exact: true }).click()
  await tall('.kc-ah-groups', 88)
  await expect(board(page).locator('.kc-ah-cell').first()).toBeInViewport()
  await pagesOf(page).getByRole('tab', { name: '盘后' }).click()
  await board(page).getByRole('tab', { name: '板块强弱图', exact: true }).click()
  await tall('.kc-bq-chart', 150)
  await expect(board(page).locator('.kc-bq-chart')).toBeInViewport({ ratio: 0.9 })
  await board(page).getByRole('tab', { name: '连板回放', exact: true }).click()
  await tall('[data-testid="ladder-replay"] [data-slot="limit-ladder"]', 110)
  await expect(board(page).locator('[data-slot="ladder-row"]').first()).toBeInViewport()
  await board(page).getByRole('tab', { name: '明日连板概率', exact: true }).click()
  await tall('.kc-ns-chart', 140)
  await expect(board(page).locator('.kc-ns-chart')).toBeInViewport({ ratio: 0.3 })
  // 看板里口径说明收在格头的 ⓘ 里。
  await board(page).getByRole('button', { name: '「明日连板概率」的说明' }).click()
  await expect(page.locator('.kc-board-info-pop')).toContainText('实际打板多半比这差')
})

// 小窗口（#2453）：格子最小 273×275，时间条、重放和两个开关都要整个留在格子里。
test('「盘前盘中盘后」在小窗口里，临近涨停能看见名单、时间条和全部按钮', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1366, height: 768 })
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘中' }).click()
  await board(page).getByRole('tab', { name: '临近涨停', exact: true }).click()
  const near = board(page).getByTestId('near-limit')
  for (const [width, height] of [
    [1366, 768],
    [1280, 800],
    [1257, 896],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(near.locator('.kc-nl-time')).toBeInViewport({ ratio: 1, timeout: 40_000 })
    await expect(near.locator('.kc-nl-row').nth(1)).toBeInViewport({ ratio: 0.9 })
    for (const name of [/重放/, '20%', 'ST'])
      await expect(near.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
  }
})

// 1179×932：盘后报头每个数写全，跌停只数跟盘中同一个；盘中的涨停、跌停大数跟分布柱两头也是同一个。
test('「盘前盘中盘后」在 1179×932 的窗口里，盘后报头不切字，跌停只数跟盘中一样', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1179, height: 932 })
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘后' }).click()
  const cards = board(page).locator('.kc-rh-card')
  const down = cards.filter({ hasText: '跌停' }).locator('b')
  await expect(down).toHaveText(/^\d+$/, { timeout: 40_000 })
  await expect(cards.filter({ hasText: '上涨占比' })).toContainText(/\d+ 涨 \d+ 跌/, { timeout: 40_000 })
  const cut = () =>
    cards.evaluateAll((all) =>
      all.filter((el) => el.scrollWidth > el.clientWidth).map((el) => (el as HTMLElement).innerText),
    )
  await expect.poll(cut).toEqual([])
  const count = await down.innerText()
  await pagesOf(page).getByRole('tab', { name: '盘中' }).click()
  await expect(board(page).locator('.k-pulse-count', { hasText: '跌停' }).locator('dd')).toContainText(count, {
    timeout: 40_000,
  })
})

// 整屏联动（#3124）：点题材条，它的票亮着排前面、其余变暗，一只都不去掉；点股票就近打开详情，Esc 先收栏、再取消题材。
// 车道的模拟涨停原因：「模拟沪主板」带题材 A 与 B，「模拟创业板」只带 A。选 B 亮一只。
test('「盘前盘中盘后」点题材整屏亮出它的票，点股票就近打开详情，Esc 先收栏再取消', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1366, height: 768 })
  await openBoard(page, '盘前盘中盘后')
  const pages = pagesOf(page)
  await pages.getByRole('tab', { name: '盘中' }).click()

  const strip = board(page).getByRole('group', { name: '题材' })
  const chips = strip.locator('.kc-theme-strip-list > button')
  await expect(chips).toHaveCount(2, { timeout: 40_000 })
  // 按涨停只数排：A 两只在前，B 一只在后。
  await expect(chips.nth(0)).toContainText(/模拟题材 A.*2/)
  await expect(chips.nth(1)).toContainText(/模拟题材 B.*1/)
  // 模拟的板块里没有这两个名字：悬停写明是几只涨停票的平均。
  await expect(chips.nth(0)).toHaveAttribute('title', /\d 只涨停票的平均/)

  await withTab(page, '涨停明细').getByRole('tab', { name: '涨停明细' }).click()
  const replay = tile(page, '连板回放')
  const latest = tile(page, '涨停明细')
  const themed = shownPage(page)
    .locator('.kc-board-answer')
    .filter({ hasText: /不分题材|变暗|亮着|只里.*只|条里.*条/ })
  const bodyTops = () =>
    shownPage(page)
      .locator('.kc-board-tile-body')
      .evaluateAll((bodies) => bodies.map((body) => body.getBoundingClientRect().top))
  const names = latest.locator('[data-row]')
  await expect(names).toHaveCount(3, { timeout: 40_000 })
  await expect(replay.getByRole('option').first()).toBeVisible()
  const cells = await replay.getByRole('option').count()
  await expect(themed).toHaveCount(0)
  await expect(shownPage(page).locator('[data-dim]')).toHaveCount(0)

  const tops0 = await bodyTops()
  await chips.nth(1).click()
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(strip.getByRole('button', { name: '取消选中「模拟题材 B」' })).toBeVisible()
  expect(await bodyTops()).toEqual(tops0)
  // 别的两只还在，变暗、排到后面；带 B 的排第一、没变暗。
  await expect(names).toHaveCount(3)
  await expect(names.nth(0)).toContainText('模拟沪主板')
  await expect(names.nth(0)).toHaveAttribute('data-related')
  for (const rest of [1, 2]) await expect(names.nth(rest)).toHaveAttribute('data-dim')
  await expect(replay.getByRole('option')).toHaveCount(cells)
  await expect(replay.locator('[role="option"][data-related]').first()).toContainText('模拟沪主板')
  await expect(strip).not.toContainText('认出 1 只')
  // 盘中异动的时间流也跟题材（#2689）：无关的变暗，有关的排到前面。
  await withTab(page, '盘中异动').getByRole('tab', { name: '盘中异动' }).click()
  const moves = tile(page, '盘中异动')
  // 没有筛选芯片：点行里的信号标签只看这一类，点那句话回到全部。
  const tag = moves.getByRole('gridcell').getByRole('button').first()
  const count = moves.locator('.kc-im-count')
  const all = (await count.textContent())!
  await tag.click()
  await expect(count).toContainText('只看')
  await expect(tag).toHaveAttribute('aria-pressed', 'true')
  await count.getByRole('button').click()
  await expect(count).toHaveText(all)
  await moves.getByRole('button', { name: '时间流', exact: true }).click()
  const moveRows = moves.locator('[data-slot="move-row"]')
  await expect(moveRows.and(moves.locator('[data-dim]')).first()).toBeVisible()
  await expect(moveRows.and(moves.locator('[data-related]')).first()).toBeVisible()
  const tops = async (mark: string) =>
    moves
      .locator(`[data-slot="move-row"][${mark}]`)
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().top))
  expect(Math.max(...(await tops('data-related')))).toBeLessThan(Math.min(...(await tops('data-dim'))))
  await withTab(page, '涨停明细').getByRole('tab', { name: '涨停明细' }).click()
  await expect(themed).toHaveCount(0)
  // 换页仍保留选中状态。
  await pages.getByRole('tab', { name: '盘后' }).click()
  await expect(themed).toHaveCount(0)
  await expect(tile(page, '龙虎榜').locator('[data-row]').first()).toBeVisible()
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await pages.getByRole('tab', { name: '盘中' }).click()

  // 点股票就近打开详情，格子的宽不变。
  // 换回这页时涨停、炸板两张表先后到：等两张都到齐，不然第一行是炸板的票。
  await expect(names).toHaveCount(3, { timeout: 40_000 })
  await expect(names.nth(0)).toContainText('模拟沪主板', { timeout: 40_000 })
  await expect(names.nth(0)).toHaveAttribute('data-related')
  const before = (await latest.boundingBox())!.width
  await names.first().click()
  const rail = page.getByRole('complementary', { name: /^股票栏/ })
  await expect(rail).toBeVisible()
  await expect(rail).toContainText('模拟沪主板')
  await expect(rail.getByRole('heading', { name: '封板' })).toBeVisible()
  await expect(rail.getByRole('button', { name: '模拟题材 B' })).toHaveAttribute('aria-pressed', 'true')
  expect((await latest.boundingBox())!.width).toBeCloseTo(before, 2)
  await rail.getByRole('button', { name: '关闭股票栏' }).click()
  await expect(rail).toHaveCount(0)
  // 关掉以后焦点还给原来那一行（表自己拿着焦点，用 aria-activedescendant 指着行），键盘接着往下走。
  const back = async (row: number) => {
    const id = (await names.nth(row).getAttribute('id'))!
    await expect(latest.locator('[role="grid"]:focus')).toHaveAttribute('aria-activedescendant', id)
  }
  await back(0)
  await names.nth(2).click()
  await expect(rail).toBeVisible()
  await rail.getByRole('button', { name: '关闭股票栏' }).click()
  await expect(rail).toHaveCount(0)
  await back(2)
  await names.first().click()
  await expect(rail).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(rail).toHaveCount(0)
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(themed).toHaveCount(0)
  await expect(shownPage(page).locator('[data-dim]')).toHaveCount(0)

  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect(rail).toHaveCount(0)
  expect(errors).toEqual([])
})

/** 工作区里存着的这张看板（JSON），和改它再刷新：照「以前建的、自己动过布局」的旧看板造一张。 */
const WORKSPACE = 'katana.console.workspace.v1'
const storedBoard = (page: Page) =>
  page.evaluate((key) => {
    const boards: string[] = []
    JSON.parse(localStorage.getItem(key) ?? 'null', (name, value) => {
      if (name === 'board' && typeof value === 'string' && value.includes('cn-review')) boards.push(value)
      return value
    })
    const board = JSON.parse(boards[0]) as { base?: string; pages: { id: string; tiles: { id: string }[] }[] }
    return { base: board.base, tiles: board.pages.flatMap((item) => item.tiles.map((tile) => tile.id)) }
  }, WORKSPACE)

test('盘前点板块里的个股同步切换题材和个股高亮', async ({ page }) => {
  await page.setViewportSize({ width: 1746, height: 866 })
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘前' }).click()
  const cards = tile(page, '今天看什么').locator('.kc-df-card')
  const a = cards.filter({ has: page.getByRole('button', { name: /^模拟题材 A/ }) })
  const b = cards.filter({ has: page.getByRole('button', { name: /^模拟题材 B/ }) })
  await expect(b).toBeVisible()
  await expect(page.locator('.kc-stock-rail')).toHaveCount(0)
  const initial = await a.boundingBox()
  await b.click({ position: { x: 5, y: 30 } })
  await expect(b.locator('.kc-df-pick')).toHaveAttribute('aria-pressed', 'true', { timeout: 4000 })
  const first = a.getByRole('button', { name: /模拟创业板/ })
  const second = a.getByRole('button', { name: /模拟沪主板/ })
  await first.click()
  await expect(a.locator('.kc-df-pick')).toHaveAttribute('aria-pressed', 'true')
  await expect(b.locator('.kc-df-pick')).toHaveAttribute('aria-pressed', 'false')
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await expect(a).toHaveCSS('box-shadow', 'none')
  await expect(first).toHaveCSS('outline-style', 'none')
  await expect(first).toHaveCSS('opacity', '1')
  await expect.poll(() => second.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(1)
  await expect(page.locator('.kc-stock-rail')).toContainText('模拟创业板')
  await expect.poll(() => a.boundingBox()).toEqual(initial)
  const popup = page.locator('.kc-stock-popover')
  await expect(popup).toHaveAttribute('data-material', 'window')
  await expect(popup).toHaveCSS('background-color', /(?:, | \/ )0\.7\)$/)
  await expect(popup).toHaveCSS('opacity', '1')
  await expect(popup).toHaveCSS('backdrop-filter', /blur\(/)
  const checkExit = async (dismiss: () => Promise<unknown>) => {
    await expect(popup).toBeVisible()
    const trace = await popup.evaluateHandle((el) => {
      const left = el.getBoundingClientRect().left
      const result = { left, min: left }
      const frame = () => {
        if (!el.isConnected) return
        const r = el.getBoundingClientRect()
        if (r.width && getComputedStyle(el).visibility !== 'hidden') result.min = Math.min(result.min, r.left)
        requestAnimationFrame(frame)
      }
      frame()
      return result
    })
    await dismiss()
    await expect(popup).toHaveCount(0)
    const { left, min } = await trace.jsonValue()
    await trace.dispose()
    // 允许原地缩放，不能跳到点击位置与窗口左边界之间的前半段。
    expect(min).toBeGreaterThan(left / 2)
  }
  await checkExit(() => page.keyboard.press('Escape'))
  await second.click()
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  await expect(second).toHaveCSS('opacity', '1')
  await expect.poll(() => first.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(1)
  await expect(a.locator('.kc-df-pick')).toHaveAttribute('aria-pressed', 'true')
  await checkExit(() => popup.getByRole('button', { name: '关闭股票栏' }).click())
  await first.click()
  await checkExit(() => page.locator('.kc-theme-strip').click())
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  const title = a.locator('.kc-df-pick')
  await title.click({ position: { x: 10, y: 8 } })
  await expect(title).toHaveAttribute('aria-pressed', 'true')
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await expect(first).toHaveCSS('opacity', '1')
  await expect(second).toHaveCSS('opacity', '1')
  await expect(popup).toContainText('模拟题材 A')
  await expect(popup).toContainText('涨停股等权拟合 · 2 只')
  await expect(popup.locator('.kc-stock-rail-k svg')).toBeVisible()
  await expect(popup).toContainText('模拟题材 A拟合指数')
  const line = popup.locator('[data-slot="intraday-line"]')
  await expect(line).toBeVisible()
  await expect(line).toHaveAttribute('d', /L/)
  await checkExit(() => page.keyboard.press('Escape'))
  await expect(title).toHaveAttribute('aria-pressed', 'true')
  await second.click()
  await expect(popup).toContainText('模拟沪主板')
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  await title.click({ position: { x: 10, y: 8 } })
  await expect(popup).toContainText('模拟题材 A')
  await expect(second).toHaveAttribute('aria-pressed', 'false')
  await expect(first).toHaveCSS('opacity', '1')
  await expect(line).toBeVisible()
  await checkExit(() => popup.getByRole('button', { name: '关闭题材走势' }).click())
})

test('看板布局选择器只排当前页，编辑格子单独开关', async ({ page }) => {
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘前' }).click()
  const layout = page.getByRole('button', { name: '看板布局', exact: true })
  const first = withTab(page, '今天看什么')
  const second = withTab(page, '竞价')
  await expect(first).toBeVisible()
  const width = async () => (await first.boundingBox())!.width
  const saved = await storedBoard(page)
  await layout.click({ timeout: 6000 })
  const menu = page.getByRole('menu', { name: '看板布局' })
  await expect(menu).toBeVisible()
  await expect(board(page)).not.toHaveClass(/is-edit/)
  await page.keyboard.press('Escape')
  await expect(layout).toBeFocused()
  await expect.poll(() => storedBoard(page)).toEqual(saved)
  await expect(first.locator('.kc-df-card').first()).toBeVisible()
  const original = await width()
  await layout.click()
  await menu.getByText('两列', { exact: true }).click()
  await expect.poll(async () => Math.abs((await width()) - (await second.boundingBox())!.width)).toBeLessThanOrEqual(1)
  await expect(board(page)).not.toHaveClass(/is-edit/)
  await expect.poll(() => storedBoard(page)).toEqual(saved)
  await layout.click()
  await menu.getByText('恢复模板布局').click()
  await expect.poll(width).toEqual(original)
  await layout.click()
  await menu.getByText('编辑格子').click()
  await expect(board(page)).toHaveClass(/is-edit/)
  await layout.click()
  await menu.getByText('完成编辑').click()
  await expect(board(page)).not.toHaveClass(/is-edit/)
})

// 换成新版面（#3124）：改过布局的旧看板点了才换，换完能撤销，刷新后也能；撤销放回的是原来的布局；换完又改过布局就不再给撤销。
test('「盘前盘中盘后」改过的旧布局：键盘换成新版面，刷新后还能撤销回原来的，再改过就收起撤销', async ({ page }) => {
  test.setTimeout(180_000)
  await openBoard(page, '盘前盘中盘后')
  await expect(tile(page, '收盘一览')).toBeVisible()
  const latest = await storedBoard(page)
  // 少了盘后第二格、来自更早一版的看板；只改一次，之后的刷新照存着的来。
  await page.addInitScript((key) => {
    if (sessionStorage.getItem('aged')) return
    sessionStorage.setItem('aged', '1')
    const raw = localStorage.getItem(key)
    if (raw === null) return
    const aged = JSON.parse(raw, (name, value) => {
      if (name !== 'board' || typeof value !== 'string' || !value.includes('cn-review')) return value
      const board = JSON.parse(value)
      board.pages[2].tiles.splice(1, 1)
      return JSON.stringify({ ...board, base: 'older' })
    })
    localStorage.setItem(key, JSON.stringify(aged))
  }, WORKSPACE)
  await page.reload()
  const banner = board(page).locator('.kc-board-banner').filter({ hasText: '新版面' })
  await expect(banner).toContainText('有新版面', { timeout: 40_000 })
  const mine = await storedBoard(page)
  expect(mine.tiles).toHaveLength(latest.tiles.length - 1)

  await banner.getByRole('button', { name: '换成新版面' }).focus()
  await page.keyboard.press('Enter')
  await expect(banner).toContainText('已换成新版面')
  await expect(banner.getByRole('button', { name: '撤销' })).toBeFocused()
  await expect.poll(() => storedBoard(page)).toEqual(latest)

  await page.reload()
  await expect(banner).toContainText('已换成新版面', { timeout: 40_000 })
  await banner.getByRole('button', { name: '撤销' }).click()
  await expect.poll(() => storedBoard(page)).toEqual(mine)
  await expect(banner.getByRole('button', { name: '换成新版面' })).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(banner).toContainText('已换成新版面')
  await page.getByRole('button', { name: '看板布局', exact: true }).click()
  await page.getByRole('menuitem', { name: '编辑格子' }).click()
  await tile(page, '题材龙头')
    .getByRole('button', { name: /^关掉页签/ })
    .click()
  await expect(banner).toHaveCount(0)
})

// 打开后数据源陆续接上，清单会变好几次（#3728）：用不着的变化不许打断正在看的格子；要的来源断了写原因，接上又有数。
test('「盘前盘中盘后」数据源清单变了但跟格子无关，格子原样不动；要用的来源断了又接上，数回来', async ({ page }) => {
  test.setTimeout(180_000)
  type Source = { id: string; name: string; capabilities: Record<string, unknown> }
  let push: ((change: (sources: Source[]) => Source[]) => void) | null = null
  await page.routeWebSocket(/./, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      socket.send(message)
      if (typeof message !== 'string' || !message.includes('"sources":[')) return
      const frame = JSON.parse(message) as { body?: { sources?: Source[] } }
      const sources = frame.body?.sources
      if (!sources?.length) return
      push = (change) => socket.send(JSON.stringify({ ...frame, body: { ...frame.body, sources: change(sources) } }))
    })
  })
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘中', exact: true }).click()
  const ladder = shownPage(page).locator('[data-testid="ladder-replay"]')
  const rows = ladder.locator('[data-slot="ladder-row"]')
  // 盘后也有连板回放：先等盘中真亮出来，记号才不会打在盘后上。
  await expect(withTab(page, '封板盘口')).toBeVisible({ timeout: 40_000 })
  await expect(rows.first()).toBeVisible({ timeout: 40_000 })
  const mark = () => ladder.evaluate((el) => el.setAttribute('data-mark', '旧'))
  await mark()

  const off = { ok: false, reason: { code: 'disconnected', text: 'offline' } }
  // 多出一个看板用不着的行情源，再让它断开。
  const stranger = (source: Source): Source => ({ ...source, id: 'stranger', name: 'Stranger', datasets: [] }) as Source
  for (const trades of [null, off]) {
    push!((list) => {
      const extra = stranger(list[0]!)
      const capabilities = trades ? { ...extra.capabilities, trades } : extra.capabilities
      return [...list, { ...extra, venues: ['NOWHERE'], capabilities } as Source]
    })
    // browser-practice-allow fixed-wait: 查的是「什么都不发生」，没有元素可等；真要重建，一秒内早换掉了
    await page.waitForTimeout(1000)
  }
  await expect(ladder).toHaveAttribute('data-mark', '旧')

  // 出表的来源换了：整格重建、重新取，还是有数。
  push!((list) => list.map((source) => ({ ...source, name: '换过的来源' })))
  await expect(ladder).not.toHaveAttribute('data-mark', '旧')
  await expect(rows.first()).toBeVisible({ timeout: 40_000 })
  await mark()

  // 出表的来源断了：没有连接提供；接上之后重新取，又有数。
  push!((list) => list.map((source) => ({ ...source, capabilities: { ...source.capabilities, query: off } })))
  await expect(ladder).toHaveCount(0)
  await expect(shownPage(page).getByText('没有数据源提供').first()).toBeVisible()
  push!((list) => list)
  await expect(rows.first()).toBeVisible({ timeout: 40_000 })
  await expect(ladder).not.toHaveAttribute('data-mark', '旧')
})

// 往日模式（#3124）：不带日期的数据集给的是最近一天的，选了往日就不画；默认的页签这天没有数先看下一个有数的，点过就听人的，换日期重来。
test('「盘前盘中盘后」选了往日：别的日子的数不画，没有数的页签先跳过，点过不跳，换日期重来', async ({ page }) => {
  test.setTimeout(180_000)
  // 先当涨停池没给封单额（那天封板盘口整块没得看）：改的是服务回的那一帧。
  let pooled = false
  await page.routeWebSocket(/./, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => {
      if (pooled || typeof message !== 'string' || !message.includes('"historical"')) return socket.send(message)
      const frame: unknown = JSON.parse(message, (_key, value: unknown) =>
        (value as { reason?: unknown } | null)?.reason === 'historical'
          ? { ...(value as object), poolSealAmount: null }
          : value,
      )
      socket.send(JSON.stringify(frame))
    })
  })
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘中', exact: true }).click()
  const seal = withTab(page, '封板盘口')
  const tab = (name: string) => seal.getByRole('tab', { name })
  await expect(tab('封板盘口')).toHaveAttribute('aria-selected', 'true')
  await expect(tile(page, '盘中异动').getByText('模拟科创板').first()).toBeVisible({ timeout: 40_000 })

  const pick = (date: string) => fillDateTime(page.locator('.kc-pane'), '交易日的日期', date)
  await pick('2026-09-29')
  await expect(tab('封板盘口')).toHaveAttribute('aria-selected', 'false', { timeout: 40_000 })
  await expect(tab('封板盘口')).toHaveClass(/is-none/)
  await withTab(page, '盘中异动').getByRole('tab', { name: '盘中异动' }).click()
  await expect(tile(page, '盘中异动')).toContainText('只有 2026-09-30 的，没有 2026-09-29 的', { timeout: 40_000 })
  await expect(tile(page, '盘中异动')).toContainText('这天没有')
  await expect(tile(page, '盘中异动')).not.toContainText(/报错|秒后重试/)
  await expect(tile(page, '盘中异动').getByText('模拟科创板')).toHaveCount(0)

  // 人点了就停在他点的那个，写着没有也不跳走。
  await tab('封板盘口').click()
  await expect(tab('封板盘口')).toHaveAttribute('aria-selected', 'true')
  await expect(tab('封板盘口')).not.toHaveClass(/is-none/)
  // 换一天重来：又先看有数的。
  await pick('2026-09-28')
  await expect(tab('封板盘口')).toHaveAttribute('aria-selected', 'false', { timeout: 40_000 })

  // 清掉日期：回到最近一天，焦点还在日期框里，封板盘口又有数了。
  await page.getByRole('button', { name: '交易日回到最近一个' }).click()
  await expect(page.getByRole('group', { name: '交易日的日期' }).getByRole('spinbutton').first()).toBeFocused()
  await expect(tab('封板盘口')).toHaveAttribute('aria-selected', 'true', { timeout: 40_000 })
  await expect(tile(page, '盘中异动').getByText('模拟科创板').first()).toBeVisible({ timeout: 40_000 })

  // 往日没有存盘口，涨停池有封单额就照样列，不跳过。
  pooled = true
  await pick('2026-09-24')
  await expect(seal).toContainText('只有涨停池的封单额', { timeout: 40_000 })
  await expect(tab('封板盘口')).toHaveAttribute('aria-selected', 'true')
  await expect(tab('封板盘口')).not.toHaveClass(/is-none/)
})

// 盘中页报头的涨跌分布柱（1600×900，三行高的报头约 90px）：最高那根柱顶的家数、柱下区间档名的第二行都在格子里，不被格子裁掉。
test('「盘前盘中盘后」盘中页报头里，涨跌分布每档的家数和档名都在格子里，看得全', async ({ page }) => {
  test.setTimeout(180_000)
  await openBoard(page, '盘前盘中盘后')
  await pagesOf(page).getByRole('tab', { name: '盘中', exact: true }).click()
  const masthead = tile(page, '全景与情绪')
  await expect(masthead).toContainText('情绪分')
  await expect(masthead.locator('.k-dist-count').first()).toBeVisible()
  // 柱升起来有一段动画，等家数的位置稳住再量。
  // browser-practice-allow fixed-wait: 等柱子升起的动画停稳再量位置
  await page.waitForTimeout(1500)
  const outside = await masthead.evaluate((cell) => {
    const body = cell.querySelector('.kc-board-tile-body')!.getBoundingClientRect()
    const stray: string[] = []
    for (const node of cell.querySelectorAll('.k-dist-count, .k-dist-label, .k-dist-label > * > *')) {
      const rect = node.getBoundingClientRect()
      if (rect.height === 0) continue
      if (rect.top < body.top - 0.5 || rect.bottom > body.bottom + 0.5)
        stray.push(
          `${(node.textContent ?? '').trim()} ${Math.round(rect.top)}–${Math.round(rect.bottom)}（格子 ${Math.round(body.top)}–${Math.round(body.bottom)}）`,
        )
    }
    return stray
  })
  expect(outside).toEqual([])
  // 11 档的家数都写了（柱再矮也不丢数），档名两行都在。
  await expect(masthead.locator('.k-dist-count')).toHaveCount(11)
})

// #3467：「市场宽度」里的涨跌分布，家数、档名、横轴互不压着，图用满格子的宽。按元素边框判。
test('A 股复盘的涨跌分布：家数与档名不重叠，图用满格子宽', async ({ page }) => {
  test.setTimeout(180_000)
  await openBoard(page)
  for (const [width, height] of [
    [1600, 900],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height })
    const chart = tile(page, '市场宽度').locator('.k-pulse-dist')
    await expect(chart.locator('.k-dist-col').first()).toBeVisible()
    const problems = () =>
      chart.evaluate((root) => {
        const text = (el: Element) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          return range.getBoundingClientRect()
        }
        const shown = (selector: string) =>
          [...root.querySelectorAll(selector)]
            .filter((el) => getComputedStyle(el).visibility !== 'hidden' && el.textContent)
            .map((el) => ({ name: el.textContent, box: text(el) }))
            .filter((item) => item.box.width > 0)
        const counts = shown('.k-dist-count')
        const labels = shown('.k-dist-label')
        const all = [...counts, ...labels, ...shown('.k-pulse-dist-title'), ...shown('.k-dist-totals')]
        const found: string[] = []
        for (const [at, a] of all.entries())
          for (const b of all.slice(at + 1))
            if (
              Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 1 &&
              Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 1
            )
              found.push(`${a.name} 压着 ${b.name}`)
        // 横轴是柱区的下边：家数不能掉到它下面。
        const axis = root.querySelector('.k-dist-plot')!.getBoundingClientRect().bottom
        for (const count of counts) if (count.box.bottom > axis + 1) found.push(`${count.name} 越过横轴`)
        const cell = root.closest('.k-pulse')!.getBoundingClientRect()
        const own = root.getBoundingClientRect()
        if (own.left - cell.left > 12 || cell.right - own.right > 12)
          found.push(`左右空着 ${own.left - cell.left} / ${cell.right - own.right}`)
        return found
      })
    await expect.poll(problems, { message: `${width}×${height}` }).toEqual([])
    await page.screenshot({ path: test.info().outputPath(`dist-${width}.png`) })
  }
})
