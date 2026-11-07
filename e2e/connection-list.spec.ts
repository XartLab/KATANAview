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

// 连接列表（#1458，规格 #1455）的浏览器测试：真的服务进程（KATANA_OKX=fake）连测试进程里的假 OKX，真的连接窗（agents.html），
// 走一遍「添加 → 保存失败看到错误 → 改对 → 列表多一行、默认断开 → 连接 → 三盏灯变化 → 测试 → 断开 → 删除」，断言用户看到的文字和灯的颜色。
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
  // 全新安装自带一行币安公开行情；这里的用例只看自己加的那行（要看默认行的用例 keepDefault）。
  if (!options.keepDefault)
    await page.evaluate(() =>
      window.agentsHarness.controller.connectionAction({ type: 'remove', id: 'binance-public' }),
    )
}

const dialog = (page: Page) => page.getByRole('dialog')
const rowOf = (page: Page, name: string) => dialog(page).getByRole('listitem', { name, exact: true })
const lamp = (row: Locator, name: string, text: string) =>
  row.getByRole('img', { name: `${name}：${text}`, exact: true })
const ledColor = (led: Locator) => led.evaluate((el) => getComputedStyle(el).backgroundColor)
/** 灯的颜色是渐变的：读到连续两次一样才算走完。 */
async function settled(led: Locator): Promise<string> {
  let last = await ledColor(led)
  for (let i = 0; i < 40; i++) {
    await led.page().waitForTimeout(100)
    const next = await ledColor(led)
    if (next === last) return next
    last = next
  }
  return last
}
const form = (page: Page) => dialog(page).getByRole('form', { name: '添加连接' })

async function typeKeys(page: Page, keys: { apiKey: string; apiSecret: string; passphrase: string }) {
  const f = form(page)
  await f.getByLabel('API Key', { exact: true }).fill(keys.apiKey)
  await f.getByLabel('Secret', { exact: true }).fill(keys.apiSecret)
  await f.getByLabel('Passphrase', { exact: true }).fill(keys.passphrase)
}
const saveButton = (page: Page) => form(page).getByRole('button', { name: '保存' })

/** 添加一行 OKX 模拟盘并等它出现在列表里（默认是断开的）。 */
async function addOkx(page: Page) {
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await typeKeys(page, FAKE_CREDENTIALS)
  await saveButton(page).click()
  const row = rowOf(page, 'OKX 模拟盘')
  await expect(row).toBeVisible()
  return row
}

async function connect(page: Page, row: Locator) {
  await row.getByRole('button', { name: '连接 OKX 模拟盘' }).click()
  await expect(lamp(row, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
}

test('添加 → 保存失败看到错误 → 改对 → 列表多一行、默认断开 → 连接 → 三盏灯变化 → 测试 → 断开 → 删除', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll()
  const seen = watch(page)
  await open(page, handoff)

  // 没有连接：空态，不放样本。
  await expect(dialog(page).getByText('还没有连接')).toBeVisible()
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0)

  // 添加：先填一把 OKX 不认的 → 错误写在表单里，列表没有多一行，输入还留着让人改。
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await expect(form(page)).toBeVisible()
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

  // 改对：存好，表单收起，列表多一行 OKX 模拟盘，三盏灯都是灰的「未连接」，默认是断开的。
  await typeKeys(page, FAKE_CREDENTIALS)
  await saveButton(page).click()
  await expect(form(page)).toHaveCount(0)
  const row = rowOf(page, 'OKX 模拟盘')
  await expect(row).toBeVisible()
  await expect(row).toContainText('模拟盘')
  const idle = [lamp(row, '行情', '未连接'), lamp(row, '账户', '未连接'), lamp(row, '能否下单', '未连接')]
  for (const led of idle) await expect(led).toBeVisible()
  const off = await settled(idle[0]!)
  expect(off).not.toBe('rgba(0, 0, 0, 0)')
  await expect(row.getByRole('checkbox', { name: '自动连接' })).toBeChecked()
  await expect(row.getByRole('button', { name: '连接 OKX 模拟盘' })).toBeEnabled()
  expect(await window_connections(page)).toMatchObject([{ provider: 'okx', env: 'demo', on: false, autoConnect: true }])
  // 存好不等于连接：服务那边没有登录过私有 WebSocket，行里说的「未连接」是真的。
  expect(fake!.account.counts.loginOk).toBe(0)
  expect(await serviceConnections(page, handoff)).toMatchObject([{ stored: 'ok', connected: false, active: false }])
  // 交出去了就不在界面里留着：再打开添加表单，输入框是空的。
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  for (const label of ['API Key', 'Secret', 'Passphrase'])
    await expect(form(page).getByLabel(label, { exact: true })).toHaveValue('')
  await form(page).getByRole('button', { name: '取消' }).click()

  // 连接：行情、账户亮绿灯；能否下单仍是灰的「不可用」，并说这一版只读。
  await connect(page, row)
  await expect(lamp(row, '行情', '已连接')).toBeVisible()
  const market = await settled(lamp(row, '行情', '已连接'))
  await settled(lamp(row, '账户', '已连接'))
  expect(market).not.toBe(off)
  // 灯的颜色有渐变：等它走完再比。
  await expect.poll(() => ledColor(lamp(row, '账户', '已连接'))).toBe(await settled(lamp(row, '行情', '已连接')))
  expect(await settled(lamp(row, '能否下单', '不可用'))).toBe(off)
  await expect(row).toContainText('这一版账户只读')
  await expect(row.getByRole('button', { name: '断开 OKX 模拟盘' })).toBeVisible()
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
  expect(await settled(lamp(row, '行情', '已断开（手动）'))).toBe(off)
  await expect
    .poll(async () => (await serviceConnections(page, handoff)) as unknown[])
    .toMatchObject([{ stored: 'ok', connected: false, active: false }])
  const quiet = { logins: fake!.account.counts.loginOk, requests: fake!.requests.length }
  fake!.dropSockets()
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

test('粘贴 OKX 给的那段文字 → Key、Secret、名称自动填好 → 只填口令 → 保存 → 列表里是备注名 → 点连接后账户灯亮', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll()
  const seen = watch(page)
  await open(page, handoff)
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  const f = form(page)
  const paste = f.getByLabel('粘贴 API 信息')
  await expect(paste).toBeVisible()
  await expect(paste).toHaveValue('')

  await pasteInto(page, okxPaste('我的模拟盘', '读取'))
  // 贴进来的原文不留：框是空的；Key 和 Secret 进了（密码框）输入框，名称是备注名，口令还空着、光标在口令框里。
  await expect(paste).toHaveValue('')
  await expect(f.getByLabel('API Key', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiKey)
  await expect(f.getByLabel('Secret', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiSecret)
  await expect(f.getByLabel('名称')).toHaveValue('我的模拟盘')
  await expect(f.getByLabel('Passphrase', { exact: true })).toHaveValue('')
  await expect(f.getByLabel('Passphrase', { exact: true })).toBeFocused()
  await expect(f.getByRole('status')).toContainText('OKX 不显示，请手动填')
  await expect(f.getByRole('alert')).toHaveCount(0)
  // 口令没填：保存还灰着；填了口令才能存。
  await expect(saveButton(page)).toBeDisabled()
  await f.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await saveButton(page).click()
  await expect(f).toHaveCount(0)

  // 照 ATAS：存好不连接，列表里是备注名，灯是灰的；点「连接」后账户灯亮。
  const row = rowOf(page, '我的模拟盘')
  await expect(row).toBeVisible()
  await expect(lamp(row, '账户', '未连接')).toBeVisible()
  expect(fake!.account.counts.loginOk).toBe(0)
  await row.getByRole('button', { name: '连接 我的模拟盘' }).click()
  await expect(lamp(row, '账户', '已连接')).toBeVisible({ timeout: 20_000 })
  expect(await seen.leaks()).toEqual([])
  expect(errors).toEqual([])
})

test('粘贴：带交易权限当场提示改只读、已填的名称不被备注名盖掉；认不出的文字提示一句、输入框照旧', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  const f = form(page)

  // 乱贴的文字：提示认不出，三个框没动。
  await pasteInto(page, '今天天气不错，随便贴点别的')
  await expect(f.getByRole('alert')).toContainText('认不出这段文字')
  // 认不出的原文留在框里，让人对着改（成功了才清掉）。
  await expect(f.getByLabel('粘贴 API 信息')).toHaveValue('今天天气不错，随便贴点别的')
  for (const label of ['API Key', 'Secret', 'Passphrase'])
    await expect(f.getByLabel(label, { exact: true })).toHaveValue('')

  // 先自己起了名字，再贴带交易权限的：名称不变，当场提示改成只读，提示是警示色。
  await f.getByLabel('名称').fill('自己起的名字')
  await pasteInto(page, okxPaste('备注里的名字', '读取/交易'))
  await expect(f.getByLabel('粘贴 API 信息')).toHaveValue('')
  await expect(f.getByLabel('名称')).toHaveValue('自己起的名字')
  await expect(f.getByLabel('API Key', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiKey)
  const warn = f.getByRole('alert')
  await expect(warn).toContainText('交易或提现权限')
  await expect(warn).toContainText('只读')
  expect(await warn.evaluate((el) => getComputedStyle(el).color)).not.toBe(
    await f.getByRole('status').evaluate((el) => getComputedStyle(el).color),
  )
})

test('口令错：英文界面里，错误写在 Passphrase 框旁边并指到它；旧的「已填好」提示消失；界面上没有中文原文；交易所原文不抢戏', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await page.evaluate(() => window.agentsHarness.controller.setLanguage('en'))
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click()
  const f = dialog(page).getByRole('form', { name: 'Add connection' })
  // 先贴一段，出现绿色的「已填好」提示。
  await f.getByLabel('Paste API info').focus()
  await page.keyboard.insertText(
    `apikey = "${FAKE_CREDENTIALS.apiKey}" secretkey = "${FAKE_CREDENTIALS.apiSecret}" remarks = "demo"`,
  )
  await expect(f.getByRole('status')).toContainText('Passphrase')
  // 口令填错，保存。
  const passphrase = f.getByLabel('Passphrase', { exact: true })
  await passphrase.fill('WRONG-PASS-0000')
  await f.getByRole('button', { name: 'Save' }).click()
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
  // 旧的成功提示没了；整个窗口里没有中文（OKX 的原文是英文，认得的码也不显示它）。
  await expect(f.getByRole('status')).toHaveCount(0)
  expect(await dialog(page).innerText()).not.toMatch(/[\u4e00-\u9fff]/)
  await expect(f.getByText('OK-ACCESS-PASSPHRASE')).toHaveCount(0)
  // 改对就存得下来。
  await passphrase.fill(FAKE_CREDENTIALS.passphrase)
  await f.getByRole('button', { name: 'Save' }).click()
  await expect(f).toHaveCount(0)
})

test('保存失败的几类原因都写在表单里：时间对不上、IP 不在白名单、权限不够、环境不符、保险箱之外的网络错误', async ({
  page,
}) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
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

test('密钥带交易权限：存得下来，行里提醒；设置里可以改名字、取消自动连接，不填密钥就不动密钥', async ({ page }) => {
  const { handoff } = await startAll()
  fake!.account.setConfig({ perm: 'read_only,trade' })
  await open(page, handoff)
  const row = await addOkx(page)
  await expect(row).toContainText('这把密钥带有交易或提现权限')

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
  await connect(page, row)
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
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await form(page).getByLabel('名称').fill('OKX 备用')
  await typeKeys(page, FAKE_CREDENTIALS)
  await saveButton(page).click()
  const second = rowOf(page, 'OKX 备用')
  await expect(second).toBeVisible()
  expect(await serviceConnections(page, handoff)).toHaveLength(2)
  const connectBtn = (row: Locator, name: string) => row.getByRole('button', { name: `连接 ${name}` })
  const disconnectBtn = (row: Locator, name: string) => row.getByRole('button', { name: `断开 ${name}` })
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

test('网页版（没有本机服务）：写明存不了 API Key，保存按钮灰着；没有 Key 的行照常列出', async ({ page }) => {
  await open(page, null, { keepDefault: true })
  await expect(dialog(page).getByRole('status').filter({ hasText: '网页版存不了 API Key' })).toBeVisible()
  const row = rowOf(page, '币安 公开行情')
  await expect(row).toBeVisible()
  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await expect(form(page).getByRole('alert')).toContainText('网页版存不了 API Key')
  await expect(form(page).getByLabel('API Key', { exact: true })).toBeDisabled()
  await expect(saveButton(page)).toBeDisabled()
})

test('无障碍：列表、添加表单（带错误）、实盘行没有新的 axe 违规，文字对比度够', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  const row = await addOkx(page)
  await connect(page, row)
  await row.getByRole('button', { name: '账户概览' }).click()
  expect(await a11yProblems(page, 'connection-list')).toEqual([])
  expect(await lowContrast(page, '.kc-conn-list'), '列表').toEqual([])

  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await typeKeys(page, WRONG)
  await saveButton(page).click()
  await expect(form(page).getByRole('alert')).toContainText('API Key 不对')
  expect(await a11yProblems(page, 'connection-form')).toEqual([])
  expect(await lowContrast(page, '.kc-conn-list'), '表单带错误').toEqual([])
  for (const input of await form(page).locator('input:not([aria-hidden])').all())
    await expect(input).toHaveAccessibleName(/\S/)
})

test('从品种搜索来（#1652）：打开连接窗就在添加表单里，预选搜索窗点的提供方；不带 add 时表单不开', async ({ page }) => {
  const { handoff } = await startAll()
  await open(page, handoff)
  await expect(form(page)).toHaveCount(0)
  // 币安公开行情没有密钥框：表单落在币安上，而不是默认的第一个提供方 OKX。
  await page.goto('/agents.html?connections&page=connections&service&add=binance')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  await expect(form(page)).toBeVisible()
  await expect(form(page).getByLabel('API Key', { exact: true })).toHaveCount(0)
  // 不预选：第一个提供方 OKX，要 Key。
  await page.goto('/agents.html?connections&page=connections&service&add')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  await expect(form(page).getByLabel('API Key', { exact: true })).toBeVisible()
})
