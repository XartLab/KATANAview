// SPDX-License-Identifier: AGPL-3.0-only
import { connectionDialog, showAgents } from './agent-kit.ts'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { startFakeNewsnow, type FakeNewsnow } from '../../packages/service/src/dev/fake-newsnow.ts'
import { laneClient } from '../lanes'
import { SERVICE_URL } from '../local-service-support'
import { chartBar, expect, openAndConnect, setTime, test } from './app'

// J13 新闻（#2189 A 块）：新闻包的运行器（真的进程，指向假新闻服务，回放在 newsnow eba18ff 上录下的响应，e2e/fixtures/news/）装进本机服务，
// 新闻面板、K 线上的新闻标记与事件栏、日期范围的区间事件、让 Agent 总结。断言的都是用户看到的：行里的字、标签、栏头的条数、画布上点出来的栏。
// 车道的钟拨到 2026-11-27 15:30（北京时间，周五收盘后）。每一步结束 testInfo.attach 一张截图，只是「点过」的证据，不拿来比对。
// 第 8 步（盘后复盘看板的「当日事件」页签）要等 #2363 把 cn-after 的页签放进 board.ts，见文件末尾的 fixme。

const NOW = Date.parse('2026-11-27T15:30:00+08:00')
const SYMBOL = '605990.XSHG'
const CATEGORY = 'finance,财经'
const ROOT = join(import.meta.dirname, '..', '..')
const packs = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
/** 方向用词只有这几个：面板的文字里不许出现下面这些。 */
const BANNED = /看涨|看跌|概率|预测|胜率/

type ChartLike = {
  element: HTMLElement
  mainSeries(): { bars(): { time: number; open: number; high: number; low: number; close: number }[] }
  logicalToCoordinate(index: number): number | null
  visibleLogicalRange(): { from: number; to: number } | null
  hitAt(x: number, y: number): string | null
}

/** 把新闻包复制到临时目录：清单里的 NEWSNOW_URL 改成假服务的地址，node_modules 链到仓库的（包自己的两个依赖在那里）。 */
function stagePack(url: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'katana-news-pack-'))
  cpSync(join(ROOT, 'packages', 'service', 'example-packs', 'news'), dir, { recursive: true })
  const manifestPath = join(dir, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    katana: { contributes: { runners: { env: Record<string, string> }[] } }
  }
  manifest.katana.contributes.runners[0]!.env.NEWSNOW_URL = url
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir')
  return dir
}

const shot = async (page: Page, info: TestInfo, name: string) =>
  info.attach(name, { body: await page.screenshot(), contentType: 'image/png' })

/** 假服务里录下的某个读请求的响应条目（给「栏里的字与接口一致」对照用）。 */
function recordedItems(fake: FakeNewsnow, query: Record<string, string>) {
  const entry = fake.recorded({ path: '/api/feed', query })
  if (!entry) throw new Error(`没录到这个请求：${JSON.stringify(query)}`)
  return (entry.response as { items: { groupId: number; title: string; tags: { impact?: string | null } | null }[] })
    .items
}

/**
 * 图上 date 这一天那根日线的位置（页面坐标）：x 在柱上，middle 在主图中间；mark 是能点到这一天的那个东西（还没画出来是 null）：
 * 单独一个标记（kind 'single'），或挤不下并成的一簇（kind 'group'，点开弹层再选这一天）。
 */
async function barAt(page: Page, date: string) {
  return page.evaluate((date) => {
    const charts = (globalThis as unknown as { katanaCharts: Map<string, ChartLike> }).katanaCharts
    const chart = [...charts.values()][0]!
    const bars = chart.mainSeries().bars()
    const index = bars.findIndex((bar) => new Date(bar.time).toISOString().slice(0, 10) === date)
    if (index < 0) return null
    const box = chart.element.getBoundingClientRect()
    const x = chart.logicalToCoordinate(index)!
    const own = `${bars[index]!.time}|`
    // 标记带在主图最下面、时间轴正上方；主图下面还有副图（成交量）时它不在整张图的底边，所以按命中找：从下往上问 hitAt。
    // 单个标记的 id 是 mark:time:<那一根的时间>|…，正对这一根；一簇是 mark:time-group: 加成员 id（\u001f 隔开），画在头尾两根的中点，
    // 不一定正对这一根，柱的 x 上找不到就整条带横扫。
    const find = (sx: number) => {
      for (let y = chart.element.clientHeight - 1; y > 0; y -= 2) {
        const hit = chart.hitAt(sx, y)
        if (hit?.startsWith(`mark:time:${own}`)) return { kind: 'single' as const, x: sx, y }
        if (
          hit?.startsWith('mark:time-group:') &&
          hit
            .slice('mark:time-group:'.length)
            .split('\u001f')
            .some((id) => id.startsWith(own))
        )
          return { kind: 'group' as const, x: sx, y }
      }
      return null
    }
    let mark = find(x)
    for (let sx = 0; sx < chart.element.clientWidth && mark === null; sx += 2) mark = find(sx)
    const pane = chart.element.clientHeight - 28
    return {
      x: box.left + x,
      mark: mark === null ? null : { kind: mark.kind, x: box.left + mark.x, y: box.top + mark.y },
      middle: box.top + pane / 2,
    }
  }, date)
}

/**
 * 点开 date 那一天的新闻：单独的标记直接点；并在一簇里的，点簇，在弹层里选这一天（选一项等于点那一天的标记）。
 * 返回走的是哪一条路，记进报告。
 */
async function openDay(page: Page, info: TestInfo, date: string) {
  await expect.poll(async () => (await barAt(page, date))?.mark ?? null, { timeout: 30_000 }).not.toBeNull()
  const { mark } = (await barAt(page, date))!
  await page.mouse.click(mark!.x, mark!.y)
  if (mark!.kind === 'group') {
    const menu = page.getByRole('menu', { name: /^这一簇的新闻/ })
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: new RegExp(`^${date}`) }).click()
    await expect(menu).toBeHidden()
  }
  info.annotations.push({
    type: 'news-mark',
    description: `${date}：${mark!.kind === 'group' ? '在一簇里，经弹层选' : '单独的标记'}`,
  })
  return mark!.kind
}

/** 图上从 from 到 to（含）的日线算出的区间涨跌（末根收盘 - 首根开盘）/ 首根开盘、最高、最低、交易日数。 */
async function rangeOnChart(page: Page, from: string, to: string) {
  const stats = await page.waitForFunction(
    ({ from, to }) => {
      // 图表面板重建时，测试页暴露的图表表项会暂时消失。
      const { katanaCharts } = globalThis as unknown as { katanaCharts?: Map<string, ChartLike> }
      const chart = katanaCharts?.values().next().value
      if (!chart) return null
      const day = (time: number) => new Date(time).toISOString().slice(0, 10)
      const bars = chart
        .mainSeries()
        .bars()
        .filter((bar) => {
          const date = day(bar.time)
          return date >= from && date <= to
        })
      const first = bars[0]
      const last = bars.at(-1)
      if (!first || !last || day(first.time) !== from || day(last.time) !== to) return null
      return {
        change: (last.close - first.open) / first.open,
        open: first.open,
        close: last.close,
        high: Math.max(...bars.map((bar) => bar.high)),
        low: Math.min(...bars.map((bar) => bar.low)),
        days: bars.length,
      }
    },
    { from, to },
    { timeout: 5_000 }, // 与 Playwright 默认断言时限一致。
  )
  // waitForFunction 只返回满足条件的那次快照。
  return (await stats.jsonValue())!
}

const visibleRange = (page: Page) =>
  page.evaluate(() => {
    const charts = (globalThis as unknown as { katanaCharts: Map<string, ChartLike> }).katanaCharts
    return [...charts.values()][0]!.visibleLogicalRange()
  })

/** 与 packages/chart 的 signedPercent（src/panels/chart/news/news-marks.ts）同一个写法：带号、两位小数、减号是「−」。 */
const percent = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value * 100).toFixed(2)}%`

test('J13 新闻', async ({ page, lane }, testInfo) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 一屏 ≥ 30 行（规格第 13 节第 1 步）：行高 32px，加上工具条、过滤条，视口要比默认的高；第 1 步以后恢复，别的步骤照默认尺寸跑。
  const viewport = page.viewportSize()
  const fake = await startFakeNewsnow()
  const dir = stagePack(fake.url)
  const packId = await packs.installPack(lane, dir)
  try {
    // 只认新闻面板的面板框（名字是「新闻 <品种>（窗格 n）」）：面板里的列表区、品种详情的「新闻」一节也叫「新闻」，/^新闻/ 会同时认出三个。
    const panel = page.getByRole('region', { name: /^新闻 .*（窗格 \d+）$/ })
    const items = panel.locator('li.k-news-item')
    const scroller = panel.locator('.k-news-scroll')
    const rail = page.locator('.kc-news-rail')

    await test.step('1. 开新闻面板：行很多，有一行同时带「公告」「利好」「2 源」，面板里没有价格判断的词。', async () => {
      await page.setViewportSize({ width: viewport?.width ?? 1440, height: 1700 })
      await setTime(page, lane, NOW)
      await openAndConnect(page)
      await page.getByRole('button', { name: '新建', exact: true }).first().click()
      await page.getByRole('menuitem', { name: '新面板' }).hover()
      await page.getByRole('menuitem', { name: '新闻', exact: true }).click()
      await expect(items.first()).toBeVisible({ timeout: 30_000 })
      // 列表是虚拟的：DOM 里只有看得见的行，总条数写在每一行的 aria-setsize 上。
      await expect
        .poll(async () => Number(await items.first().getAttribute('aria-setsize')), { timeout: 15_000 })
        .toBeGreaterThanOrEqual(30)
      // 「≥ 30 行可见」是真的看得见：数落在列表可视区里的行（预渲染在可视区外的不算）。
      await expect
        .poll(
          () =>
            scroller.evaluate((el) => {
              const area = el.getBoundingClientRect()
              return [...el.querySelectorAll('li.k-news-item')].filter((row) => {
                const box = row.getBoundingClientRect()
                return box.height > 0 && box.top >= area.top - 1 && box.bottom <= area.bottom + 1
              }).length
            }),
          { timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(30)
      // 那一行在录下的 60 条里排最后（e2e/fixtures/news/before.json 第一条 /api/feed 的第 60 条）：列表是虚拟的，先滚到底它才进 DOM。
      await scroller.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      const both = items.filter({ hasText: '公告' }).filter({ hasText: '利好' }).filter({ hasText: '2 源' })
      await expect(both.first()).toBeVisible()
      await expect(panel).not.toContainText(BANNED)
      await shot(page, testInfo, 'step1-news-panel')
      if (viewport) await page.setViewportSize(viewport)
    })

    await test.step('2. 没配标注模型：影响类型写「没有标注」、没有可勾的类型；按来源「金十数据」筛：服务收到 source=jin10，列表每行都是金十数据。', async () => {
      // 录下的 newsnow 没配标注模型（/api/feed/meta 的 tagging.configured 是 false）：界面照实写，不给可勾的影响类型。
      // 不改夹具、不让假服务谎称配了模型（那是造假数据）；筛选换成不依赖标注的来源。
      const impact = panel.locator('[data-facet="impact"]')
      await expect(impact).toHaveText(/^影响类型（没有标注）/)
      await impact.click()
      await expect(page.locator('.k-news-facet-pop').getByRole('checkbox')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await panel.getByRole('group', { name: '来源' }).getByRole('button', { name: '金十数据', exact: true }).click()
      await expect
        .poll(() =>
          fake.received.some(
            (request) =>
              request.path === '/api/feed' && request.query.source === 'jin10' && request.query.category === CATEGORY,
          ),
        )
        .toBe(true)
      await expect
        .poll(() =>
          items.evaluateAll(
            (rows) =>
              rows.length > 0 && rows.every((row) => row.querySelector('.k-news-source')?.textContent === '金十数据'),
          ),
        )
        .toBe(true)
      await shot(page, testInfo, 'step2-source-filter')
    })

    await test.step('3. 点一行，右侧打开阅读窗，列表滚动的位置不变。', async () => {
      // 先去掉来源筛选，行多一些，再滚下去一段。
      await panel.getByRole('group', { name: '来源' }).getByRole('button', { name: '金十数据', exact: true }).click()
      // 等不筛来源的那一页换上来（有别的来源的行），再滚：不然新的一页到了会把滚动位置带回顶上。
      await expect
        .poll(() =>
          items.evaluateAll((rows) =>
            rows.some((row) => row.querySelector('.k-news-source')?.textContent !== '金十数据'),
          ),
        )
        .toBe(true)
      await scroller.evaluate((el) => {
        el.scrollTop = 240
      })
      const before = await scroller.evaluate((el) => el.scrollTop)
      expect(before).toBeGreaterThan(0)
      // 点一行已经在可视区里的：虚拟列表在可视区上方预渲染了几行，点那些 Playwright 会先把它滚进来，滚动位置就变了（不是面板变的）。
      const visible = await scroller.evaluate((el) => {
        const area = el.getBoundingClientRect()
        return [...el.querySelectorAll('li.k-news-item')].findIndex((row) => {
          const box = row.getBoundingClientRect()
          return box.top >= area.top && box.bottom <= area.bottom
        })
      })
      expect(visible).toBeGreaterThanOrEqual(0)
      await items.nth(visible).locator('.k-news-title').click()
      await expect(panel.locator('[data-slot="news-reader-pane"]')).toBeVisible()
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(before)
      await shot(page, testInfo, 'step3-reader')
    })

    await test.step('4. 车道钟拨后 61 秒，订阅源里录下的新条目从顶部进来。', async () => {
      await scroller.evaluate((el) => {
        el.scrollTop = 0
      })
      fake.use('after')
      await setTime(page, lane, NOW + 61_000)
      // 面板按数据集清单的间隔（60 秒）重取：新条目并进已有的行，最新的在最上面。
      // 刷新用的是浏览器里的真计时器（setTimeout 60 秒），这里最多等 120 秒。独立审建议改成 page.clock.install + runFor(61_000)：
      // 没改，因为 clock.install 会把页面里所有计时器（图表的 rAF、Radix 的进出场动画、各处的防抖）换成假钟，
      // 而每条流程的 openApp 已经用 setFixedTime 冻结 Date（journeys/app.ts），两者并用对这条流程其余步骤的影响
      // 本机没法在浏览器里验（云端装不上 KatanaUI），等升版后在 CI 上单独试一条再换。
      await expect(items.first()).toContainText('Katana E2E 样例条目 6', { timeout: 120_000 })
      await shot(page, testInfo, 'step4-new-items')
    })

    await test.step('5. 开 605990 的日线：点 11-24 的标记，事件栏写「4 条」，标题和顺序与服务的响应一致。', async () => {
      // 新闻面板是作为标签页开在图表那一格里的；图表的标签页名字是品种（不是「图表」），按「同一格里不是新闻的那一页」找。
      await page
        .getByRole('tablist', { name: '格子内的面板' })
        .filter({ has: page.getByRole('tab', { name: /^新闻/ }) })
        .getByRole('tab')
        .filter({ hasNotText: '新闻' })
        .first()
        .click()
      await chartBar(page)
        .getByRole('button', { name: /^品种：/ })
        .click()
      await page.keyboard.type('605990')
      await page
        .getByRole('dialog')
        .getByRole('row', { name: /605990/ })
        .first()
        .click()
      await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).toContainText('605990')
      // 收藏的时间框架里日线的按钮叫「D」（工具条下面区间条上的「1D」是区间，不是周期）。
      await chartBar(page)
        .getByRole('group', { name: '收藏的时间框架' })
        .getByRole('button', { name: 'D', exact: true })
        .click()
      await expect(chartBar(page).getByRole('button', { name: '时间框架：D', exact: true })).toBeVisible()
      await expect.poll(async () => (await barAt(page, '2026-11-24'))?.mark ?? null, { timeout: 30_000 }).not.toBeNull()
      const rangeBefore = await visibleRange(page)
      await openDay(page, testInfo, '2026-11-24')
      await expect(rail).toBeVisible()
      await expect(rail.locator('.kc-news-title-head')).toHaveText('2026-11-24 · 4 条')
      const expected = recordedItems(fake, { symbol: SYMBOL, market: 'cn', tradeDate: '2026-11-24', limit: '200' })
      await expect(rail.locator('.kc-news-title')).toHaveText(expected.map((item) => item.title))
      // 开栏只是把图挤窄：可见的逻辑范围前后相等。
      await expect.poll(() => visibleRange(page)).toEqual(rangeBefore)
      // 开栏把图挤窄、标记重画（挤不下的并成一簇）以后，11-25 仍点得到：单独的直接点，并进簇的经弹层选。
      // 开栏后图约 670px 宽、可见范围不变，日线柱距只有几像素，比两个标记不叠所要的间距（约 23px）小：11-23 至 11-26 并成一簇，11-25 经弹层选。
      expect(await openDay(page, testInfo, '2026-11-25')).toBe('group')
      await expect(rail.locator('.kc-news-title-head')).toHaveText(/^2026-11-25 · 1 条$/)
      await expect(rail.locator('.kc-news-row').first()).toContainText('盘后')
      await shot(page, testInfo, 'step5-day-rail')
    })

    await test.step('6. 画日期范围 11-23 到 11-26，点「区间事件」：分组与条数对得上，区间涨跌是图上 K 线算的。', async () => {
      await page.getByRole('button', { name: /^测量与标尺：/ }).hover()
      await page.getByRole('menuitem', { name: '日期范围', exact: true }).click()
      const start = (await barAt(page, '2026-11-23'))!
      const end = (await barAt(page, '2026-11-26'))!
      await page.mouse.click(start.x, start.middle)
      await page.mouse.click(end.x, end.middle)
      await page.getByRole('button', { name: '区间事件', exact: true }).click()
      const items7 = recordedItems(fake, {
        symbol: SYMBOL,
        market: 'cn',
        tradeDateFrom: '2026-11-23',
        tradeDateTo: '2026-11-26',
        limit: '200',
      })
      await expect(rail.locator('.kc-news-title-head')).toHaveText(`2026-11-23 ~ 2026-11-26 · ${items7.length} 条`)
      const counts = new Map<string, number>()
      for (const item of items7) {
        const name = item.tags?.impact ?? '未标'
        counts.set(name, (counts.get(name) ?? 0) + 1)
      }
      for (const [name, count] of counts)
        await expect(rail.locator(`section[aria-label="${name}"] .kc-news-group-count`)).toHaveText(String(count))
      const stats = await rangeOnChart(page, '2026-11-23', '2026-11-26')
      await expect(rail.locator('.kc-news-stats')).toContainText(`区间涨跌 ${percent(stats.change)}`)
      await expect(rail.locator('.kc-news-stats')).toContainText(`${stats.days} 个交易日`)
      await shot(page, testInfo, 'step6-range-rail')
    })

    await test.step('7. 让 Agent 总结：引了区间内条目的那句显示并带脚注，引了区间外的与没来源的不显示。', async () => {
      const keys = await rail
        .locator('[data-news-key]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-news-key')!))
      const inside = keys[0]!
      const outside = String(recordedItems(fake, { market: 'cn', tradeDate: '2026-11-27', limit: '200' })[0]!.groupId)
      expect(keys).not.toContain(outside)
      // 模拟 Agent（连接窗里「对话面板的 Agent」）：话里 reply: 后面的全文原样当它的回复。
      await page.getByRole('button', { name: /个连接/ }).click()
      await page.getByRole('button', { name: '管理连接…' }).click()
      const dialog = connectionDialog(page)
      await showAgents(dialog)
      await dialog
        .getByRole('list', { name: '对话面板的 Agent' })
        .getByRole('button', { name: '连接 模拟 Agent' })
        .click()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await rail.getByRole('button', { name: '让 Agent 总结' }).click()
      const input = page.getByRole('textbox', { name: '给 Agent 的话' })
      await expect(input).toHaveText(new RegExp(`^请总结 ${SYMBOL.replace('.', '\\.')}`))
      const params = { symbol: SYMBOL, market: 'cn', tradeDateFrom: '2026-11-23', tradeDateTo: '2026-11-26' }
      const cite = (key: string) => ({ dataset: 'news.feed', params, key })
      const slots = (name: string) => ({ t: { cite: name, column: 'title', format: 'text' } })
      const doc = {
        module: 'range',
        tradeDate: '2026-11-26',
        cites: { a: cite(inside), b: cite(outside) },
        sections: [
          {
            title: '总结',
            sentences: [
              { text: '区间内的一条：{t}。', slots: slots('a'), cites: [] },
              { text: '区间外的一条：{t}。', slots: slots('b'), cites: [] },
              { text: '这一句没有来源。', slots: {}, cites: [] },
            ],
          },
        ],
      }
      await input.press('ControlOrMeta+End')
      await page.keyboard.insertText(`\nreply:\`\`\`katana-brief\n${JSON.stringify(doc)}\n\`\`\``)
      await input.press('Enter')
      await expect(page.locator('[data-brief="range"]')).toContainText('2 句没显示', { timeout: 30_000 })
      await page.keyboard.press('ControlOrMeta+j')
      await expect(input).toBeHidden()
      // 新闻面板是作为标签页开在图表那一格里的；图表的标签页名字是品种（不是「图表」），按「同一格里不是新闻的那一页」找。
      await page
        .getByRole('tablist', { name: '格子内的面板' })
        .filter({ has: page.getByRole('tab', { name: /^新闻/ }) })
        .getByRole('tab')
        .filter({ hasNotText: '新闻' })
        .first()
        .click()
      const summary = rail.getByRole('region', { name: 'Agent 总结 · 建议' })
      const title = recordedItems(fake, { ...params, limit: '200' }).find(
        (item) => String(item.groupId) === inside,
      )!.title
      await expect(summary).toContainText(`区间内的一条：${title}。`)
      await expect(summary).toContainText('2 句没显示')
      // 没显示的两句收在默认合着的「2 句没显示」里（写了为什么），正文的句子列表里没有它们。
      const sentences = summary.locator('.kc-news-summary-list')
      await expect(sentences).not.toContainText('区间外的一条')
      await expect(sentences).not.toContainText('这一句没有来源')
      await expect(summary.locator('details.kc-news-hidden')).not.toHaveAttribute('open', /.*/)
      // 脚注：滚到列表里那一行并高亮它。
      await summary
        .getByRole('button', { name: /^来源：/ })
        .first()
        .click()
      await expect(rail.locator(`[data-news-key="${inside}"]`)).toHaveAttribute('aria-current', 'true')
      await shot(page, testInfo, 'step7-agent-summary')
    })
    // 假服务没录到的请求会回 500，界面上只是一句「取数失败」、对应的步骤未必红：这里让「没录到」自己变红
    //（运行器多发了一种请求、或日期区间超出录下的那一档时，在这里看得见是哪一个）。
    expect(
      fake.received
        .filter((request) => !request.recorded)
        .map((request) => `${request.path} ${JSON.stringify(request.query)}`),
    ).toEqual([])
  } finally {
    await packs.removePack(lane, packId).catch(() => {})
    await fake.close()
    rmSync(dir, { recursive: true, force: true })
  }
  expect(errors).toEqual([])
})

// 第 8 步做不了：盘后复盘看板「当日事件」页签要放进 src/analysis/board.ts 的 cn-after，那个文件在 #2363（A 股工具改用原生件、三页签看板）里同时在改，
// 枢纽文件同一时间只让一张票动。#2363 合并后在 board.ts 的 next 格页签末尾加 ext:news:day-events，再把下面的步骤改回 test.step 接在第 7 步之后。
// 另外 GroupedList 现在按分组字段的值排组（不是按条数）、没有题材的组标「—」不是「未归题材」，要先改 src/analysis/katana-catalog.tsx（同样是枢纽文件，#2363、#2430 在改）。
test.fixme('J13 第 8 步：盘后复盘看板的「当日事件」页签按题材分组 #2363', () => {})
