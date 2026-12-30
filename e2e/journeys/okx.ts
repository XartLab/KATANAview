// SPDX-License-Identifier: AGPL-3.0-only
// 流程测试（#814）里要交易所账户的流程（J06、J07）共用：一个真的服务进程（KATANA_OKX=fake、带数据目录，台账落盘）连测试进程里的假 OKX，
// 整个应用连这个服务；行情是服务里的模拟行情加假 OKX 的永续。假 OKX 只证明我们按这套格式发、按这套格式读，真 OKX 要本机用模拟盘密钥实测。
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test as base, type Page } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../../packages/service/src/handoff.ts'
import { APP_ORIGIN } from '../local-service-support'
import { openApp, runCommand } from '../enter-app'
import { addPanel, chart, chartBar } from './app'
import { addSimFeed, closeConnections, openConnections } from './agent-kit'

export type OkxRig = {
  fake: FakeOkx
  /** 服务的地址与 token。 */
  handoff: Handoff
  /** 服务的数据目录（本地仓库、台账、设置都在里面）。 */
  dataDir: string
  /** 杀掉服务进程（台账在磁盘上，再 start 一次是重启）。 */
  stopService(): Promise<void>
  startService(): Promise<Handoff>
  /** 停掉服务、改数据目录里的东西、再起；之后打开的页面连新的那个。 */
  restart(prepare: () => Promise<void>): Promise<void>
}

/** 之后打开的页面连这个服务（重启过的要再指一次：地址与 token 换了）。 */
const pointAt = (page: Page, handoff: Handoff) =>
  page.addInitScript(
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

/** 一条流程一套：测试进程里的假 OKX（密钥带交易权限）+ 一个服务进程；用完关掉、删数据目录。 */
export const test = base.extend<{ rig: OkxRig; engineUrl: string; recordTrades: boolean; multiMarket: boolean }>({
  /** 外部引擎桥的地址。默认不连：不写的话服务会去连本机默认端口，碰到开发机上真的引擎。 */
  engineUrl: ['off', { option: true }],
  /** 服务把假 OKX 的公开逐笔存进本机（默认不存）。 */
  recordTrades: [false, { option: true }],
  /** 在同一隔离服务挂接币安样本与沪深北模拟品种。 */
  multiMarket: [false, { option: true }],
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 1200 },
  actionTimeout: 30_000,
  rig: async ({ page, engineUrl, recordTrades, multiMarket }, use) => {
    const binance = multiMarket
      ? await (await import('../../packages/service/src/dev/binance-test-support')).sampleExchange()
      : null
    const fake = await startFakeOkx()
    fake.account.setConfig({ perm: 'read_only,trade' })
    const dir = join(tmpdir(), `katana-e2e-journey-${randomUUID()}`)
    await mkdir(dir, { mode: 0o700 })
    await mkdir(join(dir, 'data'))
    let service: ChildProcess | null = null
    let logs = ''
    const stopService = async () => {
      const running = service
      service = null
      if (running && running.exitCode === null) {
        const exited = new Promise((resolve) => running.once('exit', resolve))
        running.kill('SIGKILL')
        await exited
      }
    }
    const startService = async () => {
      const spawned = spawn(
        process.execPath,
        ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
        {
          env: {
            ...process.env,
            KATANA_SERVICE_HANDOFF: join(dir, 'service.json'),
            KATANA_SERVICE_ORIGINS: APP_ORIGIN,
            KATANA_DATA_DIR: join(dir, 'data'),
            KATANA_OKX: 'fake',
            KATANA_OKX_FAKE_URL: fake.url,
            KATANA_OKX_FAKE_WS: fake.wsUrl,
            ...(recordTrades ? { KATANA_OKX_TRADES: '1' } : {}),
            KATANA_ENGINE_URL: engineUrl,
            KATANA_BINANCE: binance ? JSON.stringify({ endpoints: binance.endpoints }) : 'off',
            ...(binance ? { KATANA_BINANCE_ACCOUNT: 'fake', KATANA_SIM_ASHARE: 'fixture' } : {}),
            KATANA_ASHARE: 'off',
            KATANA_ALPACA: 'off',
            KATANA_MACRO: 'off',
          },
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      service = spawned
      // 不读的管道写满了会把服务卡住：两路都要有人读，出错时才看得到它说了什么
      spawned.stderr!.on('data', (chunk: Buffer) => (logs = (logs + chunk.toString('utf8')).slice(-4000)))
      await new Promise<void>((resolve, reject) => {
        spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
        spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）${logs}`)))
      })
      const handoff = await readHandoff(join(dir, 'service.json'))
      if (!handoff) throw new Error('服务没写交接文件')
      return handoff
    }
    const handoff = await startService()
    await pointAt(page, handoff)
    const restart = async (prepare: () => Promise<void>) => {
      await stopService()
      await prepare()
      await pointAt(page, await startService())
    }
    await use({ fake, handoff, dataDir: join(dir, 'data'), stopService, startService, restart })
    await stopService()
    await fake.close()
    await binance?.close()
    await rm(dir, { recursive: true, force: true })
  },
})

export { expect, FAKE_CREDENTIALS, openApp, runCommand }
export type { Page }

/** 账户页签 › 空态「连接交易账户」› OKX › 填假密钥 › 绑定。连上以后连接窗自己关掉。 */
export async function connectOkx(page: Page) {
  await page.getByRole('tab', { name: /^账户/ }).click()
  await page.getByRole('region', { name: /^账户/ }).getByRole('button', { name: '连接交易账户' }).click()
  await page.locator('.kc-conn').getByRole('button', { name: 'OKX', exact: true }).click()
  const form = page.getByRole('dialog', { name: '绑定 OKX 账户' }).getByRole('form')
  await form.getByRole('checkbox', { name: '这是模拟账户的 Key' }).click()
  await form.getByLabel('API Key', { exact: true }).fill(FAKE_CREDENTIALS.apiKey)
  await form.getByLabel('Secret', { exact: true }).fill(FAKE_CREDENTIALS.apiSecret)
  await form.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await form.getByRole('button', { name: '绑定', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 20_000 })
  await page.getByRole('button', { name: '关掉这条提示' }).click()
}

/** 图表换成 OKX 的 BTCUSDT 永续（打字搜品种），联动组里的面板跟着换。 */
export async function pickBtcPerp(page: Page) {
  await chartBar(page)
    .getByRole('button', { name: /^品种：/ })
    .click()
  await expect(page.getByRole('textbox', { name: '搜索品种' })).toBeFocused()
  await page.keyboard.type('BTCUSDT')
  await page
    .getByRole('dialog', { name: '品种搜索' })
    .getByRole('button', { name: /^BTCUSDT\.P OKX 永续/ })
    .click()
  await expect(chart(page).getByRole('group', { name: 'BTCUSDT.P 图表' })).toBeVisible()
}

/** 在市场深度那一格里新开一个面板（和它同格、成了前台页签）。 */
export async function addPanelInDepthCell(page: Page, name: string) {
  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await addPanel(page, name)
}

/**
 * 首次打开：OKX 公开行情自动连上，首屏自己选好 BTCUSDT 永续（不用密钥、不先连模拟行情）。
 * 读不到品种目录的环境（CI 连不上 OKX）里首屏退回「打开 BTCUSDT 永续」，点它。
 */
export async function openDefaultPerp(page: Page) {
  const ready = chart(page).getByRole('group', { name: 'BTCUSDT.P 图表' })
  const open = chart(page).getByRole('button', { name: /^打开 BTCUSDT\S* 永续$/ })
  // 要等品种目录读回来或读失败，CI 上比 5 秒久
  await expect(ready.or(open)).toBeVisible({ timeout: 30_000 })
  if (await open.isVisible()) await open.click()
  await expect(ready).toBeVisible()
}

/**
 * 要模拟行情（SIM1USDT.P）的流程：它不再是首屏的一键连接，走连接窗 › 行情数据 › 添加 › 其他 › 模拟行情，再在图表里搜品种选上。
 * OKX 公开行情照旧连着，两个数据源并存。
 */
export async function connectSim(page: Page) {
  const connections = await openConnections(page, '连接')
  await addSimFeed(connections)
  await closeConnections(page)
  await chartBar(page)
    .getByRole('button', { name: /^品种：|^选择品种$/ })
    .first()
    .click()
  await expect(page.getByRole('textbox', { name: '搜索品种' })).toBeFocused()
  await page.keyboard.type('SIM1USDT')
  await page
    .getByRole('dialog', { name: '品种搜索' })
    .getByRole('button', { name: /^SIM1USDT\.P/ })
    .first()
    .click()
  await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toBeVisible()
}
