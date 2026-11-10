// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { createFakeBinance, type FakeBinance } from '../packages/service/src/dev/fake-binance.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { startServiceFor, type TestService } from './service-feed-support'
import { FIXED_TIME } from './support'

// 自定义 API 是连接列表里的一行（#1658，规格 #1648 实现决定 1）：整个应用，真的服务进程 + 本机的假币安与假上游，真的连接窗（顶栏药丸 → 管理连接）。
// 断言用户看到的：行的提供方 / 环境牌 / 三盏灯（行情随试取结果变，账户与能否下单是「不适用」）、顶栏药丸的连接数与最差状态、
// 列表下没有单独的一块、服务里已有的源在列表里补成一行、删除连配置一起删。

// 整个应用冷启动加起服务、假币安、假上游，默认 30 秒在慢机器上不够。
test.beforeEach(() => test.setTimeout(120_000))
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const FIXTURES = join(process.cwd(), 'packages/service/src/exchanges/binance/fixtures')
const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as Record<string, any>

let service: TestService | null = null
let upstream: Server | null = null
let binance: FakeBinance | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await binance?.close()
  binance = null
  await new Promise((resolve) => (upstream ? upstream.close(resolve) : resolve(null)))
  upstream = null
})

async function startUpstream() {
  const state = { failing: false }
  const server = createServer((_request, response) => {
    response.writeHead(state.failing ? 500 : 200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(state.failing ? { error: 'boom' } : { data: [{ code: '000001.SH', pct: 0.5 }] }))
  })
  upstream = server
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { state, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/indices` }
}

const config = (url: string) => `id: my-indices
name: Indices
auth: { type: none }
datasets:
  cn.indices:
    url: ${url}
    response_path: data
    field_map: { code: symbol, pct: changePercent }
    formats: { symbol: suffix, changePercent: percent }
    rpm: 6000
`

const dialog = (page: Page) => page.getByRole('dialog', { name: '连接管理' })
const rows = (page: Page) => dialog(page).locator('ul.kc-conn-rows > li')
const indices = (page: Page) => dialog(page).getByRole('listitem', { name: 'Indices', exact: true })
const pill = (page: Page) => page.locator('.kc-status-feeds')
const lamp = (row: ReturnType<typeof rows>, name: string, text: string) =>
  row.getByRole('img', { name: `${name}：${text}`, exact: true })

/** 币安公开行情指向本机的假币安（品种目录正常），列表里原有的一行是已连接的，药丸的数字才对得上。 */
async function start() {
  const exchange = (binance = await createFakeBinance())
  const spot = fixture('spot-rest.json')
  const futures = fixture('futures-rest.json')
  exchange.on('spot', '/api/v3/exchangeInfo', { body: spot.spot_exchangeInfo_BTCUSDT })
  exchange.on('perp', '/fapi/v1/exchangeInfo', { body: futures.fut_exchangeInfo_BTCUSDT })
  exchange.on('spot', '/api/v3/ticker/24hr', { body: [spot.spot_ticker24hr] })
  exchange.on('perp', '/fapi/v1/ticker/24hr', { body: [futures.fut_ticker24hr] })
  service = await startServiceFor(APP_ORIGIN, { KATANA_BINANCE: JSON.stringify({ endpoints: exchange.endpoints }) })
  return service
}

async function open(page: Page, svc: TestService) {
  const lane = await svc.lane(FIXED_TIME)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await openApp(page)
}

async function openWindow(page: Page) {
  await pill(page).click()
  await expect(dialog(page)).toBeVisible()
}

test('存一个自定义数据源 → 列表多一行、三盏灯、药丸连接数加一 → 连接 → 灯随试取结果变 → 设置 → 删除连配置一起删', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const fake = await startUpstream()
  await start()
  await open(page, service!)
  await expect(pill(page)).toHaveAttribute('aria-label', '1 个连接 · 全部已连接', { timeout: 20_000 })
  await openWindow(page)
  await expect(rows(page)).toHaveCount(1)

  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await dialog(page).getByRole('button', { name: '自定义 API…', exact: true }).click()
  const form = dialog(page).getByRole('region', { name: '添加连接' })
  await form.getByLabel('配置（YAML）').fill(config(fake.url))
  // 保存 = 试取 + 存 + 连上：上游不通时试取不过，不存，原因写在表单里，列表没有多一行。
  fake.state.failing = true
  await form.getByRole('button', { name: '保存' }).click()
  await expect(form.getByRole('alert')).toContainText('上游没取到')
  await expect(rows(page)).toHaveCount(1)
  fake.state.failing = false
  await form.getByRole('button', { name: '保存' }).click()

  // 列表里多一行，提供方是「自定义 API」，环境牌是「数据」；存好就连上了，账户与能否下单是「不适用」。
  await expect(rows(page)).toHaveCount(2)
  const row = indices(page)
  await expect(row).toBeVisible()
  await expect(row).toContainText('自定义 API')
  await expect(row.locator('.kc-conn-env')).toHaveText('数据')
  await expect(lamp(row, '行情', '已连接')).toBeVisible()
  await expect(lamp(row, '账户', '不适用')).toBeVisible()
  await expect(lamp(row, '能否下单', '不适用')).toBeVisible()
  await expect(row.getByRole('checkbox', { name: '自动连接' })).toBeChecked()
  // 不再有列表下面单独的一块。
  await expect(dialog(page).getByRole('list', { name: '自定义 API' })).toHaveCount(0)
  await expect(dialog(page).getByRole('region', { name: '自定义 API' })).toHaveCount(0)
  // 药丸数进了这个连接：原来 1 个，现在 2 个，都连着。
  await expect(pill(page)).toHaveAttribute('aria-label', '2 个连接 · 全部已连接')

  // 上游坏了：点测试，行里写没通过，行情灯变红，药丸说 1 个出错；账户与能否下单仍是不适用。
  fake.state.failing = true
  await row.getByRole('button', { name: '测试 Indices' }).click()
  await expect(row.getByRole('alert').filter({ hasText: '测试没通过' })).toBeVisible()
  await expect(lamp(row, '行情', '出错')).toBeVisible()
  await expect(lamp(row, '账户', '不适用')).toBeVisible()
  await expect(pill(page)).toHaveAttribute('aria-label', '2 个连接 · 1 个出错')

  // 上游好了：测试通过（带时刻和行数），灯回绿。
  fake.state.failing = false
  await row.getByRole('button', { name: '测试 Indices' }).click()
  const passed = row.getByRole('status').filter({ hasText: '测试通过' })
  await expect(passed).toContainText(/\d{1,2}:\d{2}:\d{2}/)
  await expect(passed).toContainText('取到 1 行')
  await expect(lamp(row, '行情', '已连接')).toBeVisible()

  // 设置：打开的是数据源的编辑器（配置在框里），能导出配置；取消收起。
  await row.getByRole('button', { name: '设置 Indices' }).click()
  const editor = row.getByRole('region', { name: '改数据源 Indices' })
  await expect(editor.getByLabel('配置（YAML）')).toHaveValue(/id: my-indices/)
  await expect(editor.getByRole('button', { name: '导出配置' })).toBeVisible()
  await editor.getByRole('button', { name: '取消' }).click()
  await expect(editor).toHaveCount(0)

  // 断开：灯灰，药丸跟着变；重载页面前服务里的配置还在。
  await row.getByRole('button', { name: '断开 Indices' }).click()
  await expect(lamp(row, '行情', '已断开（手动）')).toBeVisible()
  await expect(pill(page)).toHaveAttribute('aria-label', '2 个连接 · 1 个未连接')

  // 再连上：灯回绿。
  await row.getByRole('button', { name: '连接 Indices' }).click()
  await expect(lamp(row, '行情', '已连接')).toBeVisible()
  await expect(pill(page)).toHaveAttribute('aria-label', '2 个连接 · 全部已连接')

  // 删除：连配置一起删；服务的清单空了，药丸回到只说本机服务。
  await row.getByRole('button', { name: '删除 Indices' }).click()
  await row.getByRole('button', { name: '确认删除' }).click()
  await expect(rows(page)).toHaveCount(1)
  const listed = await page.evaluate(async (endpoint) => {
    const reply = await fetch(`${endpoint.url}/data-sources`, {
      headers: { Authorization: `Bearer ${endpoint.token}` },
    })
    return (await reply.json()) as unknown[]
  }, service!.main())
  expect(listed).toEqual([])
  await expect(pill(page)).toHaveAttribute('aria-label', '1 个连接 · 全部已连接')
  expect(errors).toEqual([])
})

test('服务里已经存着的自定义数据源：打开连接窗就在列表里（按它的自动连接连上），不用再添加一遍', async ({ page }) => {
  const fake = await startUpstream()
  await start()
  const { url, token } = service!.main()
  const created = await fetch(`${url}/data-sources`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Origin: APP_ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ text: config(fake.url) }),
  })
  expect(created.status).toBe(200)
  await open(page, service!)
  await expect(pill(page)).toHaveAttribute('aria-label', '2 个连接 · 全部已连接', { timeout: 20_000 })
  await openWindow(page)
  await expect(lamp(indices(page), '行情', '已连接')).toBeVisible()
})
