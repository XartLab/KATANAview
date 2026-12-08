// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { PAGE_ORIGIN } from './local-service-support'

// 告警对齐 TradingView（#1991）走一遍：在监控的「设置 › 告警与通知渠道」里点「建告警…」，在建告警窗里建一个「指标上穿」告警（我的脚本里的一条输出 上穿 一个数，周期 1 分钟，
// 告警名与消息带占位符，只勾一个渠道），然后由假 OKX 推 K 线让指标越线：服务判定（页面上没有任何判定的代码在跑），
// 勾了的渠道收到占位符替换好的消息、没勾的渠道什么也没收到，日志里出现替换好的告警名。
// 行情来自测试进程里的假 OKX（KATANA_OKX=fake），推什么价由测试定，不依赖外网，也不用模拟行情的随机价。

test.describe.configure({ mode: 'serial' })

let okx: FakeOkx | null = null
let service: ChildProcess | null = null
let dir = ''
const receivers: Server[] = []

async function startAll(): Promise<Handoff> {
  okx = await startFakeOkx()
  dir = join(tmpdir(), `katana-e2e-tv-alerts-${randomUUID()}`)
  await mkdir(join(dir, 'data'), { recursive: true, mode: 0o700 })
  const handoffFile = join(dir, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_DATA_DIR: join(dir, 'data'),
        // 合并窗口缩短（正式是 10 秒，见 alerts/router.ts），只在开发 / 测试入口读。
        KATANA_GROUP_WAIT_MS: '300',
        KATANA_OKX: 'fake',
        KATANA_OKX_FAKE_URL: okx.url,
        KATANA_OKX_FAKE_WS: okx.wsUrl,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_MACRO: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(handoffFile)
  if (!handoff) throw new Error('服务没写交接文件')
  return handoff
}

test.afterEach(async () => {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
  await okx?.close()
  okx = null
  for (const server of receivers.splice(0)) server.close()
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

async function open(page: Page, handoff: Handoff) {
  await page.addInitScript((endpoint) => {
    const discover = () => Promise.resolve(endpoint)
    Object.assign(window, {
      katanaDiscover: discover,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
    })
  }, handoff)
  await page.goto('/panel.html?kind=runCenter&linked=off')
  await page.waitForFunction(() => window.panelHarness !== undefined)
  await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
}

async function api(page: Page, handoff: Handoff, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ({ url, token, method, path, body }) => {
      const reply = await fetch(`${url}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: reply.status, body: (await reply.json().catch(() => null)) as unknown }
    },
    { ...handoff, method, path, body },
  )
}

async function receiver() {
  const bodies: string[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      bodies.push(Buffer.concat(chunks).toString('utf8'))
      response.writeHead(200).end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  receivers.push(server)
  return { bodies, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook` }
}

/** 我的脚本：一条输出「收盘线」= 收盘价 × 参数（默认 1）。 */
const SCRIPT = JSON.stringify({
  title: '收盘线',
  overlay: true,
  inputs: [{ key: 'mult', title: 'Mult', type: 'float', default: 1, min: 0.1, max: 10, step: 0.1 }],
  outputs: [{ title: 'Close', kind: 'line', color: '#2962ff' }],
  source:
    'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { out(0, close * input(0)) }',
})

const monitor = (page: Page) => page.getByRole('region', { name: '监控', exact: true })
// 告警与通知渠道的设置开在监控里「设置」按钮打开的对话框里（#2355）；建告警窗又开在它上面。
const settings = (page: Page) => page.getByRole('dialog', { name: '告警与通知渠道' })

async function choose(page: Page, scope: ReturnType<Page['getByRole']>, label: string, option: string) {
  await scope.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test('建一个「指标上穿」告警：推 K 线越线，服务判定，勾了的渠道收到替换好占位符的消息，日志出现', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handoff = await startAll()
  await open(page, handoff)
  const picked = await receiver()
  const other = await receiver()
  for (const [name, url] of [
    ['甲渠道', picked.url],
    ['乙渠道', other.url],
  ] as const)
    expect((await api(page, handoff, 'POST', '/monitor/destinations', { name, url, preset: 'json' })).status).toBe(200)
  await page.evaluate((script) => window.panelHarness.saveScript('收盘线', script), SCRIPT)
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.scripts().map((item) => item.name)))
    .toEqual(['收盘线'])
  await monitor(page).getByRole('button', { name: '设置', exact: true }).click()
  await expect(settings(page).getByRole('group', { name: '通知渠道' })).toContainText('乙渠道', { timeout: 15_000 })

  // 建告警窗：品种 → 条件（收盘线 上穿 1500）→ 周期 → 触发 → 名字与消息 → 只勾一个渠道。
  await settings(page).getByRole('button', { name: '建告警…' }).click()
  const dialog = page.getByRole('dialog', { name: '建告警' })
  await dialog.getByRole('textbox', { name: '告警品种' }).fill('BTCUSDT.OKX')
  await choose(page, dialog, '条件左边', '收盘线 · Close')
  await choose(page, dialog, '运算', '上穿')
  await dialog.getByRole('textbox', { name: '值', exact: true }).fill('1500')
  await choose(page, dialog, '告警周期', 'M1')
  await choose(page, dialog, '触发', '每次')
  await dialog.getByRole('textbox', { name: '告警名' }).fill('{{ticker}} 收盘线上穿')
  await dialog
    .getByRole('textbox', { name: '消息' })
    .fill('{{ticker}}@{{exchange}} 线={{plot_0}} 收={{close}} 周期={{interval}}')
  await dialog.getByRole('checkbox', { name: '甲渠道' }).click()
  // 脚本在页面的 Worker 里编译好才能建；编译要先下载编译器，按钮按下去以后等对话框关上。
  await expect(async () => {
    await dialog.getByRole('button', { name: '建立' }).click()
    await expect(dialog).toBeHidden({ timeout: 2000 })
  }).toPass({ timeout: 60_000 })

  const list = settings(page).getByRole('list', { name: '提醒列表' })
  await expect(list).toContainText('{{ticker}} 收盘线上穿')
  const view = (await api(page, handoff, 'GET', '/monitor')).body as {
    alerts: { prices: { alerts: { interval?: string; to?: string[]; subject?: { kind: string } }[] } }
  }
  expect(view.alerts.prices.alerts[0]).toMatchObject({ interval: 'M1', subject: { kind: 'plot' } })

  // 服务订上了 1 分钟 K 线才推（假 OKX 记着订阅）；先推一根在线下，再推下一根越过 1500。
  await expect
    .poll(() => okx!.subscriptions.some((item) => item.channel === 'candle1m' && item.instId === 'BTC-USDT'), {
      timeout: 20_000,
    })
    .toBe(true)
  const minute = Math.floor(Date.now() / 60_000) * 60_000
  const candle = (time: number, close: number) => [
    String(time),
    String(close),
    String(close),
    String(close),
    String(close),
    '1',
    '1',
    '1',
    '0',
  ]
  okx!.push('candle1m', 'BTC-USDT', { data: [candle(minute, 1400)] })
  okx!.push('candle1m', 'BTC-USDT', { data: [candle(minute + 60_000, 1600)] })

  await expect.poll(() => picked.bodies.length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect(picked.bodies.join('\n')).toContain('BTCUSDT@OKX 线=1600 收=1600 周期=M1')
  expect(other.bodies).toEqual([])

  const prices = settings(page).getByRole('group', { name: '价格提醒' })
  await prices.getByRole('button', { name: '日志', exact: true }).click()
  const log = prices.getByRole('group', { name: '触发日志' })
  await expect(log).toContainText('BTCUSDT 收盘线上穿', { timeout: 15_000 })
  await expect(log).toContainText('甲渠道')
  await expect(log).not.toContainText('乙渠道')
  expect(errors).toEqual([])
})
