// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 分析组件的盘面视图（#443）：第一批分组列表、筛选药丸、分段条、进度条、表格单元格的数据项；
// 第二批居中条列表、分好档的分布柱、时间流、序列图；第三批市场热图、瀑布。
// 数取服务测试车道里的模拟 A 股涨停池（连板梯队、市场情绪），2026-09-30 这个交易日；换石墨主题后看得见的底色要变（不比截图）。

const DATE = { date: '2026-09-30' }
const ladder = { '@call': 'query', args: { dataset: 'cn.ladder', params: DATE } }
const sentiment = { '@call': 'query', args: { dataset: 'cn.sentiment', params: DATE } }

const tool = {
  title: 'Ladder',
  dataModel: { status: [] },
  components: [
    { id: 'root', component: 'Column', children: ['breadth', 'gauge', 'pills', 'list'] },
    {
      id: 'breadth',
      component: 'SegmentBar',
      label: '涨停 · 炸板 · 跌停',
      rows: sentiment,
      segments: [
        { label: '涨停', field: 'limitUp', tone: 'up' },
        { label: '炸板', field: 'broken', tone: 'warn' },
        { label: '跌停', field: 'limitDown', tone: 'down' },
      ],
    },
    {
      id: 'gauge',
      component: 'Gauge',
      label: '投机分',
      value: { '@call': 'field', args: { table: sentiment, column: 'speculationScore' } },
      max: 100,
      digits: 0,
      note: '照 TSP 的情绪分：只有涨停四池时只算投机这一维。',
    },
    {
      id: 'pills',
      component: 'FilterPills',
      label: '状态',
      value: { '@path': '/status' },
      options: [
        { label: '封住', value: 'sealed' },
        { label: '炸板', value: 'broken' },
        { label: '没接上', value: 'missed' },
      ],
    },
    {
      id: 'list',
      component: 'GroupedList',
      rows: ladder,
      groupBy: 'tier',
      groupLabel: '{value}板',
      progress: { label: '晋级', done: 'tierPromoted', total: 'tierCandidates' },
      mutedField: 'status',
      mutedValues: ['broken', 'missed', 'limitDown'],
      mutedLabel: '没接上',
      filterField: 'status',
      filterValues: { '@path': '/status' },
      link: 'symbol',
      columns: [
        { key: 'name', label: '名称', format: 'text' },
        { key: 'changePercent', label: '涨跌', format: 'percent', item: 'centerBar' },
        { key: 'sealAmount', label: '封单额', format: 'auto' },
        { key: 'firstSealedAt', label: '首封', format: 'time' },
        {
          key: 'status',
          label: '状态',
          item: 'badge',
          tones: { sealed: 'up', broken: 'warn', missed: 'neutral', limitDown: 'down' },
        },
      ],
    },
  ],
}

const limitUp = { '@call': 'query', args: { dataset: 'cn.limitUp', params: DATE } }

const market = {
  title: 'Market',
  components: [
    { id: 'root', component: 'Column', children: ['bars', 'buckets', 'feed', 'series'] },
    { id: 'bars', component: 'BarList', rows: limitUp, nameField: 'name', valueField: 'changePercent', link: 'symbol' },
    {
      id: 'buckets',
      component: 'Histogram',
      label: '涨跌停分布',
      rows: sentiment,
      buckets: [
        { label: '跌停', field: 'limitDown', tone: 'down' },
        { label: '炸板', field: 'broken', tone: 'warn' },
        { label: '涨停', field: 'limitUp', tone: 'up' },
      ],
    },
    {
      id: 'feed',
      component: 'Feed',
      rows: ladder,
      timeField: 'firstSealedAt',
      nameField: 'name',
      typeField: 'status',
      valueField: 'changePercent',
      format: 'percent',
    },
    {
      id: 'series',
      component: 'Series',
      label: '涨幅与换手',
      rows: limitUp,
      xField: 'firstSealedAt',
      format: 'percent',
      series: [
        { field: 'changePercent', label: '涨幅', kind: 'bar' },
        { field: 'turnoverRate', label: '换手', kind: 'line' },
      ],
    },
  ],
}

async function bodyColor(page: Page) {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor)
}

async function toGraphite(page: Page) {
  const before = await bodyColor(page)
  await page.evaluate(() => window.panelHarness.setAppearance({ theme: 'graphite' }))
  await expect.poll(() => bodyColor(page)).not.toBe(before)
}

async function open(page: Page, definition: object = tool, height = 460) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 560,
    height,
    settings: { definition: JSON.stringify(definition) },
  })
}

test('analysis-views', async ({ page }) => {
  await open(page)
  const list = page.locator('.kc-an-grouped')
  const titles = list.locator('.kc-an-group-title')
  // 第一组是连板数最大的那一组。
  await expect(titles.first()).toBeVisible()
  const tiers = (await titles.allTextContents()).map((text) => parseInt(text, 10))
  expect(tiers).toEqual([...tiers].sort((a, b) => b - a))
  // 分段条各段的字：家数 · 占比。
  const legend = page.locator('.kc-an-segbar-legend li')
  await expect(legend).toHaveCount(3)
  await expect(legend.first()).toContainText(/涨停\s*\d+ · \d+\.\d%/)
  // 进度条有填充、写了数。
  await expect(page.locator('.kc-an-gauge-value')).toHaveText(/^\d+$/)
  await expect(page.locator('.kc-an-gauge-fill')).toBeVisible()
  // 居中条在用户看得见的地方：非零宽。
  const bar = list.locator('.kc-an-cell-center > span').first()
  expect((await bar.boundingBox())!.width).toBeGreaterThan(0)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)

  // 选「封住」：列表只剩封住的行，行数变少；再点一下回到全部。
  const rows = list.locator('tbody tr:not(.kc-an-group):not(.kc-an-subgroup)')
  const before = await rows.count()
  const sealed = page.getByRole('button', { name: '封住' })
  await sealed.click()
  await expect(sealed).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => rows.count()).toBeLessThan(before)
  for (const badge of await list.locator('tbody .kc-an-badge').allTextContents()) expect(badge).toBe('sealed')
  await sealed.click()
  await expect.poll(() => rows.count()).toBe(before)

  // 点组标题折叠：那一组的行不见了。
  const first = list.locator('.kc-an-group button').first()
  await first.click()
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(() => rows.count()).toBeLessThan(before)
})

test('analysis-views-graphite', async ({ page }) => {
  await open(page)
  await toGraphite(page)
  await expect(page.locator('.kc-an-group-title').first()).toBeVisible()
})

test('analysis-views-market', async ({ page }) => {
  await open(page, market, 620)
  // 居中条列表：默认按涨跌幅从大到小，第一行的条最长。
  const values = page.locator('.kc-an-barlist-value')
  await expect(values.first()).toHaveText(/^\+\d+\.\d\d%$/)
  const changes = (await values.allTextContents()).map((text) => parseFloat(text.replace('−', '-')))
  expect(changes).toEqual([...changes].sort((a, b) => b - a))
  const bars = page.locator('.kc-an-barlist-track > span')
  expect((await bars.first().boundingBox())!.width).toBeGreaterThanOrEqual((await bars.last().boundingBox())!.width)
  // 分布柱：柱顶家数、汇总一行。
  await expect(page.locator('.kc-an-bucket-count')).toHaveText(['1', '1', '2'])
  await expect(page.locator('.kc-an-buckets-summary')).toContainText('下跌 1')
  await expect(page.locator('.kc-an-buckets-summary')).toContainText('上涨 2')
  // 时间流：新的在上面。
  const times = await page.locator('.kc-an-feed-time').allTextContents()
  const stamped = times.filter((text) => text !== '—')
  expect(stamped).toEqual([...stamped].sort().reverse())
  // 序列图：有柱、有线、图例两项。
  await expect(page.locator('.kc-an-series rect')).not.toHaveCount(0)
  await expect(page.locator('.kc-an-series polyline')).toHaveCount(1)
  await expect(page.locator('.kc-an-series-legend li')).toHaveText(['涨幅', '换手'])
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
  await toGraphite(page)
  await expect(page.locator('.kc-an-series polyline')).toHaveCount(1)
})

const structure = {
  title: 'Structure',
  components: [
    { id: 'root', component: 'Column', children: ['map', 'fall'] },
    {
      id: 'map',
      component: 'Treemap',
      rows: limitUp,
      nameField: 'name',
      sizes: [
        { label: '总市值', field: 'marketCap' },
        { label: '成交额', field: 'amount' },
      ],
      colors: [{ label: '涨跌幅', field: 'changePercent' }],
      groups: [{ label: '名称', field: 'name' }],
      limit: 0.1,
      link: 'symbol',
    },
    {
      id: 'fall',
      component: 'Waterfall',
      label: '涨停到情绪',
      rows: sentiment,
      start: { label: '涨停', field: 'limitUp' },
      steps: [
        { label: '炸板', field: 'broken' },
        { label: '跌停', field: 'limitDown' },
      ],
      end: '合计',
      format: 'number',
    },
  ],
}

test('analysis-views-structure', async ({ page }) => {
  await open(page, structure, 620)
  const cells = page.locator('.kc-an-treemap-cell')
  await expect(cells).toHaveCount(2)
  // 涨 20% 按 ±10% 封顶：最深的涨色。
  await expect(cells.filter({ hasText: '+20.00%' })).toHaveClass(/is-step3/)
  await expect(page.locator('.kc-an-treemap-legend li')).toHaveCount(7)
  // 瀑布：终点是起点加各项（2 + 1 + 1）。
  await expect(page.locator('.kc-an-waterfall-values span')).toHaveText(['2.00', '+1.00', '+1.00', '4.00'])
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
  // 点板块头下钻：只剩那一块，「返回全部」回来。
  await page.locator('.kc-an-treemap-head').first().click()
  await expect(cells).toHaveCount(1)
  await page.getByRole('button', { name: '返回全部' }).click()
  await expect(cells).toHaveCount(2)
  await toGraphite(page)
  await expect(cells).toHaveCount(2)
})

// 时间流中途来新的一条（#443）：模拟盘口异动按时刻放出，2026-09-30（交易日）北京时间 10:20 有四条；拨到 10:41，
// 下一次重取（30 秒一次）后 10:40:30 那条冲高回落出现在最上面、高亮，1.5 秒后高亮撤掉。第一次画出来的四条不高亮。
const changes = { '@call': 'query', args: { dataset: 'cn.changes' } }
const feed = {
  title: 'Feed',
  components: [
    {
      id: 'root',
      component: 'Feed',
      rows: changes,
      timeField: 'time',
      nameField: 'name',
      typeField: 'type',
      valueField: 'changePercent',
    },
  ],
}

test('analysis-views-feed-fresh', async ({ page }) => {
  test.setTimeout(75_000)
  const at = (hhmm: string) => Date.parse(`2026-09-30T${hhmm}:00+08:00`)
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 560,
    height: 360,
    time: at('10:20'),
    settings: { definition: JSON.stringify(feed) },
  })
  const items = page.locator('.kc-an-feed > li')
  await expect(items).toHaveCount(4)
  await expect(page.locator('.kc-an-feed > li.is-new')).toHaveCount(0)
  await setTime(page, at('10:41'))
  // 异动 30 秒重取一次：等它到点（时间固定住，计时照真实时间走）。
  await expect(items).toHaveCount(5, { timeout: 40_000 })
  await expect(items.first()).toHaveClass(/is-new/)
  await expect(items.first()).toContainText('high_dive')
  await expect(page.locator('.kc-an-feed > li.is-new')).toHaveCount(1)
  await expect(page.locator('.kc-an-feed > li.is-new')).toHaveCount(0, { timeout: 5_000 })
})
