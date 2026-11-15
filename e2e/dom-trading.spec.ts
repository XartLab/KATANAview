// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { waitFrames } from './settle'

let fake: FakeOkx | null = null
let service: ChildProcess | null = null
let dir = ''

async function startOkxService(): Promise<Handoff> {
  fake ??= await startFakeOkx()
  fake.account.setConfig({ perm: 'read_only,trade' })
  if (!dir) {
    dir = join(tmpdir(), `katana-e2e-okx-ui-${randomUUID()}`)
    await mkdir(dir, { mode: 0o700 })
    await mkdir(join(dir, 'data'))
  }
  const handoffFile = join(dir, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: APP_ORIGIN,
        KATANA_DATA_DIR: join(dir, 'data'),
        KATANA_OKX: 'fake',
        KATANA_OKX_FAKE_URL: fake.url,
        KATANA_OKX_FAKE_WS: fake.wsUrl,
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
  return handoff
}

async function stopOkxService() {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
}

test.afterEach(async () => {
  await stopOkxService()
  await fake?.close()
  fake = null
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

// 盘口点价下单（#1700，模块级）：整个应用连真服务进程（KATANA_OKX=fake、带数据目录）与测试进程里的假 OKX（权限含交易），全程只走界面。
// 盘口画在 Worker 的画布上，页面读不了它的字，所以：点哪一档按画布几何算（买一在中间那一行、每行 20px、档距取自品种与价格，
// 与 src/panels/kit/grouping.ts 同一份算法），挂单显示读读屏摘要里的「我的挂单」与画布像素（挂单格按买卖着色）。
// 假 OKX 只证明我们按这套格式发、按这套格式读，真 OKX 要本机用模拟盘密钥实测（没有测）。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 1000 } })

const INST = 'BTC-USDT-SWAP'
const clean = (texts: string[]) => texts.map((text) => text.replace(/\s+/g, ' ').trim())
const rowsOf = async (panel: Locator) =>
  clean(
    await Promise.all(
      (
        await panel
          .getByRole('row')
          .filter({ has: panel.page().getByRole('gridcell') })
          .all()
      ).map((row) => row.innerText()),
    ),
  )
const writes = (path: string) => fake!.account.writes().filter((item) => item.path === path)

async function openWithService(page: Page, handoff: Handoff) {
  await page.addInitScript(
    (endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    },
    { url: handoff.url, token: handoff.token },
  )
  await openApp(page)
}

/** 盘口一档是多少美元：品种最小价位 0.1、价格 6 万上下，自动档位取 50 个最小价位（src/panels/kit/grouping.ts 的 defaultGrouping）。 */
const STEP = 5
const BID = 60000

async function connectAndOpenDom(page: Page) {
  const accounts = page.getByRole('region', { name: /^账户/ })
  await page.getByRole('tab', { name: /^账户/ }).click()
  await accounts.getByRole('button', { name: '连接交易账户' }).click()
  const dialog = page.getByRole('dialog')
  const card = dialog.getByRole('button', { name: 'OKX 模拟盘', exact: true })
  if (await card.isVisible().catch(() => false)) await card.click()
  const form = dialog.getByRole('form', { name: '添加连接' })
  await form.getByLabel('API Key', { exact: true }).fill(FAKE_CREDENTIALS.apiKey)
  await form.getByLabel('Secret', { exact: true }).fill(FAKE_CREDENTIALS.apiSecret)
  await form.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await form.getByRole('button', { name: '连接', exact: true }).click()
  await expect(accounts).toContainText('OKX 模拟盘', { timeout: 20_000 })
  const chart = page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()
  await chart
    .getByRole('button', { name: /选择品种/ })
    .first()
    .click()
  await page.keyboard.type('BTCUSDT')
  await page.getByRole('button', { name: /^BTCUSDT OKX 永续/ }).click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).click()
  await page
    .getByRole('menu', { name: '新面板' })
    .getByRole('menuitem', { name: /^市场深度/ })
    .click()
}

test('盘口点价下单：点价挂单、拖动改价、撤单、止损（条件单）改价撤单、撤全部、成交出持仓；锁着只许减仓（撤单、平仓可用，下新单不可用）', async ({
  page,
}) => {
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handoff = await startOkxService()
  fake!.setBook(
    INST,
    [
      ['60000', '5'],
      ['59990', '3'],
      ['59980', '2'],
      ['59970', '2'],
      ['59960', '1'],
    ],
    [
      ['60010', '4'],
      ['60020', '3'],
      ['60030', '2'],
      ['60040', '2'],
      ['60050', '1'],
    ],
  )
  await openWithService(page, handoff)
  await connectAndOpenDom(page)

  const rows = page.locator('.kc-dom-rows')
  const dom = page.getByRole('group', { name: /BTCUSDT\.P 市场深度$/ })
  const bar = page.getByRole('group', { name: '盘口交易' })
  await expect(dom).toBeAttached()
  await expect(rows.locator('canvas')).toBeVisible()
  // 买一 60000 在中间那一行；行高 20px；往上价高
  const geometry = async () => {
    const box = (await rows.boundingBox())!
    const middle = Math.floor(Math.ceil(box.height / 20) / 2)
    const column = async (name: string) => {
      const head = (await page.locator('.kc-dom-head > span', { hasText: new RegExp(`^${name}$`) }).boundingBox())!
      return { left: head.x, width: head.width, mid: head.x + head.width / 2 }
    }
    const y = (price: number) => box.y + (middle - (price - BID) / STEP) * 20 + 10
    return { box, column, y }
  }
  const click = async (name: string, price: number, offset = 0) => {
    const g = await geometry()
    const c = await g.column(name)
    await page.mouse.click(c.mid + offset, g.y(price))
  }
  /** 「我的挂单」列里某一档那一格有没有色（挂单格整格按买卖着色，没挂单是底色）。 */
  const mineInk = async (price: number) => {
    // 指针停在哪一行那一行会淡淡提亮：量之前把指针挪到盘口外
    await page.mouse.move(2, 2)
    const g = await geometry()
    const c = await g.column('我的挂单')
    const png = (await rows.screenshot({ scale: 'css' })).toString('base64')
    return page.evaluate(
      async ({ data, x, y, width }) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const g2 = canvas.getContext('2d')!
        g2.drawImage(bitmap, 0, 0)
        const back = g2.getImageData(2, 2, 1, 1).data
        const { data: pixels } = g2.getImageData(Math.round(x), Math.round(y) - 6, Math.round(width), 12)
        let far = 0
        for (let at = 0; at < pixels.length; at += 4)
          if (
            Math.abs(pixels[at]! - back[0]!) +
              Math.abs(pixels[at + 1]! - back[1]!) +
              Math.abs(pixels[at + 2]! - back[2]!) >
            40
          )
            far += 1
        return far
      },
      { data: png, x: c.left - g.box.x + 2, y: g.y(price) - g.box.y, width: c.width - 4 },
    )
  }
  const orders = page.getByRole('region', { name: /^订单/ })
  const positions = page.getByRole('region', { name: /^仓位/ })
  const confirm = async (button: '买入' | '卖出') =>
    page
      .getByRole('dialog', { name: /^确认/ })
      .getByRole('button', { name: button, exact: true })
      .click()
  await page.getByRole('tab', { name: /^订单/ }).click()

  // 1. 默认数量是最小下单量 0.01；买价下方 59975 点买单列：弹确认，确认后假 OKX 收到 59975 的限价买单
  await expect(bar.getByRole('textbox', { name: '数量' })).toHaveValue('0.01')
  expect(await mineInk(59975)).toBe(0)
  await click('买单', 59975)
  await confirm('买入')
  await expect.poll(() => writes('/api/v5/trade/order').length, { timeout: 20_000 }).toBe(1)
  expect(writes('/api/v5/trade/order')[0]!.body).toMatchObject({ instId: INST, side: 'buy', px: '59975', sz: '1' })
  await expect
    .poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 })
    .toMatch(/59,975.*0\.01|0\.01.*59,975/)
  // 盘口该价位显示挂单：读屏摘要写了「买 限价 0.01 @ 59975.0」，那一格有颜色
  await expect(dom).toHaveAccessibleDescription(/我的挂单：买 限价 0\.01 @ 59975\.0/, { timeout: 20_000 })
  await expect.poll(() => mineInk(59975)).toBeGreaterThan(100)

  // 2. 拖到 59965：假 OKX 收到改单（不是撤了重下），挂单格搬到新价位
  {
    const g = await geometry()
    const c = await g.column('我的挂单')
    await page.mouse.move(c.mid - 20, g.y(59975))
    await page.mouse.down()
    await page.mouse.move(c.mid - 20, g.y(59970), { steps: 4 })
    await page.mouse.move(c.mid - 20, g.y(59965), { steps: 4 })
    await page.mouse.up()
  }
  await expect.poll(() => writes('/api/v5/trade/amend-order').length, { timeout: 20_000 }).toBe(1)
  expect(writes('/api/v5/trade/amend-order')[0]!.body).toMatchObject({ newPx: '59965' })
  expect(writes('/api/v5/trade/cancel-order')).toHaveLength(0)
  await expect(dom).toHaveAccessibleDescription(/买 限价 0\.01 @ 59965\.0/, { timeout: 20_000 })
  await expect.poll(() => mineInk(59975)).toBe(0)
  await expect.poll(() => mineInk(59965)).toBeGreaterThan(100)
  await expect.poll(async () => (await rowsOf(orders)).join('\n')).toMatch(/59,965/)

  // 3. 点叉撤单：格子最右一截
  {
    const g = await geometry()
    const c = await g.column('我的挂单')
    await page.mouse.click(c.left + c.width - 8, g.y(59965))
  }
  await expect.poll(() => writes('/api/v5/trade/cancel-order').length, { timeout: 20_000 }).toBe(1)
  await expect(dom).not.toHaveAccessibleDescription(/我的挂单/, { timeout: 20_000 })
  await expect.poll(() => mineInk(59965)).toBe(0)

  // 4. 市价另一侧：卖单列点买价下方 59995 是卖止损，走 OKX 条件单（order-algo，触发后市价），不走普通下单；
  //    委托表与盘口都显示它，拖到 59990 走 amend-algos，点叉走 cancel-algos
  await click('卖单', 59995)
  await confirm('卖出')
  await expect.poll(() => writes('/api/v5/trade/order-algo').length, { timeout: 20_000 }).toBe(1)
  expect(writes('/api/v5/trade/order-algo')[0]!.body).toMatchObject({
    instId: INST,
    side: 'sell',
    ordType: 'trigger',
    triggerPx: '59995',
    orderPx: '-1',
    sz: '1',
  })
  expect(writes('/api/v5/trade/order')).toHaveLength(1)
  await expect(dom).toHaveAccessibleDescription(/我的挂单：卖 止损 0\.01 @ 59995\.0/, { timeout: 20_000 })
  await expect.poll(async () => (await rowsOf(orders)).join('\n'), { timeout: 20_000 }).toMatch(/59,995/)
  {
    const g = await geometry()
    const c = await g.column('我的挂单')
    await page.mouse.move(c.mid - 20, g.y(59995))
    await page.mouse.down()
    await page.mouse.move(c.mid - 20, g.y(59990), { steps: 4 })
    await page.mouse.up()
  }
  await expect.poll(() => writes('/api/v5/trade/amend-algos').length, { timeout: 20_000 }).toBe(1)
  expect(writes('/api/v5/trade/amend-algos')[0]!.body).toMatchObject({ newTriggerPx: '59990' })
  await expect(dom).toHaveAccessibleDescription(/卖 止损 0\.01 @ 59990\.0/, { timeout: 20_000 })
  {
    const g = await geometry()
    const c = await g.column('我的挂单')
    await page.mouse.click(c.left + c.width - 8, g.y(59990))
  }
  await expect.poll(() => writes('/api/v5/trade/cancel-algos').length, { timeout: 20_000 }).toBe(1)
  await expect(dom).not.toHaveAccessibleDescription(/我的挂单/, { timeout: 20_000 })
  expect(writes('/api/v5/trade/order')).toHaveLength(1)

  // 5. 挂两张买单（59975、59965），撤全部：两张都撤
  await click('买单', 59975)
  await confirm('买入')
  await click('买单', 59965)
  await confirm('买入')
  await expect(dom).toHaveAccessibleDescription(/@ 59975\.0.*@ 59965\.0|@ 59965\.0.*@ 59975\.0/, { timeout: 20_000 })
  await bar.getByRole('button', { name: '撤全部' }).click()
  await expect.poll(() => writes('/api/v5/trade/cancel-order').length, { timeout: 20_000 }).toBe(3)
  await expect(dom).not.toHaveAccessibleDescription(/我的挂单/, { timeout: 20_000 })

  // 6. 卖单列点 60030（卖价上方）挂卖单，假 OKX 让它成交：交易条顶部显示空头 0.01
  await click('卖单', 60030)
  await confirm('卖出')
  await expect.poll(() => writes('/api/v5/trade/order').length, { timeout: 20_000 }).toBe(4)
  expect(writes('/api/v5/trade/order')[3]!.body).toMatchObject({ side: 'sell', px: '60030', sz: '1' })
  fake!.account.fill('FO4', { tradeId: 'T-DOM-1', px: '60030', sz: '1' })
  // 假 OKX 的手动成交不改它的持仓表：补上空头 1 张，后面的只减仓买单才收得下
  fake!.account.setPosition({ posId: `P-${INST}-net`, instId: INST, posSide: 'net', pos: '-1', avgPx: '60030' })
  await expect(bar.getByRole('status', { name: '当前持仓' })).toContainText(/空 0\.01.*60,030/, { timeout: 20_000 })
  await page.getByRole('tab', { name: /^仓位/ }).click()
  await expect.poll(async () => (await rowsOf(positions)).join('\n'), { timeout: 20_000 }).toMatch(/0\.01/)

  // 7. 再挂一张买单 59975（留着给锁着时撤），然后锁交易锁
  await click('买单', 59975)
  await confirm('买入')
  await expect.poll(() => writes('/api/v5/trade/order').length, { timeout: 20_000 }).toBe(5)
  await expect(dom).toHaveAccessibleDescription(/我的挂单：买 限价 0\.01 @ 59975\.0/, { timeout: 20_000 })

  // 8. 交易锁锁着（只许减仓，#1702）：只灰会加风险的（数量、点价下新单、反手），撤单与平仓照常可用；点盘口不发请求
  await page.getByRole('button', { name: '交易锁' }).click()
  await expect(bar).toContainText('交易已锁定，只许减仓', { timeout: 20_000 })
  await expect(bar.getByRole('textbox', { name: '数量' })).toBeDisabled()
  await expect(bar.getByRole('button', { name: '反手' })).toBeDisabled()
  await expect(bar.getByRole('button', { name: '平仓' })).toBeEnabled()
  await expect(bar.getByRole('button', { name: '撤全部' })).toBeEnabled()
  const before = fake!.account.writes().length
  await click('买单', 59985)
  await click('卖单', 60040)
  // browser-practice-allow fixed-wait: 证明锁着时点单 1.5 秒内没有弹确认框也没有写请求（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(1500)
  await expect(page.getByRole('dialog', { name: /^确认/ })).toHaveCount(0)
  expect(fake!.account.writes()).toHaveLength(before)
  // 锁着撤单：点叉，假 OKX 收到撤单
  {
    const g = await geometry()
    const c = await g.column('我的挂单')
    await page.mouse.click(c.left + c.width - 8, g.y(59975))
  }
  await expect.poll(() => writes('/api/v5/trade/cancel-order').length, { timeout: 20_000 }).toBe(4)
  await expect(dom).not.toHaveAccessibleDescription(/我的挂单/, { timeout: 20_000 })
  // 锁着平仓：确认框，确认后发只减仓的买单，持仓清零
  await bar.getByRole('button', { name: '平仓' }).click()
  await page.getByRole('dialog', { name: '平仓' }).getByRole('button', { name: '平仓', exact: true }).click()
  await expect.poll(() => writes('/api/v5/trade/order').length, { timeout: 20_000 }).toBe(6)
  expect(writes('/api/v5/trade/order')[5]!.body).toMatchObject({ side: 'buy', sz: '1', reduceOnly: true })
  await expect(bar.getByRole('status', { name: '当前持仓' })).toHaveText('无持仓', { timeout: 20_000 })
  // 解锁后才能下新单
  await page.getByRole('button', { name: '交易锁' }).click()
  await expect(bar.getByRole('textbox', { name: '数量' })).toBeEnabled({ timeout: 20_000 })

  expect(errors).toEqual([])
})

test('图上交易：交易所账户的挂单线拖动改价、点叉撤单', async ({ page }) => {
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handoff = await startOkxService()
  fake!.setBook(INST, [['60000', '5']], [['60010', '4']])
  await openWithService(page, handoff)
  await connectAndOpenDom(page)
  // 图上的行情（假 OKX 的 K 线）在 1000 上下：用下单面板挂一张 1020 的买单，线才落在图的可见范围里
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name: '下单面板', exact: true }).click()
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  await ticket.getByRole('button', { name: '限价', exact: true }).click()
  await ticket.getByLabel('限价', { exact: true }).fill('1020')
  // 数量单位默认是「张」：BTCUSDT.P 一张 0.01 BTC、最小下单量 1 张，所以 2 张 = 0.02 BTC（线上显示按币数）
  await ticket.getByLabel('数量', { exact: true }).fill('2')
  await ticket.getByRole('button', { name: /^买入 BTCUSDT\.P/ }).click()
  await page
    .getByRole('dialog', { name: /^确认/ })
    .getByRole('button', { name: '买入', exact: true })
    .click()
  await expect.poll(() => writes('/api/v5/trade/order').length, { timeout: 20_000 }).toBe(1)
  await page.getByRole('tab', { name: /^BTCUSDT\.P$/ }).click()
  const lines = page.getByRole('list', { name: '图上的交易线' })
  await expect(lines).toContainText('买 限价 0.02', { timeout: 20_000 })

  // 找线的位置：价格轴上的绿色标签有两块（最新价 1026、这张买单 1020），买单的在下面
  const lineY = async () => {
    await page.mouse.move(2, 2)
    const png = (await page.screenshot({ scale: 'css' })).toString('base64')
    return page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const g = canvas.getContext('2d')!
      g.drawImage(bitmap, 0, 0)
      const column = g.getImageData(979, 0, 1, bitmap.height).data
      const runs: number[] = []
      let start = -1
      for (let y = 0; y <= bitmap.height; y += 1) {
        const at = y * 4
        const green = y < bitmap.height && column[at + 1]! > 150 && column[at]! < 140 && column[at + 2]! < 160
        if (green && start < 0) start = y
        if (!green && start >= 0) {
          if (y - start > 8) runs.push((start + y) / 2)
          start = -1
        }
      }
      return runs
    }, png)
  }
  const [lastY, orderY] = await lineY()
  expect(orderY).toBeGreaterThan(lastY!)
  const plot = (await page.locator('.kc-chart-plot').first().boundingBox())!

  // 拖线改价：往下拖 30 像素，价变低，假 OKX 收到改单
  await page.mouse.move(plot.x + 400, orderY!)
  await page.mouse.down()
  await page.mouse.move(plot.x + 400, orderY! + 15, { steps: 4 })
  await page.mouse.move(plot.x + 400, orderY! + 30, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => writes('/api/v5/trade/amend-order').length, { timeout: 20_000 }).toBe(1)
  const moved = Number((writes('/api/v5/trade/amend-order')[0]!.body as { newPx: string }).newPx)
  expect(moved).toBeLessThan(1020)
  expect(moved).toBeGreaterThan(1000)
  expect(writes('/api/v5/trade/cancel-order')).toHaveLength(0)
  await page.getByRole('tab', { name: /^订单/ }).click()
  await expect
    .poll(async () => (await rowsOf(page.getByRole('region', { name: /^订单/ }))).join('\n'), { timeout: 20_000 })
    .toContain(moved.toLocaleString('en-US', { minimumFractionDigits: 1 }))

  // 点线上标签条的 ✕ 撤单
  const [, movedY] = await lineY()
  await page.mouse.move(plot.x + 137, movedY!, { steps: 3 })
  await waitFrames(page, 6)
  await page.mouse.click(plot.x + 137, movedY!)
  await expect.poll(() => writes('/api/v5/trade/cancel-order').length, { timeout: 20_000 }).toBe(1)
  await expect(lines).toHaveCount(0, { timeout: 20_000 })
  expect(errors).toEqual([])
})
