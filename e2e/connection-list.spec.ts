// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { a11yProblems } from './a11y'
import { lowContrast } from './contrast'
import { PAGE_ORIGIN } from './local-service-support'
import { stable } from './settle'

// 连接列表（#1458，规格 #1455；#1671 改成保存即连接）的浏览器测试：真的服务进程（KATANA_OKX=fake）连测试进程里的假 OKX，真的连接窗（agents.html），
// 走一遍「添加 → 点 OKX 卡片 → 连接失败看到错误 → 改对 → 列表多一行、已连接 → 三盏灯变化 → 测试 → 断开 → 删除」，断言用户看到的文字和灯的颜色。
// 密钥只经一次 PUT 交给服务，之后页面里（文字、存储、WebSocket 帧、控制台、别的请求）再没有它。假 OKX 只证明「我们按这套规则签名、按这套格式读」，真 OKX 要本机实测。
// 每条用例自己起服务（各自一个交接文件），两种缩放都跑；假 OKX 只见到 GET：服务没有任何下单路径。

const SECRETS = Object.values(FAKE_CREDENTIALS)
const WRONG = { ...FAKE_CREDENTIALS, apiKey: 'WRONG-KEY-0000' }

let fake: FakeOkx | null = null
let service: ChildProcess | null = null
let handoffFile = ''

async function startAll(): Promise<{ fake: FakeOkx; handoff: Handoff }> {
  const okx = await startFakeOkx()
  fake = okx
  handoffFile = join(tmpdir(), `katana-e2e-conn-${randomUUID()}`, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_OKX: 'fake',
        KATANA_OKX_FAKE_URL: okx.url,
        KATANA_OKX_FAKE_WS: okx.wsUrl,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_ALPACA: 'off',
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
  if (handoffFile) await rm(join(handoffFile, '..'), { recursive: true, force: true })
})

/** 页面上看得到的所有地方：WebSocket 帧、控制台、别的请求（地址与请求体）、密钥接口的回答。 */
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
    // 交密钥的那一次 PUT 的请求体里本来就有密钥；其余请求的地址和请求体里都不该有。
    const isKeyUpload = request.method() === 'PUT' && /\/connections\/c[0-9a-f]{10}$/.test(request.url())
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
    async leaks(): Promise<string[]> {
      const dom = await page.evaluate(() =>
        JSON.stringify({
          html: document.documentElement.outerHTML,
          text: document.body.innerText,
          local: Object.entries(localStorage),
          session: Object.entries(sessionStorage),
          prefs: window.agentsHarness.controller.store.state.prefs.connections,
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

async function open(page: Page, handoff: Handoff | null, options: { keepDefault?: boolean } = {}) {
  await page.addInitScript(
    (endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    },
    handoff && { url: handoff.url, token: handoff.token },
  )
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  // 连接列表在本机服务里（#1688）：等读到服务的列表（全新的服务自带一行币安公开行情）。这里的用例只看自己加的那行（要看默认行的用例 keepDefault）。
  if (handoff) {
    await page.waitForFunction(() =>
      window.agentsHarness.controller.store.state.prefs.connections.some((item) => item.id === 'binance-public'),
    )
    if (!options.keepDefault)
      await page.evaluate(() =>
        window.agentsHarness.controller.connectionAction({ type: 'remove', id: 'binance-public' }),
      )
  }
}

const dialog = (page: Page) => page.getByRole('dialog')
const rowOf = (page: Page, name: string) => dialog(page).getByRole('listitem', { name, exact: true })
const lamp = (row: Locator, name: string, text: string) =>
  row.getByRole('img', { name: `${name}：${text}`, exact: true })
const ledColor = (led: Locator) => led.evaluate((el) => getComputedStyle(el).backgroundColor)
/** 灯的颜色是渐变的：读到连续两次一样才算走完。 */
function settled(led: Locator): Promise<string> {
  return stable(led.page(), () => ledColor(led), { same: 1, every: 6, limit: 40 })
}
const form = (page: Page) => dialog(page).getByRole('form', { name: '添加连接' })

async function typeKeys(page: Page, keys: { apiKey: string; apiSecret: string; passphrase: string }) {
  const f = form(page)
  await f.getByLabel('API Key', { exact: true }).fill(keys.apiKey)
  await f.getByLabel('Secret', { exact: true }).fill(keys.apiSecret)
  await f.getByLabel('Passphrase', { exact: true }).fill(keys.passphrase)
}
const saveButton = (page: Page) => form(page).getByRole('button', { name: '连接', exact: true })

/** 添加 → 点 OKX 卡片：停在 OKX 的表单上（用户点两下）。 */
async function pickOkx(page: Page) {
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'OKX 模拟盘', exact: true }).click()
}

/** 添加一行 OKX 模拟盘（保存即连接）并等它连上。 */
async function addOkx(page: Page) {
  await pickOkx(page)
  await typeKeys(page, FAKE_CREDENTIALS)
  await saveButton(page).click()
  const row = rowOf(page, 'OKX 模拟盘')
  await expect(lamp(row, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
  return row
}

async function connect(page: Page, row: Locator) {
  await row.getByRole('button', { name: '连接 OKX 模拟盘' }).click()
  await expect(lamp(row, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
}

test('添加 → 连接失败看到错误 → 改对 → 列表多一行、已连接 → 三盏灯 → 测试 → 断开 → 再连 → 删除', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll()
  const seen = watch(page)
  await open(page, handoff)

  // 没有连接：空态，不放样本。
  await expect(dialog(page).getByText('还没有连接')).toBeVisible()
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0)

  // 添加：先点 OKX 卡片，再填一把 OKX 不认的 → 错误写在表单里，列表没有多一行，输入还留着让人改。
  await pickOkx(page)
  await expect(form(page)).toBeVisible()
  // 表单只有三样（粘贴框、Key / Secret、Passphrase）和一个「连接」：没有提供方、环境、名称、自动连接，也没有「保存」。
  await expect(form(page).locator('input, textarea')).toHaveCount(4)
  for (const label of ['提供方', '环境', '名称', '启动时自动连接'])
    await expect(form(page).getByLabel(label, { exact: true })).toHaveCount(0)
  await expect(form(page).getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  for (const label of ['API Key', 'Secret', 'Passphrase'])
    await expect(form(page).getByLabel(label, { exact: true })).toHaveAttribute('type', 'password')
  await expect(saveButton(page)).toBeDisabled()
  await typeKeys(page, WRONG)
  await saveButton(page).click()
  // 假 OKX 回 50111（Key 无效）：写在 API Key 框旁边，不甩 OKX 的原文。
  await expect(form(page).getByRole('alert')).toContainText('API Key 不对')
  await expect(form(page).getByLabel('API Key', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0)
  expect(fake!.account.counts.restRejected).toBeGreaterThan(0)
  await expect(form(page).getByLabel('API Key', { exact: true })).toHaveValue('WRONG-KEY-0000')

  // 改对：点「连接」一次，表单收起，列表多一行 OKX 模拟盘，已经是连着的，并给一条提示。
  await typeKeys(page, FAKE_CREDENTIALS)
  await saveButton(page).click()
  await expect(form(page)).toHaveCount(0)
  const row = rowOf(page, 'OKX 模拟盘')
  await expect(row).toBeVisible()
  await expect(row).toContainText('模拟盘')
  await expect(dialog(page).getByRole('status').filter({ hasText: '已连上 OKX 模拟盘' })).toBeVisible()
  // 行情、账户亮绿灯；能否下单仍是灰的「不可用」，并说这把密钥没有交易权限。
  await expect(lamp(row, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
  await expect(lamp(row, '行情', '已连接')).toBeVisible()
  const market = await settled(lamp(row, '行情', '已连接'))
  await settled(lamp(row, '账户', '已连接'))
  // 灯的颜色有渐变：等它走完再比。
  await expect.poll(() => ledColor(lamp(row, '账户', '已连接'))).toBe(await settled(lamp(row, '行情', '已连接')))
  const unavailable = await settled(lamp(row, '能否下单', '不可用'))
  expect(market).not.toBe(unavailable)
  await expect(row).toContainText('这把密钥没有交易权限')
  await expect(row.getByRole('checkbox', { name: '自动连接' })).toBeChecked()
  await expect(row.getByRole('button', { name: '断开 OKX 模拟盘' })).toBeVisible()
  expect(await window_connections(page)).toMatchObject([{ provider: 'okx', env: 'demo', on: true, autoConnect: true }])
  // 服务那边真的登录过私有 WebSocket、连上了。
  expect(fake!.account.counts.loginOk).toBeGreaterThan(0)
  expect(await serviceConnections(page, handoff)).toMatchObject([{ stored: 'ok', connected: true, active: true }])
  // 交出去了就不在界面里留着：再打开添加表单，输入框是空的；取消回到卡片，再取消收起。
  await pickOkx(page)
  for (const label of ['API Key', 'Secret', 'Passphrase'])
    await expect(form(page).getByLabel(label, { exact: true })).toHaveValue('')
  await form(page).getByRole('button', { name: '取消' }).click()
  await expect(dialog(page).getByRole('button', { name: 'OKX 模拟盘', exact: true })).toBeVisible()
  await dialog(page).getByRole('group', { name: '选一个提供方' }).getByRole('button', { name: '取消' }).click()
  // 账户概览：展开才有，数来自假 OKX 的账户。
  await row.getByRole('button', { name: '账户概览' }).click()
  await expect(row.getByRole('table', { name: 'OKX 模拟盘 账户' })).toContainText('40,000.00')

  // 测试：对这个数据源发一次真实请求，结果写在行内。
  await row.getByRole('button', { name: '测试 OKX 模拟盘' }).click()
  await expect(row.getByRole('status').filter({ hasText: '测试通过' })).toBeVisible()
  expect(fake!.requests.some((request) => request.path.includes('instruments'))).toBe(true)

  // 断开：三盏灯回灰，写「已断开（手动）」，行还在，密钥还在服务里；服务真的停了账户通道，
  // 不再向 OKX 发任何请求（假 OKX 的请求数不涨，掉线了也不重新登录）。
  await row.getByRole('button', { name: '断开 OKX 模拟盘' }).click()
  for (const name of ['行情', '账户', '能否下单']) await expect(lamp(row, name, '已断开（手动）')).toBeVisible()
  const off = await settled(lamp(row, '行情', '已断开（手动）'))
  expect(off).not.toBe('rgba(0, 0, 0, 0)')
  expect(off).not.toBe(market)
  expect(off).toBe(unavailable)
  await expect
    .poll(async () => (await serviceConnections(page, handoff)) as unknown[])
    .toMatchObject([{ stored: 'ok', connected: false, active: false }])
  const quiet = { logins: fake!.account.counts.loginOk, requests: fake!.requests.length }
  fake!.dropSockets()
  // browser-practice-allow fixed-wait: 证明断开 600 ms 内既没有重新登录也没有新请求（负向断言；重连的退避是服务里的定时器），没有「没发生」的状态可等
  await page.waitForTimeout(600)
  expect(fake!.account.counts.loginOk).toBe(quiet.logins)
  expect(fake!.requests.length).toBe(quiet.requests)
  await expect(row.getByRole('button', { name: '连接 OKX 模拟盘' })).toBeVisible()

  // 再连上：服务又登录、又读，三盏灯回来（密钥没重填）。
  await connect(page, row)
  expect(fake!.account.counts.loginOk).toBeGreaterThan(quiet.logins)
  await row.getByRole('button', { name: '断开 OKX 模拟盘' }).click()
  await expect(lamp(row, '账户', '已断开（手动）')).toBeVisible()

  // 删除：先问一句；确认以后行没了，服务里的密钥也没了。
  await row.getByRole('button', { name: '删除 OKX 模拟盘' }).click()
  await expect(row.getByText('保存的密钥也会一起删掉')).toBeVisible()
  await row.getByRole('button', { name: '确认删除' }).click()
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0)
  await expect(dialog(page).getByText('还没有连接')).toBeVisible()
  expect(await serviceConnections(page, handoff)).toEqual([])

  expect(await seen.leaks()).toEqual([])
  expect(seen.frames()).toBeGreaterThan(0)
  expect(fake!.requests.filter((request) => request.method !== 'GET')).toEqual([])
  expect(errors).toEqual([])
})

/** 偏好里的连接（只在页面里，不含任何密钥）。 */
const window_connections = (page: Page) =>
  page.evaluate(() => window.agentsHarness.controller.store.state.prefs.connections)

/** 服务里存着的连接（GET /connections，直接问服务）。 */
async function serviceConnections(page: Page, handoff: Handoff) {
  // 在页面里问：服务只认允许的页面来源。
  return page.evaluate(async ({ url, token }) => {
    const reply = await fetch(`${url}/connections`, { headers: { Authorization: `Bearer ${token}` } })
    return ((await reply.json()) as { connections: unknown[] }).connections
  }, handoff)
}

/** OKX 建好 API 后页面上显示的那段文字（用测试用的假密钥）。 */
const okxPaste = (remark: string, permissions: string) =>
  `apikey = "${FAKE_CREDENTIALS.apiKey}" secretkey = "${FAKE_CREDENTIALS.apiSecret}" IP = "" 备注名 = "${remark}" 权限 = "${permissions}"`

/** 往粘贴框里放一段文字：焦点在框里，用输入法式的插入（和真的粘贴一样走 input 事件）。 */
async function pasteInto(page: Page, text: string) {
  await form(page).getByLabel('粘贴 API 信息').focus()
  await page.keyboard.insertText(text)
}

test('粘贴 OKX 给的那段文字 → Key、Secret 自动填好 → 只填口令 → 连接 → 列表里是备注名、已连接、账户灯亮', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll()
  const seen = watch(page)
  await open(page, handoff)
  await pickOkx(page)
  const f = form(page)
  const paste = f.getByLabel('粘贴 API 信息')
  await expect(paste).toBeVisible()
  await expect(paste).toHaveValue('')

  await pasteInto(page, okxPaste('我的模拟盘', '读取/交易'))
  // 贴进来的原文不留：框是空的；Key 和 Secret 进了（密码框）输入框，口令还空着、光标在口令框里。
  await expect(paste).toHaveValue('')
  await expect(f.getByLabel('API Key', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiKey)
  await expect(f.getByLabel('Secret', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiSecret)
  await expect(f.getByLabel('Passphrase', { exact: true })).toHaveValue('')
  await expect(f.getByLabel('Passphrase', { exact: true })).toBeFocused()
  // 口令 OKX 不显示：框里的提示写明，不另外占一行。
  await expect(f.getByLabel('Passphrase', { exact: true })).toHaveAttribute('placeholder', /OKX 不显示/)
  await expect(f.getByRole('alert')).toHaveCount(0)
  // 口令没填：「连接」还灰着；填了口令才能连。
  await expect(saveButton(page)).toBeDisabled()
  await f.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await saveButton(page).click()
  await expect(f).toHaveCount(0)

  // 保存即连接：列表里是备注名，账户灯亮，不用再点「连接」。
  const row = rowOf(page, '我的模拟盘')
  await expect(row).toBeVisible()
  await expect(lamp(row, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
  expect(fake!.account.counts.loginOk).toBeGreaterThan(0)
  expect(await seen.leaks()).toEqual([])
  expect(errors).toEqual([])
})

test('粘贴：带提现权限当场提示关掉、没有交易权限写明只能看；认不出的文字提示一句、输入框照旧', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await pickOkx(page)
  const f = form(page)

  // 乱贴的文字：提示认不出，三个框没动。
  await pasteInto(page, '今天天气不错，随便贴点别的')
  await expect(f.getByRole('alert')).toContainText('认不出这段文字')
  // 认不出的原文留在框里，让人对着改（成功了才清掉）。
  await expect(f.getByLabel('粘贴 API 信息')).toHaveValue('今天天气不错，随便贴点别的')
  for (const label of ['API Key', 'Secret', 'Passphrase'])
    await expect(f.getByLabel(label, { exact: true })).toHaveValue('')

  // 粘贴的文字里没有权限行：不知道有没有交易权限，验证之前不下结论
  await pasteInto(page, `apikey = "${FAKE_CREDENTIALS.apiKey}" secretkey = "${FAKE_CREDENTIALS.apiSecret}"`)
  await expect(f.getByLabel('API Key', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiKey)
  await expect(f).not.toContainText('只能看，不能下单')
  await expect(f.getByRole('alert')).toHaveCount(0)
  // 只有读取权限：写明只能看、不能下单（不是警告）
  await pasteInto(page, okxPaste('只读的', '读取'))
  await expect(f.getByRole('status').filter({ hasText: '只能看，不能下单' })).toBeVisible()
  await expect(f.getByRole('alert')).toHaveCount(0)
  // 再贴带提现权限的：当场提示关掉提现，提示是警示色。
  await pasteInto(page, okxPaste('备注里的名字', '读取/交易/提现'))
  await expect(f.getByLabel('粘贴 API 信息')).toHaveValue('')
  await expect(f.getByLabel('API Key', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiKey)
  const warn = f.getByRole('alert')
  await expect(warn).toContainText('提现权限')
  await expect(warn).toContainText('把提现关掉')
  expect(await warn.evaluate((el) => getComputedStyle(el).color)).not.toBe('rgb(255, 255, 255)')
})

test('口令错：英文界面里，错误写在 Passphrase 框旁边并指到它；界面上没有中文原文；交易所原文不抢戏', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await page.evaluate(() => window.agentsHarness.controller.setLanguage('en'))
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'OKX Paper', exact: true }).click()
  const f = dialog(page).getByRole('form', { name: 'Add connection' })
  // 先贴一段：Key 和 Secret 填好，光标到口令框。
  await f.getByLabel('Paste API info').focus()
  await page.keyboard.insertText(
    `apikey = "${FAKE_CREDENTIALS.apiKey}" secretkey = "${FAKE_CREDENTIALS.apiSecret}" remarks = "demo"`,
  )
  await expect(f.getByLabel('Secret', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiSecret)
  // 口令填错，连接。
  const passphrase = f.getByLabel('Passphrase', { exact: true })
  await passphrase.fill('WRONG-PASS-0000')
  await f.getByRole('button', { name: 'Connect', exact: true }).click()
  const note = f.getByRole('alert').filter({ hasText: 'Passphrase is wrong' })
  await expect(note).toBeVisible()
  expect(fake!.account.counts.restRejected).toBeGreaterThan(0)
  // 紧跟在口令框下面（同一格栅里，口令框的下一行），输入框标红并连着说明，焦点在它上面，说明在可见范围里。
  await expect(passphrase).toHaveAttribute('aria-invalid', 'true')
  await expect(passphrase).toHaveAttribute('aria-describedby', (await note.getAttribute('id'))!)
  await expect(passphrase).toBeFocused()
  const [input, hint] = await Promise.all([passphrase.boundingBox(), note.boundingBox()])
  expect(hint!.y).toBeGreaterThan(input!.y + input!.height - 1)
  expect(hint!.y - (input!.y + input!.height)).toBeLessThan(40)
  await expect(note).toBeInViewport()
  // 整个窗口里没有中文（OKX 的原文是英文，认得的码也不显示它）。
  expect(await dialog(page).innerText()).not.toMatch(/[\u4e00-\u9fff]/)
  await expect(f.getByText('OK-ACCESS-PASSPHRASE')).toHaveCount(0)
  // 改对就连上了。
  await passphrase.fill(FAKE_CREDENTIALS.passphrase)
  await f.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(f).toHaveCount(0)
})

test('连接失败的几类原因都写在表单里：时间对不上、IP 不在白名单、权限不够、环境不符、保险箱之外的网络错误', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await pickOkx(page)
  await typeKeys(page, FAKE_CREDENTIALS)
  const cases: [() => void, string][] = [
    [() => (fake!.account.clockSkewMs = 120_000), '本机时间和 OKX 差得太多'],
    [() => ((fake!.account.clockSkewMs = 0), (fake!.account.ipAllowed = false)), '不在这把密钥的白名单里'],
    [() => ((fake!.account.ipAllowed = true), (fake!.account.denyPermission = true)), '这把密钥的权限不够'],
    [() => ((fake!.account.denyPermission = false), (fake!.account.environment = 'live')), '和所选环境不符'],
  ]
  for (const [arrange, text] of cases) {
    arrange()
    await saveButton(page).click()
    await expect(form(page).getByRole('alert')).toContainText(text)
    await expect(dialog(page).getByRole('listitem')).toHaveCount(0)
  }
  // 每一次都没存：服务里什么也没有。
  expect(await serviceConnections(page, handoff)).toEqual([])
})

test('密钥带提现权限：存得下来，行里提醒；设置里可以改名字、取消自动连接，不填密钥就不动密钥', async ({ page }) => {
  const { handoff } = await startAll()
  fake!.account.setConfig({ perm: 'read_only,trade,withdraw' })
  await open(page, handoff)
  const row = await addOkx(page)
  await expect(row).toContainText('这把密钥带提现权限')

  await row.getByRole('button', { name: '设置 OKX 模拟盘' }).click()
  const settings = dialog(page).getByRole('form', { name: '设置 OKX 模拟盘' })
  await settings.getByLabel('名称').fill('主力模拟盘')
  await settings.getByLabel('API Key', { exact: true }).fill('只填了一半')
  await expect(settings.getByRole('button', { name: '保存' })).toBeDisabled()
  await settings.getByLabel('API Key', { exact: true }).fill('')
  await settings.getByRole('checkbox', { name: '启动时自动连接' }).click()
  await settings.getByRole('button', { name: '保存' }).click()
  const renamed = rowOf(page, '主力模拟盘')
  await expect(renamed).toBeVisible()
  await expect(renamed.getByRole('checkbox', { name: '自动连接' })).not.toBeChecked()
  expect(await serviceConnections(page, handoff)).toHaveLength(1)
})

test('账户概览与外部下单；持仓模式认不得时只有「能否下单」那盏灯出错，账户照常连着', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  const row = await addOkx(page)
  await row.getByRole('button', { name: '账户概览' }).click()
  const summary = row.getByRole('table', { name: 'OKX 模拟盘 账户' })
  await expect(summary).toContainText('USDT、BTC')
  await expect(summary).toContainText('净仓位（net_mode）')

  fake!.account.placeOrder({
    ordId: 'EXT-1',
    instId: 'BTC-USDT',
    side: 'buy',
    ordType: 'limit',
    px: '59000',
    sz: '1',
    tag: '',
  })
  await expect(row.getByRole('list', { name: '外部下单' })).toContainText('BTC-USDT 买 1 @59000')
  fake!.account.setBalance('USDT', '20000')
  await expect(summary).toContainText('50,000.00')

  fake!.account.setConfig({ posMode: 'hedge_mode' })
  fake!.dropSockets()
  await expect(row).toContainText('hedge_mode', { timeout: 20_000 })
  await expect(row).toContainText('不会替你改')
  await expect(lamp(row, '能否下单', '出错')).toBeVisible()
  await expect(lamp(row, '账户', '已连接')).toBeVisible()
  expect(fake!.requests.filter((request) => request.method !== 'GET')).toEqual([])
})

test('实盘要密钥的行灰着：写开放条件，不能连、不能测、不能勾自动连，窗里没有任何下单入口', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await page.evaluate(() =>
    window.agentsHarness.controller.connectionAction({
      type: 'add',
      connection: {
        id: 'live1',
        name: 'OKX 实盘',
        provider: 'okx',
        env: 'live',
        autoConnect: true,
        fields: {},
        on: false,
        manual: false,
      },
    }),
  )
  const row = rowOf(page, 'OKX 实盘')
  await expect(row).toContainText('实盘')
  await expect(row.getByRole('button', { name: '连接 OKX 实盘' })).toBeDisabled()
  await expect(row.getByRole('button', { name: '测试 OKX 实盘' })).toBeDisabled()
  await expect(row.getByRole('checkbox', { name: '自动连接' })).not.toBeChecked()
  await expect(row.getByRole('checkbox', { name: '自动连接' })).toBeDisabled()
  for (const name of ['行情', '账户', '能否下单']) await expect(lamp(row, name, '不可用')).toBeVisible()
  await expect(row).toContainText('实盘账户还没开放')
  await expect(row).toContainText('回放交易')
  // 实盘牌和模拟牌颜色不同（实盘用警示色）。
  const color = (loc: Locator) => loc.evaluate((el) => getComputedStyle(el).color)
  const live = await color(row.locator('.kc-conn-env'))
  await page.evaluate(() =>
    window.agentsHarness.controller.connectionAction({
      type: 'add',
      connection: {
        id: 'demo1',
        name: 'OKX 另一个',
        provider: 'okx',
        env: 'demo',
        autoConnect: false,
        fields: {},
        on: false,
        manual: false,
      },
    }),
  )
  expect(live).not.toBe(await color(rowOf(page, 'OKX 另一个').locator('.kc-conn-env')))
  // 连接窗里没有下单入口。
  await expect(dialog(page).getByRole('button', { name: /下单|买入|卖出|Buy|Sell/ })).toHaveCount(0)
  expect(await dialog(page).innerText()).not.toMatch(/买入|卖出/)
})

test('同一个模拟盘加了两个连接：先连上的拿账户通道（不看 id），另一个写被谁占着；它断开后才轮到另一个', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  const first = await addOkx(page)
  // 第二个：改名后再加（id 不同，保险箱各一个）。
  // 添加一个连接就是连上：先把第一个断开，再加第二个，然后改名（名称在这一行的设置里）。
  const connectBtn = (row: Locator, name: string) => row.getByRole('button', { name: `连接 ${name}` })
  const disconnectBtn = (row: Locator, name: string) => row.getByRole('button', { name: `断开 ${name}` })
  await disconnectBtn(first, 'OKX 模拟盘').click()
  await pickOkx(page)
  await typeKeys(page, FAKE_CREDENTIALS)
  await saveButton(page).click()
  await expect(form(page)).toHaveCount(0)
  await dialog(page).getByRole('button', { name: '设置 OKX 模拟盘' }).last().click()
  await dialog(page).getByRole('form', { name: '设置 OKX 模拟盘' }).getByLabel('名称').fill('OKX 备用')
  await dialog(page).getByRole('form', { name: '设置 OKX 模拟盘' }).getByRole('button', { name: '保存' }).click()
  const second = rowOf(page, 'OKX 备用')
  await expect(second).toBeVisible()
  await disconnectBtn(second, 'OKX 备用').click()
  expect(await serviceConnections(page, handoff)).toHaveLength(2)
  const account = (row: Locator, text: string) => row.getByRole('img', { name: `账户：${text}` })

  // 连接 id 是随机的，两种先后各来一次：不管 id 谁排前，先点「连接」的拿账户通道。
  // 先连备用：备用拿到，模拟盘写「被 OKX 备用占着」，不借用对方的绿灯。
  await connectBtn(second, 'OKX 备用').click()
  await expect(account(second, '已连接')).toBeVisible({ timeout: 20_000 })
  await connectBtn(first, 'OKX 模拟盘').click()
  await expect(lamp(first, '行情', '已连接')).toBeVisible({ timeout: 20_000 })
  await expect(account(first, '不可用')).toBeVisible()
  await expect(first).toContainText('「OKX 备用」占着')
  await expect(account(second, '已连接')).toBeVisible()
  // 备用断开：通道轮到模拟盘。
  await disconnectBtn(second, 'OKX 备用').click()
  await expect(account(first, '已连接')).toBeVisible({ timeout: 20_000 })
  await expect(first).not.toContainText('占着')
  // 反过来：模拟盘占着，再连备用——备用排在后面，写「被 OKX 模拟盘占着」。
  await connectBtn(second, 'OKX 备用').click()
  await expect(account(second, '不可用')).toBeVisible({ timeout: 20_000 })
  await expect(second).toContainText('「OKX 模拟盘」占着')
  await expect(account(first, '已连接')).toBeVisible()
  // 两个都断开，再换个次序：先模拟盘断开、备用留着，通道轮到备用。
  await disconnectBtn(first, 'OKX 模拟盘').click()
  await expect(account(second, '已连接')).toBeVisible({ timeout: 20_000 })
  expect(await serviceConnections(page, handoff)).toHaveLength(2)
})

test('网页版（没有本机服务）：写明存不了 API Key，保存按钮灰着；连接列表在服务里，这里是空态', async ({ page }) => {
  await open(page, null)
  await expect(dialog(page).getByRole('status').filter({ hasText: '网页版存不了 API Key' })).toBeVisible()
  await expect(dialog(page).getByText('还没有连接')).toBeVisible()
  await pickOkx(page)
  await expect(form(page).getByRole('alert')).toContainText('网页版存不了 API Key')
  await expect(form(page).getByLabel('API Key', { exact: true })).toBeDisabled()
  await expect(saveButton(page)).toBeDisabled()
})

test('无障碍：列表、添加表单（带错误）、实盘行没有新的 axe 违规，文字对比度够', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  const row = await addOkx(page)
  await row.getByRole('button', { name: '账户概览' }).click()
  expect(await a11yProblems(page, 'connection-list')).toEqual([])
  expect(await lowContrast(page, '.kc-conn-list'), '列表').toEqual([])

  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  expect(await a11yProblems(page, 'connection-cards')).toEqual([])
  expect(await lowContrast(page, '.kc-conn-list'), '卡片').toEqual([])
  await dialog(page).getByRole('button', { name: 'OKX 模拟盘', exact: true }).click()
  await typeKeys(page, WRONG)
  await saveButton(page).click()
  await expect(form(page).getByRole('alert')).toContainText('API Key 不对')
  expect(await a11yProblems(page, 'connection-form')).toEqual([])
  expect(await lowContrast(page, '.kc-conn-list'), '表单带错误').toEqual([])
  for (const input of await form(page).locator('input:not([aria-hidden])').all())
    await expect(input).toHaveAccessibleName(/\S/)
})

test('绑一个 OKX 在添加之后只要点两下（#1671）：卡片、连接；密钥与口令是填的，不是点的；填错口令错在 Passphrase 旁、列表里没有多一行', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  // 在列表里自己点「添加」来的：连上以后留在列表里（从空态入口来的连上就关窗，见 connect-from-empty.spec.ts）。
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await page.evaluate(() => {
    const counter = { clicks: 0 }
    Object.assign(window, { clickCounter: counter })
    addEventListener('click', (event) => event.isTrusted && (counter.clicks += 1), true)
  })
  const clicks = () =>
    page.evaluate(() => (window as unknown as { clickCounter: { clicks: number } }).clickCounter.clicks)

  await dialog(page).getByRole('button', { name: 'OKX 模拟盘', exact: true }).click() // 第 1 下
  await pasteInto(page, okxPaste('OKX 模拟盘', '读取'))
  const passphrase = form(page).getByLabel('Passphrase', { exact: true })
  // 口令填错：错在 Passphrase 旁，列表里没有多一行，什么都没存。
  await passphrase.fill('WRONG-PASS-0000')
  await saveButton(page).click() // 第 2 下
  await expect(form(page).getByRole('alert')).toContainText('Passphrase 不对')
  await expect(passphrase).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0)
  expect(await serviceConnections(page, handoff)).toEqual([])
  // 改对再连：这一次从头数点击，只有「连接」这一下。
  await passphrase.fill(FAKE_CREDENTIALS.passphrase)
  const before = await clicks()
  await saveButton(page).click()
  await expect(form(page)).toHaveCount(0)
  expect((await clicks()) - before).toBe(1)
  const row = rowOf(page, 'OKX 模拟盘')
  await expect(lamp(row, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
  await expect(dialog(page).getByRole('listitem')).toHaveCount(1)
  expect(await window_connections(page)).toMatchObject([{ provider: 'okx', on: true }])
})

test('从品种搜索来（#1652）：打开连接窗就在添加里：预选要密钥的提供方直接进它的表单，没预选是卡片页；不带 add 时都不开', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await expect(form(page)).toHaveCount(0)
  await expect(dialog(page).getByRole('group', { name: '选一个提供方' })).toHaveCount(0)
  // 不预选（账户面板空态的「连接交易账户」）：卡片页，不是列表里的一个表单。
  await page.goto('/agents.html?connections&page=connections&service&add')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  await expect(dialog(page).getByRole('group', { name: '选一个提供方' })).toBeVisible()
  await expect(form(page)).toHaveCount(0)
  await expect(dialog(page).getByRole('button', { name: 'OKX 模拟盘', exact: true })).toBeVisible()
  // 预选 OKX：直接是 OKX 的表单，要 Key。
  await page.goto('/agents.html?connections&page=connections&service&add=okx')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  await expect(form(page).getByLabel('API Key', { exact: true })).toBeVisible()
})

// #1688：连接列表在本机服务里。浏览器丢了列表（崩了、换浏览器、清了数据）以后，列表和连上的状态都还在；删掉以后新建的能接上账户通道
// （原来浏览器那份丢了，服务里的旧连接成了看不见的孤儿，占着账户通道，新建的连接账户灯「不可用」）。
test('清掉浏览器存储、重开页面：连接还在、仍是已连接；删掉后新建的连接能连上账户', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll()
  await open(page, handoff)
  const first = await addOkx(page)
  await expect(first.getByRole('button', { name: '断开 OKX 模拟盘' })).toBeVisible()

  // 清掉这个页面能清的一切本地存储，重开。
  await page.evaluate(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  await page.reload()
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  const again = rowOf(page, 'OKX 模拟盘')
  await expect(again).toBeVisible({ timeout: 20_000 })
  await expect(lamp(again, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
  await expect(again.getByRole('button', { name: '断开 OKX 模拟盘' })).toBeVisible()
  expect(await serviceConnections(page, handoff)).toMatchObject([{ stored: 'ok', connected: true, active: true }])

  // 删掉它（密钥与这一行一起），再用同一把密钥新建：账户通道没被谁占着，能连上。
  await again.getByRole('button', { name: '删除 OKX 模拟盘' }).click()
  await again.getByRole('button', { name: '确认删除' }).click()
  await expect(dialog(page).getByRole('listitem').filter({ hasText: 'OKX 模拟盘' })).toHaveCount(0)
  expect(await serviceConnections(page, handoff)).toEqual([])
  const second = await addOkx(page)
  await expect(second).not.toContainText('占着')
  await expect(lamp(second, '账户', '已连接')).toBeVisible()
  expect(errors).toEqual([])
})
