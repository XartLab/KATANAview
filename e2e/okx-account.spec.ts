// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { lowContrast } from './contrast'
import { PAGE_ORIGIN } from './local-service-support'

// OKX 模拟盘账户的浏览器测试（#405，决策记录 0029）：真的服务进程（开发 / 测试入口，KATANA_OKX=fake）、测试进程里的假 OKX
// （验签、账户推送，测试拨它）、真的连接窗里的 OKX 一节和「外部下单」弹出提示。验证：三盏灯各说各的；密钥只经一次 PUT 交给服务，
// 之后页面里（文字、存储、WebSocket 帧、控制台、别的请求）再没有它；被拒的密钥有原因；账户推送显示出来；外部下单弹提示；
// 两种持仓模式都支持（只显示是哪种）、认不得的才写原因；删密钥只影响账户那盏灯。假 OKX 只证明「我们按这套规则签名、按这套格式读」，真 OKX 要本机用模拟盘密钥实测。
// 各自起、各自杀服务，在 dpr-1 里串行跑一遍（没有截图）。

test.describe.configure({ mode: 'serial' })

const PORT = PAGE_ORIGIN.split(':').at(-1)
const HANDOFF = join(tmpdir(), `katana-e2e-okx-${PORT}`, 'service.json')
const SECRETS = Object.values(FAKE_CREDENTIALS)

let fake: FakeOkx | null = null
let service: ChildProcess | null = null

async function startAll(): Promise<{ fake: FakeOkx; handoff: Handoff }> {
  const okx = await startFakeOkx()
  fake = okx
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: HANDOFF,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_OKX: 'fake',
        KATANA_OKX_FAKE_URL: okx.url,
        KATANA_OKX_FAKE_WS: okx.wsUrl,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(HANDOFF)
  if (!handoff) throw new Error('服务没写交接文件')
  return { fake: okx, handoff }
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
  await rm(HANDOFF, { force: true })
})

/** 页面上看得到的所有地方：WebSocket 帧（收发两个方向）、控制台、别的请求（地址与请求体）、密钥相关回答。 */
function watch(page: Page) {
  const frames: string[] = []
  const consoles: string[] = []
  const requests: string[] = []
  const replies: string[] = []
  page.on('websocket', (socket) => {
    const text = (payload: string | Buffer) => (typeof payload === 'string' ? payload : payload.toString('utf8'))
    socket.on('framesent', (frame) => frames.push(text(frame.payload)))
    socket.on('framereceived', (frame) => frames.push(text(frame.payload)))
  })
  page.on('console', (message) => consoles.push(message.text()))
  page.on('request', (request) => {
    const isKeyUpload = request.method() === 'PUT' && request.url().endsWith('/connections/demo-main')
    // 交密钥的那一次 PUT 的请求体里本来就有密钥；其余请求的地址和请求体里都不该有。
    requests.push(request.url(), isKeyUpload ? '' : (request.postData() ?? ''))
  })
  page.on('response', (response) => {
    if (response.url().includes('/connections'))
      void response.text().then(
        (body) => replies.push(body),
        () => {},
      )
  })
  return {
    /** 页面里能找到密钥的地方（空 = 没有）。 */
    async leaks(): Promise<string[]> {
      const dom = await page.evaluate(() =>
        JSON.stringify({
          html: document.documentElement.outerHTML,
          text: document.body.innerText,
          local: Object.entries(localStorage),
          session: Object.entries(sessionStorage),
        }),
      )
      const places: Record<string, string> = {
        页面: dom,
        帧: frames.join('\n'),
        控制台: consoles.join('\n'),
        请求: requests.join('\n'),
        密钥接口的回答: replies.join('\n'),
      }
      return Object.entries(places).flatMap(([place, haystack]) =>
        SECRETS.filter((secret) => haystack.includes(secret)).map((secret) => `${place}里有 ${secret.slice(0, 8)}…`),
      )
    },
    frames: () => frames.length,
  }
}

async function open(page: Page, handoff: Handoff) {
  await page.exposeFunction('katanaDiscover', () => ({ url: handoff.url, token: handoff.token }))
  await page.goto('/okx-account.html')
  await page.waitForFunction(() => window.okxAccountHarness !== undefined)
}

const light = (page: Page, name: string, text: string) => page.getByRole('img', { name: `${name}：${text}` })
const row = (page: Page, name: string) =>
  page.locator('.kc-okx-lights [role="row"]').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) })
const ledColor = (led: Locator) => led.evaluate((el) => getComputedStyle(el).backgroundColor)

async function typeKeys(page: Page, keys: { apiKey: string; apiSecret: string; passphrase: string }) {
  await page.getByLabel('API Key', { exact: true }).fill(keys.apiKey)
  await page.getByLabel('Secret Key', { exact: true }).fill(keys.apiSecret)
  await page.getByLabel('口令（Passphrase）', { exact: true }).fill(keys.passphrase)
}
const save = (page: Page) => page.getByRole('button', { name: '保存并连接' })

test('没填密钥：行情是绿灯，账户是灰灯「未配置」带原因，能否下单是灰灯；输入框是密码框', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll()
  await open(page, handoff)

  await expect(light(page, '行情', '已连接')).toBeVisible()
  await expect(light(page, '账户', '未配置')).toBeVisible()
  await expect(light(page, '能否下单', '不能下单')).toBeVisible()
  await expect(row(page, '账户')).toContainText('还没填 OKX 模拟盘密钥')
  // 灯是用户看得见的颜色：绿灯和灰灯不一样。
  const market = await ledColor(row(page, '行情').locator('.k-led'))
  const account = await ledColor(row(page, '账户').locator('.k-led'))
  expect(market).not.toBe('rgba(0, 0, 0, 0)')
  expect(account).not.toBe(market)
  for (const label of ['API Key', 'Secret Key', '口令（Passphrase）'])
    await expect(page.getByLabel(label, { exact: true })).toHaveAttribute('type', 'password')
  await expect(save(page)).toBeDisabled()
  await expect(page.getByRole('table', { name: 'OKX 模拟盘账户' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('填错的密钥被拒并说明原因；填对的连上：账户概览出来，输入框清空，密钥再没出现在页面的任何地方', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll()
  const seen = watch(page)
  await open(page, handoff)
  await expect(light(page, '账户', '未配置')).toBeVisible()

  // 先填一把 OKX 不认的：被拒，账户仍然是未配置，原因写在页面上。
  await typeKeys(page, { ...FAKE_CREDENTIALS, apiKey: 'WRONG-KEY-0000' })
  await save(page).click()
  await expect(page.getByRole('alert')).toContainText('OKX 拒绝了这把密钥')
  await expect(light(page, '账户', '未配置')).toBeVisible()
  expect(fake!.account.counts.restRejected).toBeGreaterThan(0)

  // 再填对的：连上。
  await typeKeys(page, FAKE_CREDENTIALS)
  await save(page).click()
  await expect(light(page, '账户', '已连接')).toBeVisible({ timeout: 15_000 })
  const summary = page.getByRole('table', { name: 'OKX 模拟盘账户' })
  await expect(summary).toContainText('40,000.00')
  await expect(summary).toContainText('USDT、BTC')
  await expect(summary).toContainText('净持仓（net_mode）')
  // 这一版账户只读：能否下单仍然是「不能」，并说明原因；不画假数据（概览里的数来自假 OKX 的账户）。
  await expect(light(page, '能否下单', '不能下单')).toBeVisible()
  await expect(row(page, '能否下单')).toContainText('只读')
  // 交出去了就不在界面里留着。
  for (const label of ['API Key', 'Secret Key', '口令（Passphrase）'])
    await expect(page.getByLabel(label, { exact: true })).toHaveValue('')
  expect(await seen.leaks()).toEqual([])
  expect(seen.frames()).toBeGreaterThan(0)
  // 假 OKX 只见到 GET：服务没有任何下单路径。
  expect(fake!.requests.filter((request) => request.method !== 'GET')).toEqual([])
  expect(errors).toEqual([])
})

test('账户里出现不是 KATANA 下的委托：弹「外部下单」提示并列在概览里，不拦截；账户推送实时更新', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await typeKeys(page, FAKE_CREDENTIALS)
  await save(page).click()
  await expect(light(page, '账户', '已连接')).toBeVisible({ timeout: 15_000 })
  const summary = page.getByRole('table', { name: 'OKX 模拟盘账户' })
  await expect(summary).toContainText('在途委托')

  fake!.account.placeOrder({
    ordId: 'EXT-1',
    instId: 'BTC-USDT',
    side: 'buy',
    ordType: 'limit',
    px: '59000',
    sz: '1',
    tag: '',
  })
  const toast = page.locator('.kc-toast', { hasText: '外部下单' })
  await expect(toast).toBeVisible()
  await expect(toast).toContainText('BTC-USDT')
  await expect(page.getByRole('list', { name: '外部下单' })).toContainText('BTC-USDT 买 1 @59000')
  await expect(summary.locator('[role="row"]', { hasText: '在途委托' })).toContainText('1 张')

  // 权益推送：改了币种权益，概览跟着变（不用重连）。
  fake!.account.setBalance('USDT', '20000')
  await expect(summary).toContainText('50,000.00')
})

test('账户是双向持仓：和净持仓一样支持，概览只显示是哪种，「能否下单」不因为持仓模式变黄；本程序不改它', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await typeKeys(page, FAKE_CREDENTIALS)
  await save(page).click()
  await expect(light(page, '账户', '已连接')).toBeVisible({ timeout: 15_000 })
  const summary = page.getByRole('table', { name: 'OKX 模拟盘账户' })
  await expect(summary).toContainText('净持仓（net_mode）')

  // 重连对账时重读配置：概览换成双向持仓。
  fake!.account.setConfig({ posMode: 'long_short_mode' })
  fake!.dropSockets()
  await expect(summary).toContainText('双向持仓（long_short_mode）', { timeout: 20_000 })
  await expect(light(page, '账户', '已连接')).toBeVisible()
  // 「能否下单」还是灰的、原因还是「只读」，没有任何持仓模式的说法。
  await expect(row(page, '能否下单').locator('.k-led')).toHaveClass(/^k-led$/)
  await expect(row(page, '能否下单')).toContainText('只读')
  await expect(row(page, '能否下单')).not.toContainText('long_short_mode')
  // 没有任何写请求：我们没有去改它。
  expect(fake!.requests.filter((request) => request.method !== 'GET')).toEqual([])
})

test('读到认不得的持仓模式：只有「能否下单」变黄并写原因，账户照常连着；本程序不改它', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await typeKeys(page, FAKE_CREDENTIALS)
  await save(page).click()
  await expect(light(page, '账户', '已连接')).toBeVisible({ timeout: 15_000 })

  fake!.account.setConfig({ posMode: 'hedge_mode' })
  fake!.dropSockets()
  await expect(row(page, '能否下单')).toContainText('hedge_mode', { timeout: 20_000 })
  await expect(row(page, '能否下单')).toContainText('不会替你改')
  await expect(row(page, '能否下单').locator('.k-led')).toHaveClass(/warn/)
  await expect(light(page, '账户', '已连接')).toBeVisible()
  expect(fake!.requests.filter((request) => request.method !== 'GET')).toEqual([])
})

test('删除密钥：只有账户那盏灯变回「未配置」，行情不受影响；概览清掉，不留旧数据', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await typeKeys(page, FAKE_CREDENTIALS)
  await save(page).click()
  await expect(light(page, '账户', '已连接')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('table', { name: 'OKX 模拟盘账户' })).toBeVisible()

  await page.getByRole('button', { name: '删除密钥' }).click()
  await expect(light(page, '账户', '未配置')).toBeVisible()
  await expect(light(page, '行情', '已连接')).toBeVisible()
  await expect(page.getByRole('table', { name: 'OKX 模拟盘账户' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '删除密钥' })).toHaveCount(0)
})

test('无障碍：输入框都有名字，被拒提示、权限提醒、概览、外部下单列表的文字对比度够 4.5:1', async ({ page }) => {
  const { handoff } = await startAll()
  fake!.account.setConfig({ perm: 'read_only,trade' })
  await open(page, handoff)

  await typeKeys(page, { ...FAKE_CREDENTIALS, apiKey: 'WRONG-KEY-0000' })
  await save(page).click()
  await expect(page.getByRole('alert')).toContainText('OKX 拒绝了这把密钥')
  expect(await lowContrast(page, '.kc-okx'), '被拒的提示').toEqual([])

  await typeKeys(page, FAKE_CREDENTIALS)
  await save(page).click()
  await expect(light(page, '账户', '已连接')).toBeVisible({ timeout: 15_000 })
  fake!.account.placeOrder({
    ordId: 'EXT-A11Y',
    instId: 'BTC-USDT',
    side: 'sell',
    ordType: 'limit',
    px: '61000',
    sz: '1',
    tag: '',
  })
  await expect(page.getByRole('list', { name: '外部下单' })).toBeVisible()
  await expect(page.getByText('这把密钥带有')).toBeVisible()
  expect(await lowContrast(page, '.kc-okx'), '连上后').toEqual([])
  for (const input of await page.locator('.kc-okx-keys input').all()) await expect(input).toHaveAccessibleName(/\S/)
})

test('本机服务没有起：三盏灯都是灰的，没有密钥表单，页面没有报错', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.exposeFunction('katanaDiscover', () => null)
  await page.goto('/okx-account.html')
  await page.waitForFunction(() => window.okxAccountHarness !== undefined)
  await expect(light(page, '行情', '未连接')).toBeVisible()
  await expect(light(page, '账户', '未连接')).toBeVisible()
  await expect(light(page, '能否下单', '未连接')).toBeVisible()
  await expect(page.getByLabel('API Key', { exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})
