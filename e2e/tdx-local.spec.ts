// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { dayRecord, minuteRecord, writeRecords } from '../packages/service/src/exchanges/tdx-local/test-support.ts'
import { openViaService } from './service-feed-support'
import { PAGE_ORIGIN } from './local-service-support'

// 本地通达信连接（#1616，规格 #1613）的浏览器测试：真的服务进程（数据目录给了，路径落盘；A 股公开数据指向本机的假上游）、真的连接窗、真的图。
// 样本 vipdoc 是按 32 字节记录的格式手写出来的（packages/service/src/exchanges/tdx-local/test-support.ts），不是真实行情文件：
// 这里证明整条路（界面填路径 → 服务校验并存 → 在「A 股数据源」里把日K、分钟K 指过来 → 图读到文件里的 K 线）通，真的通达信文件要在装了通达信的电脑上验。
// 每条用例自己起服务（各自一个交接文件），只在 dpr-1 里跑一遍。

test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 1000, height: 760 } })

let service: ChildProcess | null = null
let fake: FakeAshare | null = null
let handoffFile = ''
let work = ''

const CLOSES = [1705, 1715, 1698, 1690, 1725, 1735]
const DAYS = [20241008, 20241009, 20241010, 20241011, 20241014, 20241015]

/** 样本：贵州茅台 600519 的六根日线、2024-10-15 开盘后的 6 根 5 分钟和 3 根 1 分钟。 */
async function makeVipdoc(): Promise<string> {
  const vipdoc = join(work, 'tdx', 'vipdoc')
  await writeRecords(
    vipdoc,
    'sh/lday/sh600519.day',
    DAYS.map((date, at) =>
      dayRecord(
        date,
        [CLOSES[at]! * 100 - 500, CLOSES[at]! * 100 + 800, CLOSES[at]! * 100 - 900, CLOSES[at]! * 100],
        1.5e8,
        100 * (at + 1),
      ),
    ),
  )
  await writeRecords(vipdoc, 'sz/lday/sz000001.day', [dayRecord(20241015, [1110, 1160, 1105, 1150], 4e8, 600)])
  await writeRecords(
    vipdoc,
    'sh/fzline/sh600519.lc5',
    ['09:35', '09:40', '09:45', '09:50', '09:55', '10:00'].map((end, at) =>
      minuteRecord('2024-10-15', end, [1725 + at, 1727 + at, 1724 + at, 1726 + at], 1, 10 * (at + 1)),
    ),
  )
  await writeRecords(
    vipdoc,
    'sh/minline/sh600519.lc1',
    ['09:31', '09:32', '09:33'].map((end, at) =>
      minuteRecord('2024-10-15', end, [1725 + at, 1726 + at, 1724 + at, 1725 + at], 1, at + 1),
    ),
  )
  return vipdoc
}

async function startAll(): Promise<{ handoff: Handoff; vipdoc: string }> {
  work = await mkdtemp(join(tmpdir(), 'katana-e2e-tdx-'))
  // A 股公开数据连假上游（不碰外网）：它也有 600519，但价格与样本文件不同，图上的值对得上样本就证明读的是本地文件。
  fake = await startFakeAshare({ now: () => Date.now() })
  const vipdoc = await makeVipdoc()
  await mkdir(join(work, 'data'), { recursive: true })
  handoffFile = join(work, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_DATA_DIR: join(work, 'data'),
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: JSON.stringify({ endpoints: fake.endpoints }),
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
  return { handoff, vipdoc }
}

test.afterEach(async () => {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
  await fake?.close()
  fake = null
  if (work) await rm(work, { recursive: true, force: true })
  work = ''
})

const form = (page: Page) => page.getByRole('form', { name: '添加连接' })
const bars = (page: Page) =>
  page.evaluate(
    () =>
      window.panelHarness
        .chart()
        ?.mainSeries()
        .bars()
        .map((bar) => ({ time: bar.time, open: bar.open, close: bar.close, volume: bar.volume })) ?? [],
  )
const loaded = (page: Page) =>
  page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
const state = async (handoff: Handoff) =>
  (await fetch(`${handoff.url}/tdx-local`, {
    headers: { Authorization: `Bearer ${handoff.token}`, Origin: PAGE_ORIGIN },
  }).then((reply) => reply.json())) as { path: string | null; state: string }
const utc = (text: string) => Date.parse(`${text}Z`)

test('「A 股数据」的菜单里用本机通达信：填错看到原因、填对就用上、设置里读回路径、不用时服务里的路径一起删', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 没有 OKX 的服务没有 /connections 接口，列表轮询它会得到 404：这是已有的行为，不算页面出错
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  const { handoff, vipdoc } = await startAll()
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
    { url: handoff.url, token: handoff.token },
  )
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  // 全新的本机服务自带三行行情：下面只看 A 股那一行。
  const row = page.locator('.kc-conn').getByRole('listitem', { name: 'A 股数据', exact: true })
  const menu = async (item: string) => {
    await row.getByRole('button', { name: 'A 股数据 的更多操作' }).click()
    await page.getByRole('menuitem', { name: item }).click()
  }

  // A 股只有「A 股数据」一行（2026-12-30 用户定），本机通达信从它的菜单里接；这台机器上没找到默认文件夹，就让人填。
  await menu('指定本机通达信…')
  // 读本机文件夹：有路径框，没有密钥框也没有环境；路径没填「连接」是灰的。
  await expect(form(page).getByLabel('vipdoc 路径')).toBeVisible()
  await expect(form(page).getByLabel('API Key', { exact: true })).toHaveCount(0)
  await expect(form(page).getByText('环境', { exact: true })).toHaveCount(0)
  const save = form(page).getByRole('button', { name: '连接', exact: true })
  await expect(save).toBeDisabled()

  // 路径不存在 / 不像 vipdoc：服务的原因写在表单里，列表没有多一行，服务里什么也没存。
  await form(page).getByLabel('vipdoc 路径').fill(join(work, 'nope'))
  await save.click()
  await expect(form(page).getByRole('alert')).toContainText('这个路径不存在')
  await form(page).getByLabel('vipdoc 路径').fill(work)
  await save.click()
  await expect(form(page).getByRole('alert')).toContainText('不像是通达信的 vipdoc')
  expect(await state(handoff)).toEqual({ path: null, state: 'not_configured' })

  // 填对（通达信安装目录也行，服务往里走一层 vipdoc）：存好，列表多一行，添加即连接（同 main 上别的提供方），行情灯变绿。
  await form(page).getByLabel('vipdoc 路径').fill(join(work, 'tdx'))
  await save.click()
  await expect(form(page)).toHaveCount(0)
  expect(await state(handoff)).toEqual({ path: vipdoc, state: 'ready', origin: 'user', through: '2024-10-15' })
  // 还是一行，不多出一行「本地通达信」。
  await expect(page.locator('.kc-conn').getByRole('listitem', { name: /通达信/ })).toHaveCount(0)

  // 设置：路径框里是服务现在的路径。
  await menu('本机通达信设置…')
  await expect(page.getByRole('form').getByLabel('vipdoc 路径')).toHaveValue(vipdoc)
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByRole('form')).toHaveCount(0)

  // 不用了：先问一句，确认前路径还在；确认后服务里的路径也删了。
  await menu('不用本机通达信')
  await expect(page.getByText('通达信的文件不会动')).toBeVisible()
  expect((await state(handoff)).state).toBe('ready')
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect.poll(() => state(handoff)).toEqual({ path: null, state: 'not_configured' })
  expect(errors).toEqual([])
})

const routing = (page: Page) => page.getByRole('table', { name: 'A 股数据源' })
async function choose(page: Page, capability: string, option: string) {
  await routing(page)
    .getByRole('combobox', { name: `${capability} 的数据源` })
    .click()
  await page.getByRole('option', { name: option }).click()
}

test('「A 股数据源」里把日K、分钟K 指到本地通达信：没填路径时它灰着写原因；指过来以后图读到文件里的 K 线，值是样本文件手算的', async ({
  page,
}) => {
  // 这一条开四个页面（设置窗加三张图），开发服务器上冷启动慢：给 90 秒。
  test.setTimeout(90_000)
  const { handoff, vipdoc } = await startAll()
  const endpoint = { url: handoff.url, token: handoff.token }
  await page.addInitScript((given) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve(given),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, endpoint)
  await page.goto('/agents.html?settings=sources&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)

  // 没填路径：下拉里有本地通达信，但灰着，写明原因；选不上。
  await routing(page).getByRole('combobox', { name: '日K 的数据源' }).click()
  const grey = page.getByRole('option', { name: /本地通达信/ })
  await expect(grey).toContainText('还没有填通达信的 vipdoc 路径')
  await expect(grey).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')

  // 配上路径（界面做的就是这一次 PUT），重开设置窗让下拉读到新状态。
  const put = await fetch(`${handoff.url}/tdx-local`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${handoff.token}`, Origin: PAGE_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: vipdoc }),
  })
  expect(put.status).toBe(200)
  await page.reload()
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  await choose(page, '日K', '本地通达信')
  await expect(routing(page).locator('[data-capability="bars.daily"]')).toHaveAttribute('data-effective', 'tdx-local')
  await choose(page, '分钟K', '本地通达信')
  await expect(routing(page).locator('[data-capability="bars.minute"]')).toHaveAttribute('data-effective', 'tdx-local')
  // 实时行情本地通达信给不了：下拉里没有它。
  await routing(page).getByRole('combobox', { name: '实时行情 的数据源' }).click()
  await expect(page.getByRole('option', { name: /本地通达信/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const requestsBefore = fake!.requests.length
  const open = async (timeframe: string) => {
    const chart = await page.context().newPage()
    await openViaService(chart, () => endpoint, {
      kind: 'chart',
      symbol: '600519.XSHG',
      settings: { timeframe },
      connections: ['service:ashare'],
    })
    await loaded(chart)
    return chart
  }

  const daily = await open('D')
  const shown = await bars(daily)
  expect(shown.map((bar) => bar.time)).toEqual(
    DAYS.map((date) => utc(`${String(date).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')}T00:00:00`)),
  )
  expect(shown.map((bar) => bar.close)).toEqual(CLOSES)
  expect(shown.map((bar) => bar.open)).toEqual(CLOSES.map((close) => close - 5))
  expect(shown.map((bar) => bar.volume)).toEqual([100, 200, 300, 400, 500, 600])

  const five = await open('M5')
  const minutes = await bars(five)
  expect(minutes).toHaveLength(6)
  expect(minutes[0]).toEqual({ time: utc('2024-10-15T01:30:00'), open: 1725, close: 1726, volume: 10 })
  expect(minutes[5]).toEqual({ time: utc('2024-10-15T01:55:00'), open: 1730, close: 1731, volume: 60 })

  const one = await page.context().newPage()
  await openViaService(one, () => endpoint, {
    kind: 'chart',
    symbol: '600519.XSHG',
    settings: { timeframe: 'M1' },
    connections: ['service:ashare'],
  })
  await loaded(one)
  expect((await bars(one)).map((bar) => [bar.time, bar.close])).toEqual([
    [utc('2024-10-15T01:30:00'), 1725],
    [utc('2024-10-15T01:31:00'), 1726],
    [utc('2024-10-15T01:32:00'), 1727],
  ])
  // K 线没有向 A 股公开数据的上游（腾讯、东方财富）要过。
  expect(fake!.requests.slice(requestsBefore).filter((path) => /^\/(tencent|eastmoney)/.test(path))).toEqual([])
})
