// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { mainAshareUniverse } from '../packages/service/src/dev/sim-source.ts'
import { SIM_INSTRUMENTS, simBars } from '../packages/market/src/sim/index.ts'
import { openViaService, startService, type Lane, type TestService } from './service-feed-support'

// A 股数据源按能力路由（#1614，规格 #1613）的浏览器测试：真的服务进程（开发 / 测试入口，A 股连接器指向本机的假上游，候选里除了内置的还有模拟行情）、
// 真的连接窗（agents.html）、真的图。走一遍「在「A 股数据源」里把品种目录、日K、实时行情指到模拟行情 → 能力行指着模拟行情、带「选定」→ 打开模拟的 A 股品种，
// 图上的日线是模拟行情的」。假上游没有这只品种、也没被问过：不是内置的数据冒充的。每条用例自己起服务与假上游，在两种缩放里都跑。

test.describe.configure({ mode: 'serial' })

let service: TestService | null = null
let fake: FakeAshare | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

/** 模拟的沪主板 605990；假上游的品种表里没有它。ref 是「代码.场所」，模拟行情和 A 股公开数据用同一套。 */
const SYMBOL = '605990.XSHG'
const instrument = SIM_INSTRUMENTS.find((item) => item.code === '605990' && item.venue === 'XSHG')!
/** 车道上的「现在」：2026-10-23（周五）北京时间 15:30，当天已收盘。 */
const NOW = Date.parse('2026-10-23T07:30:00Z')

async function start(): Promise<{ upstream: FakeAshare; lane: Lane }> {
  const upstream = (fake = await startFakeAshare({ now: () => NOW }))
  service = await startService({ KATANA_ASHARE: JSON.stringify({ endpoints: upstream.endpoints }) })
  return { upstream, lane: await service.lane(NOW) }
}

/** 打开连接窗（找服务的桥交出这条车道的地址）。 */
async function openConnections(page: Page, lane: Lane) {
  await page.addInitScript(
    (endpoint) => {
      Object.assign(window, {
        katanaDesktop: {
          service: () => Promise.resolve(endpoint),
          onServiceChanged: () => () => {},
          setAppearance: () => {},
        },
      })
    },
    { url: lane.endpoint.url, token: lane.endpoint.token },
  )
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  return page.getByRole('table', { name: 'A 股数据源' })
}

const row = (table: ReturnType<Page['getByRole']>, name: string) =>
  table.getByRole('row').filter({ has: table.page().locator('b', { hasText: new RegExp(`^${name}$`) }) })

async function choose(page: Page, table: ReturnType<Page['getByRole']>, capability: string, option: string) {
  await table.getByRole('combobox', { name: `${capability} 的数据源` }).click()
  await page.getByRole('option', { name: option }).click()
}

const bars = (page: Page) =>
  page.evaluate(
    () =>
      window.panelHarness
        .chart()
        ?.mainSeries()
        .bars()
        .map((bar) => ({ time: bar.time, close: bar.close })) ?? [],
  )

test('把品种目录、日K、实时行情指到模拟行情：能力行指着模拟行情、带「选定」，图上的日线是模拟行情的，内置的上游没被问过这只品种', async ({
  page,
  context,
}) => {
  const { upstream, lane } = await start()
  const table = await openConnections(page, lane)
  // 默认：六项都是内置的；五档内置的也有（腾讯行情快照里的五档，#2768）。
  await expect(row(table, '日K')).toHaveAttribute('data-effective', 'ashare')
  await expect(row(table, '分钟K')).toHaveAttribute('data-effective', 'ashare')
  await expect(row(table, '五档盘口')).toHaveAttribute('data-effective', 'ashare')
  await expect(row(table, '五档盘口')).not.toContainText('取不到')

  await choose(page, table, '品种目录', '模拟行情')
  await choose(page, table, '日K', '模拟行情')
  await choose(page, table, '实时行情', '模拟行情')
  await expect(row(table, '日K')).toHaveAttribute('data-effective', 'sim')
  await expect(row(table, '品种目录')).toHaveAttribute('data-effective', 'sim')
  // 别的能力没动。
  await expect(row(table, '分钟K')).toHaveAttribute('data-effective', 'ashare')
  await expect(row(table, '实时行情')).toHaveAttribute('data-effective', 'sim')
  await expect(row(table, '复权因子')).toHaveAttribute('data-effective', 'ashare')

  // 服务那边的能力声明（连接窗之外的各处看到的）也写了：note 里有「日K ← 模拟行情」。
  const note = await page.evaluate(() => {
    type Message = { message: string; values?: Record<string, string | number | Message> }
    // 消息描述符展开成中文源文（占位符换成值，里层的消息也展开）。
    const expand = (text: string | Message | undefined): string =>
      typeof text === 'string' || text === undefined
        ? (text ?? '')
        : text.message.replace(/\{(\w+)\}/g, (whole, name: string) => {
            const value = text.values?.[name]
            return value === undefined ? whole : typeof value === 'object' ? expand(value) : String(value)
          })
    return expand(window.agentsHarness.serviceSources.infos().find((item) => item.id === 'ashare')?.note as Message)
  })
  expect(note).toContain('日K ← 模拟行情')
  expect(note).toContain('实时行情 ← 模拟行情')
  expect(note).not.toContain('分钟K ←')

  // 图表也会请求买卖盘。五档是独立路由，先确认切换实时行情未影响它，再切走五档。
  await expect(row(table, '五档盘口')).toHaveAttribute('data-effective', 'ashare')
  await choose(page, table, '五档盘口', '模拟行情')
  await expect(row(table, '五档盘口')).toHaveAttribute('data-effective', 'sim')

  // 打开这只模拟的 A 股的日线：每一根都是模拟行情的价（测试自己从模拟市场算），假上游一次也没被问过它。
  const chart = await context.newPage()
  await openViaService(chart, () => lane.endpoint, {
    kind: 'chart',
    symbol: SYMBOL,
    settings: { timeframe: 'D' },
    connections: ['service:ashare'],
  })
  await chart.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 5, undefined, {
    timeout: 20_000,
  })
  const shown = await bars(chart)
  // 按服务启动时的模拟市场选夹具，独立取同一时钟下的原始日线，逐根核对图表路由结果。
  const universe = mainAshareUniverse()
  const sampled = universe?.has(SYMBOL)
    ? await universe
        .feed({ now: () => NOW })
        .getBars({ symbol: SYMBOL, interval: 'D', limit: shown.length, signal: new AbortController().signal })
    : simBars(instrument, 'D', { limit: shown.length, now: NOW })
  const expected = sampled.map((bar) => ({
    time: bar.time,
    close: bar.close,
  }))
  expect(shown).toEqual(expected)
  expect(shown.at(-1)!.close).toBeGreaterThan(5)
  expect(upstream.requests.filter((path) => path.includes('605990'))).toEqual([])
})

test('下拉里只列声明了这项能力的源：五档内置与模拟行情都能选，选走再恢复默认回到内置', async ({ page }) => {
  const { lane } = await start()
  const table = await openConnections(page, lane)
  await table.getByRole('combobox', { name: '日K 的数据源' }).click()
  // 本地通达信（#2173）也声明了日K：没填 vipdoc 路径时列出来但灰着、写明原因（同 tdx-local.spec.ts）。
  await expect(page.getByRole('option')).toHaveText([
    'A 股公开数据',
    '模拟行情',
    '本地通达信（还没有填通达信的 vipdoc 路径）',
    '本机日线（本机还没有存下日线）',
  ])
  await expect(page.getByRole('option', { name: /本地通达信/ })).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')
  await table.getByRole('combobox', { name: '五档盘口 的数据源' }).click()
  await expect(page.getByRole('option', { name: 'A 股公开数据' })).not.toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByRole('option', { name: '模拟行情' })).not.toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('option', { name: '模拟行情' }).click()
  await expect(row(table, '五档盘口')).toHaveAttribute('data-effective', 'sim')
  await expect(row(table, '五档盘口').locator('[data-usable]')).toHaveAttribute('data-usable', 'true')
  // 恢复默认：回到内置的五档（#2768 起内置也有），能用。
  await choose(page, table, '五档盘口', 'A 股公开数据')
  await expect(row(table, '五档盘口')).toHaveAttribute('data-effective', 'ashare')
  await expect(row(table, '五档盘口').locator('[data-usable]')).toHaveAttribute('data-usable', 'true')
})
