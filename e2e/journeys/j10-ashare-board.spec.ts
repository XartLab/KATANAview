// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { chart, chartBar, expect, setTime, test } from './app'
import { fillDateTime } from '../date-time-input'
import { openApp } from '../enter-app'

// J10 A 股盘面（docs/product/journeys.md）：参考 TSP 看板。从全新的浏览器起，连上模拟行情（车道里的 cn.* 数据集，2026-09-30 周三 20:00 北京时间，
// 交易日已收盘），新建一个 A 股工作区，一屏看全指数、涨跌分布、涨停梯队、板块、榜单；点梯队里一只票，同组的图表跳过去；换交易日，整屏一起换。
// 断言的都是用户看到的：格子里的字与数、点一下之后图表认出的品种、日期换了之后每一格的内容。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')

const board = (page: Page) => page.locator('.kc-board')
const tile = (page: Page, name: string) => board(page).locator(`.kc-board-tile[aria-label="${name}"]`)
const tabs = (page: Page) => page.getByRole('navigation', { name: '工作区' })

/**
 * 格头里越过格头的件（#2870）：格号、页签、说明钮、新鲜度徽标、控件各自左右沿都要在格头里，每个页签都要整个落在页签条里
 * （窄了收成省略号，不被裁成半个字）。返回越界的件（类名或页签的字），空的就是都在。报头平时不带格头，宽是 0，跳过。
 */
const headOverflow = (page: Page) =>
  board(page)
    .locator('.kc-board-tile-head')
    .evaluateAll((heads) =>
      heads.flatMap((head) => {
        const box = head.getBoundingClientRect()
        if (box.width === 0) return []
        const out: string[] = []
        for (const item of head.children) {
          const rect = item.getBoundingClientRect()
          if (rect.width > 0 && (rect.left < box.left - 0.5 || rect.right > box.right + 0.5))
            out.push(String(item.className))
        }
        for (const strip of head.querySelectorAll('.kc-board-tabs')) {
          const edge = strip.getBoundingClientRect().right
          for (const tab of strip.children)
            if (tab.getBoundingClientRect().right > edge + 0.5) out.push(tab.textContent ?? '')
        }
        return out
      }),
    )

/**
 * 市场宽度那一格里的全景条（#2870）：五个大数（涨跌家数）各自整个落在格子正文里吗（counts）；整条全景条连下面的数据时间都在吗（whole）。
 * 正文停在最上面（刚打开）时量；被格底、来源行切掉一截就是 false。
 */
const pulseFits = (tile: Locator) =>
  tile.evaluate((el) => {
    const body = el.querySelector('.kc-board-tile-body')!.getBoundingClientRect()
    const inside = (item: Element | null) => {
      if (!item) return false
      const rect = item.getBoundingClientRect()
      return rect.height > 0 && rect.top >= body.top - 0.5 && rect.bottom <= body.bottom + 0.5
    }
    const counts = [...el.querySelectorAll('[data-slot="pulse-count"]')]
    return {
      counts: counts.length === 5 && counts.every(inside),
      whole: inside(el.querySelector('[data-slot="market-pulse"]')) && inside(el.querySelector('.kc-an-pulse-asof')),
    }
  })

/**
 * 格子正文里被裁的字（#2870）：只要露出一点（跟正文的矩形有交）的字，就要整个落在正文里——被格底、来源行切掉半行的算；
 * 自己的框装不下（scrollWidth 比 clientWidth 大）、或往上哪一层裁内容的框横向装不下它（出了省略号、被裁成半个字）的也算。正文停在最上面时量，滚到下面去的不算。返回被裁的字，空的就是都完整。
 */
const clippedText = (tile: Locator) =>
  tile.evaluate((el) => {
    const body = el.querySelector('.kc-board-tile-body')!.getBoundingClientRect()
    const out: string[] = []
    for (const item of el.querySelectorAll<HTMLElement>('.kc-board-tile-body *')) {
      const own = [...item.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== '',
      )
      // 字宽测量用的隐藏文字也有矩形，只检查实际画出来的字。
      if (!own || !item.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
      // 窄屏分布柱改用读屏文字，1px 的读屏框按设计裁掉，不参与视觉测量。
      if (getComputedStyle(item).clipPath === 'inset(50%)') continue
      const rect = item.getBoundingClientRect()
      const shown = rect.width > 0 && rect.height > 0 && rect.bottom > body.top && rect.top < body.bottom
      if (!shown) continue
      let cut = rect.top < body.top - 0.5 || rect.bottom > body.bottom + 0.5 || item.scrollWidth > item.clientWidth
      // 往上每一层裁内容的框（overflow 不是 visible，如分布柱的档名格）都要横向装得下它：档名出省略号、被裁成「跌…」就是装不下。
      for (let box = item.parentElement; box && !cut && box !== el; box = box.parentElement) {
        if (getComputedStyle(box).overflowX === 'visible') continue
        const edge = box.getBoundingClientRect()
        cut = rect.left < edge.left - 0.5 || rect.right > edge.right + 0.5
      }
      if (cut) out.push(item.textContent!.trim())
    }
    return out
  })

/**
 * 把图表放到看板旁边：新建 › 新面板 › 图表（先落在看板那一格里当页签），再把它的页签拖到那一格的右边缘分成独立的一格。
 * 落点要在右边缘区里；新开的面板跟着那一格当前页签的联动组走（看板在联动组 A），所以不用手动接联动组。
 */
async function placeChartBeside(page: Page, pane: Locator) {
  await page.getByRole('button', { name: '新建', exact: true }).first().click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: '图表', exact: true }).click()
  const tab = page.getByRole('tab', { name: /^图表/ })
  await expect(tab).toBeVisible()
  const from = (await tab.boundingBox())!
  const cell = (await pane.boundingBox())!
  await page.mouse.move(from.x + 20, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y - 30, { steps: 5 })
  await page.mouse.move(cell.x + cell.width - 10, cell.y + cell.height / 2, { steps: 10 })
  await page.mouse.up()
}

test('J10 A 股盘面', async ({ page, lane }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const ladder = tile(page, '连板梯队')

  await test.step('1. 新建「A 股」工作区。', async () => {
    // 模拟行情的 A 股数据都在 2026-09-30（周三）收盘后：车道和浏览器的时钟先拨到那天晚上，再打开应用。
    await setTime(page, lane, EVENING)
    await openApp(page)
    await page.getByRole('button', { name: '连接模拟行情' }).click()
    await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
    // 新建 › 从模板新建 › A 股复盘（#2355 前叫「A 股盘面」）：多出一个工作区，成了当前的；再在标签的右键菜单里把它的市场定成 A 股，标签上写着。
    await tabs(page).getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
    await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: 'A 股复盘' }).click()
    const link = tabs(page).getByRole('link', { name: /^A 股复盘/ })
    await expect(link).toHaveAttribute('aria-current', 'page')
    await link.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '市场', exact: true }).hover()
    await page.getByRole('menuitemcheckbox', { name: 'A 股', exact: true }).click()
    await expect(link.locator('.kc-tab-market')).toHaveText('A 股')
    await expect(page.locator('.kc-pane')).toHaveCount(1)
  })

  await test.step('2. 一屏看到指数、涨跌分布、涨停梯队、板块、榜单。', async () => {
    const names = ['市场状态', '热门板块', '连板梯队', '盘中异动', '市场宽度', '涨幅榜', '成交额榜']
    for (const name of names) await expect(tile(page, name)).toBeVisible()
    // 指数：顶上一条市场状态，上证指数有点位；市场宽度那一格的第二个页签是九只指数的表。
    const strip = tile(page, '市场状态')
    await expect(strip.getByText('上证指数', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(strip.locator('.kc-mh-value').first()).toHaveText(/\d,\d{3}\.\d{2}/)
    await expect(strip.locator('[data-cell="breadth"] .kc-mh-value')).toHaveText('1,950/160/2,650')
    // 涨跌分布：市场全景条里的涨平跌家数，十一档的柱，柱顶都是家数（#2194）。
    const breadth = tile(page, '市场宽度')
    await expect(breadth.locator('[data-slot="pulse-count"]').first()).toContainText(/上涨\s*1,950/)
    await expect(breadth.locator('[data-slot="distribution-bin"]')).toHaveCount(11)
    // 涨停梯队：最高 3 板，晋级写着几只里晋级几只，各板块的票都在。
    // 整段字要正好是「3 板」（组头）：报头的龙头那句「模拟沪主板 3 板」里也有这三个字（#2463 加的），不加 exact 会对上两处。
    await expect(ladder.getByText('3 板', { exact: true })).toBeVisible()
    await expect(ladder.getByText('晋级 1/1')).toBeVisible()
    await expect(ladder.getByText('模拟沪主板').first()).toBeVisible()
    await expect(ladder.getByText('模拟创业板').first()).toBeVisible()
    // 板块：热门板块按涨跌幅排，领涨股写着中文名。
    await expect(tile(page, '热门板块').getByText('模拟概念 A')).toBeVisible()
    await expect(tile(page, '热门板块').getByText('模拟沪主板').first()).toBeVisible()
    // 榜单：涨幅榜与成交额榜都有行，涨幅榜在前、成交额榜第一名是模拟创业板。
    await expect(tile(page, '涨幅榜').locator('[data-row]').first()).toContainText('模拟')
    await expect(tile(page, '成交额榜').locator('[data-row]').first()).toContainText('模拟创业板')
    // 每一格都有数：没有一格停在「未接到数据」「取数中」这种铭牌上；看板头与格底不写来源（#3124），在格头的 ⓘ 里。
    await expect(board(page).locator('.kc-board-idle')).toHaveCount(0)
    await expect(board(page).locator('.kc-board-lack')).toHaveCount(0)
    await expect(board(page)).not.toContainText('来源 ·')
    await expect(board(page)).not.toContainText(/USDT/)
    // 格子不裁（#2870）：市场宽度那一格先摆全景条，1600×900 下整条连数据时间都在格子里，涨跌家数的大字不被格底与来源行切掉；格头里没有件越界。
    await expect.poll(() => pulseFits(breadth)).toEqual({ counts: true, whole: true })
    await expect.poll(() => clippedText(breadth)).toEqual([])
    await expect.poll(() => headOverflow(page)).toEqual([])
  })

  // 右侧图标栏占的宽度（src/styles/panel-rail.css）；下面的格宽按去掉它以后的主区算。
  const RAIL = 46
  await test.step('2b. 面板窄了（格子约 300px、250px、210px）格头与格子里的字都不被裁。', async () => {
    // 1200 宽时一格 10 列 300px：市场宽度那一格首屏没有被切掉半行的字（全景条占满首屏，分布柱下面的合计收起，档名不出省略号），
    // 涨跌家数的大字整个在格子里。
    await page.setViewportSize({ width: 1200 + RAIL, height: 900 })
    const breadth = tile(page, '市场宽度')
    await expect.poll(() => breadth.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(300)
    await expect.poll(() => clippedText(breadth)).toEqual([])
    await expect.poll(() => pulseFits(breadth)).toMatchObject({ counts: true })
    await expect.poll(() => headOverflow(page)).toEqual([])
    // 1000 宽时一格约 250px（还在原样排的一档，board-fit.ts 的 MIN_TILE_PX 是 210）：徽标只留灯、没选中的页签收成省略号，
    // 格头里每一样都在格头里；全景条的五个大数放不下一行就折行，照样整个落在格子里。
    await page.setViewportSize({ width: 1000 + RAIL, height: 900 })
    await expect.poll(() => breadth.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(270)
    await expect.poll(() => headOverflow(page)).toEqual([])
    const badge = breadth.locator('[data-slot="freshness-badge"]')
    const reading = badge.locator('.k-fresh-text')
    await expect(reading).toHaveCount(1)
    await expect(reading).toBeHidden()
    await expect(badge.locator('.k-led')).toBeVisible()
    await expect(badge).toHaveAccessibleName(/.+点一下重新取数/)
    await expect.poll(() => pulseFits(breadth)).toMatchObject({ counts: true })
    // 840 宽时一格 210px（MIN_TILE_PX，原样排的最窄一档）。矮的视口（840×800，正文 213px）里，全景条连数据时间整个在首屏、
    // 分布柱的档名不落在滚动折线上（柱区缩短、收起小字读数）；高的视口（840×1400，正文约 440px）里全景条占满首屏，
    // 数据时间贴着格底，首屏下半不空一大段（柱区伸长）。
    await page.setViewportSize({ width: 840 + RAIL, height: 800 })
    await expect.poll(() => breadth.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(210)
    await expect.poll(() => pulseFits(breadth)).toEqual({ counts: true, whole: true })
    await expect.poll(() => clippedText(breadth)).toEqual([])
    await page.setViewportSize({ width: 840 + RAIL, height: 1400 })
    await expect
      .poll(() =>
        breadth.evaluate((el) => {
          const body = el.querySelector('.kc-board-tile-body')!.getBoundingClientRect()
          const asof = el.querySelector('.kc-an-pulse-asof')!.getBoundingClientRect()
          return body.height > 400 && body.bottom - asof.bottom <= 8
        }),
      )
      .toBe(true)
    await expect.poll(() => pulseFits(breadth)).toEqual({ counts: true, whole: true })
    await page.setViewportSize({ width: 1600, height: 900 })
    // 收盘以后（周末跑也是）格头不到 440px 只留灯，字收起来（board.css）；别的状态写全。
    const closed = (await badge.getAttribute('data-freshness')) === 'closed'
    await expect(reading).toBeVisible({ visible: !closed })
    await expect(reading).not.toHaveText('')
  })

  await test.step('3. 点一只票，图表跳过去。', async () => {
    // 看板模板里只有看板这一个面板：把图表放到它旁边（同一个联动组），这时图表还没有品种。
    await placeChartBeside(page, page.locator('.kc-pane').first())
    await expect(page.locator('.kc-pane')).toHaveCount(2)
    await expect(page.getByText('选择一个品种开始看图')).toBeVisible()
    // 点梯队里的模拟沪主板：图表换到它（上交所 605990），日 K 是 A 股的。
    // 点的是梯队表里那一行（不是上面「龙头」读数里的同名字：那段字点了不联动，读数先画出来时会点到它，CI 上红过一次）。
    await ladder.getByRole('row', { name: '在联动组里换到 605990.XSHG' }).click()
    await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).toContainText('605990')
    await expect(chart(page).getByRole('group', { name: '605990 图表' })).toContainText('2026-09-30')
    await expect(chart(page).getByRole('group', { name: '605990 图表' })).toContainText('周三')
    // 再点另一只（创业板的）：图表跟着再换一次，不是停在第一只上。
    await ladder
      .getByRole('row')
      .filter({ has: page.getByRole('gridcell', { name: '模拟创业板', exact: true }) })
      .first()
      .click()
    await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).not.toContainText('605990')
    await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).toContainText(/\b3\d{5}\b/)
  })

  expect(errors).toEqual([])
})

// 第 4 步做不了：换交易日只换了涨停梯队（晋级、最高板）、题材热点与情绪这几块有本机每日存档的；
// 指数、涨跌家数与分布、热门板块、盘中异动、涨幅榜与成交额榜上游只给当天，换了日期仍是 9 月 30 日的数（对齐表 D14「部分」）。
// 要等往日的全市场快照与板块行情有存档（#2167）。做完把下面的步骤改回 test.step 接在第 3 步之后。
test.fixme('J10 第 4 步起：换交易日只换了涨停梯队与情绪，指数、涨跌分布、板块、榜单仍是当天的数 #2167', async ({
  page,
}) => {
  const ladder = tile(page, '连板梯队')

  await test.step('4. 换交易日，整屏一起换。', async () => {
    await fillDateTime(page.locator('.kc-pane').first(), '交易日的日期', '2026-09-29')
    // 梯队与最高板换成那天的（这一块今天就做得到）。
    await expect(ladder.getByText('2 板', { exact: true })).toBeVisible()
    await expect(ladder.getByText('晋级 1/3')).toBeVisible()
    // 其余每一格也是那天的：涨跌分布的数据时间写着 9 月 29 日，顶上市场状态的涨平跌家数不再是 9 月 30 日的 1950 / 160 / 2650。
    await expect(tile(page, '市场宽度')).toContainText('2026-09-29')
    await expect(tile(page, '市场宽度')).not.toContainText('2026-09-30')
    await expect(tile(page, '市场状态').locator('[data-cell="breadth"] .kc-mh-value')).not.toHaveText('1,950/160/2,650')
  })
})
