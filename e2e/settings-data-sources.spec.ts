// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { openViaService, startService, type Lane, type TestService } from './service-feed-support'

// 设置 › 数据源（#3021）：A 股「财务报表」按能力选源。真的服务进程（开发 / 测试入口，A 股连接器指向本机的假上游，候选里还有模拟行情）、
// 真的设置窗（agents.html?settings=sources）、真的品种详情。走一遍：默认的下拉写「A 股公开数据」、状态写「东方财富 F10」→ 选模拟行情 →
// 品种详情的「财务」取 605990 → 刷新后那一行写「最近一次 … 取到」，假上游的 F10 一次也没被问过。
// 选定的取不到报原因、不回退，由服务的单测证明（routing.test.ts「财务报表」）：假上游的品种表按真实日期出盘后包，车道的时钟对不上，这里认不出内置目录里的票。

let service: TestService | null = null
let fake: FakeAshare | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

/** 车道上的「现在」：2026-10-23（周五）北京时间 15:30。模拟源 605990 的财务报表到这天已有中报（packages/market/src/sim/cn-financials.ts）。 */
const NOW = Date.parse('2026-10-23T07:30:00Z')

async function start(): Promise<{ upstream: FakeAshare; lane: Lane }> {
  const upstream = (fake = await startFakeAshare({ now: () => NOW }))
  service = await startService({ KATANA_ASHARE: JSON.stringify({ endpoints: upstream.endpoints }) })
  return { upstream, lane: await service.lane(NOW) }
}

async function openSettings(page: Page, lane: Lane) {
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
  await page.goto('/agents.html?settings=sources&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  return page.getByRole('table', { name: 'A 股数据源' })
}

/** 品种详情取一次这只票的财务（经 service:ashare，也就是经服务里的能力路由）。 */
async function fetchFinancials(page: Page, lane: Lane, symbol: string) {
  await openViaService(page, () => lane.endpoint, {
    kind: 'symbolDetails',
    symbol,
    width: 720,
    height: 1400,
    connections: ['service:ashare'],
  })
}

// 服务、假上游、两个页面都在这一条里起：2 核机器上开发服务器模式约 25 秒，给到 60 秒。
test.setTimeout(60_000)

test('财务报表选模拟行情：品种详情的财务来自它，那一行写最近一次取到，内置的东方财富 F10 没被问过', async ({
  page,
  context,
}) => {
  const { upstream, lane } = await start()
  const table = await openSettings(page, lane)
  const financials = table.locator('[data-capability="financials"]')
  // 下拉写来源名，状态只补背后的上游。
  await expect(financials).toHaveAttribute('data-effective', 'ashare')
  await expect(financials.getByRole('combobox')).toHaveText('A 股公开数据')
  await expect(financials).toContainText('东方财富 F10')
  await expect(financials).toContainText('还没取过')

  // 品种目录也指到模拟行情：品种详情要在目录里认出这只模拟的 A 股（假上游的品种表里没有它）。
  for (const capability of ['directory', 'financials']) {
    const line = table.locator(`[data-capability="${capability}"]`)
    await line.getByRole('combobox').click()
    await page.getByRole('option', { name: '模拟行情' }).click()
    // 等服务回了改完的矩阵再选下一项（选完整张表会按服务的回答重画）。
    await expect(line).toHaveAttribute('data-effective', 'sim')
    await expect(line.locator('.kc-src-tag')).toHaveText('选定')
  }

  const details = await context.newPage()
  await fetchFinancials(details, lane, '605990.XSHG')
  await expect(details.getByTestId('fin-latest')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(financials.locator('[data-last]')).toHaveAttribute('data-last', 'ok')
  await expect(financials).toContainText('取到')

  // 取的是选定的模拟行情：假上游的财务接口一次也没被问过（选定的取不到时报原因、不回退，由 routing.test.ts 证明）。
  expect(upstream.requests.filter((path) => path.includes('emf10'))).toEqual([])
})

test('读不到能力路由：保留旧表时写失败原因和重试；接口不在时写明，不一直写「正在读」', async ({ page }) => {
  const { lane } = await start()
  let broken = 0
  await page.route('**/ashare/routing', (route) =>
    broken === 0
      ? route.continue()
      : route.fulfill({ status: broken, headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }),
  )
  const table = await openSettings(page, lane)
  const section = page.getByRole('region', { name: 'A 股数据源' })
  await expect(table).toBeVisible()

  broken = 500
  await section.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(section.getByRole('alert')).toContainText('本机服务回了 500')
  await expect(table).toBeVisible()
  broken = 0
  await section.getByRole('button', { name: '重试' }).click()
  await expect(section.getByRole('alert')).toHaveCount(0)

  broken = 404
  await section.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(section.getByRole('alert')).toContainText('本机服务没有 A 股数据源接口')
  await expect(section).not.toContainText('正在读')
  broken = 0
  await section.getByRole('button', { name: '重试' }).click()
  await expect(table).toBeVisible()
})
