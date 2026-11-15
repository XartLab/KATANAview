// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, adoptLane, dropLane, keepLane, laneOfPage, openPanel, setTime } from './support'

// 交易在服务里（决策记录 0029 PR3 的验收）：锁与限额不在页面里（清存储还在）、页面外的连接绕不过锁、浏览器不开时 Agent 的待确认照样入队。
// 页面里的 WebSocket 用发现到的地址和 token 自己开，和前端的链路一样换票据；它不是前端的客户端，只发线路上的原始帧。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const QTY = '0.01'

type Raw = { url: string; token: string }

/** 在 page 里用 token 开一条自己的 WebSocket，发一个 op，回第一条 data 的 body；回 error 帧时回 `{ fault: code }`。 */
const rawRequest = (page: Page, endpoint: Raw, op: string, params: Record<string, unknown>) =>
  page.evaluate(
    async ([target, name, args]) => {
      const { url, token } = target as Raw
      const reply = await fetch(`${url}/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      if (!reply.ok) throw new Error(`换票据回了 ${reply.status}`)
      const { ticket } = (await reply.json()) as { ticket: string }
      const socket = new WebSocket(`${url.replace(/^http/, 'ws')}/ws`, ['katana.v6', `ticket.${ticket}`])
      return await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('等不到回答')), 10_000)
        socket.onerror = () => reject(new Error('WebSocket 出错'))
        socket.onopen = () => socket.send(JSON.stringify({ type: 'open', id: '1', op: name, params: args }))
        socket.onmessage = (event) => {
          const frame = JSON.parse(String(event.data)) as { type: string; id?: string; body?: unknown; code?: string }
          if (frame.id !== '1') return
          if (frame.type === 'data' || frame.type === 'error') {
            clearTimeout(timer)
            socket.close()
            resolve(frame.type === 'data' ? frame.body : { fault: frame.code })
          }
        }
      })
    },
    [endpoint, op, params] as const,
  )

const cid = () => `e2e-${Math.random().toString(36).slice(2)}-${Date.now()}`
const orderCount = (page: Page) =>
  page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'orders' }).then((rows) => rows.length))
const netQty = (page: Page, account: string) =>
  page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account)

const startReplay = (page: Page) => page.evaluate((s) => window.panelHarness.replay(s, 10, 'harness', 'all'), START)
const openAccount = (page: Page) =>
  page.evaluate(async () => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: '回放账户',
      instrument: 'SIM1USDT-PERP.SIM',
      currency: 'USDT',
      initialCash: '10000',
      commissionRate: '0.0004',
    })
    if (!result.ok) throw new Error(result.message)
    return result.id!
  })
const buyMarket = (page: Page, account: string) =>
  page.evaluate(
    ([id, qty]) =>
      window.panelHarness.execution.place({
        account: id,
        instrument: 'SIM1USDT-PERP.SIM',
        side: 'buy',
        type: 'market',
        qty,
      }),
    [account, QTY],
  )

test.describe('交易在服务里', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 780 })
  })

  test('trading-survives-clearing-storage: 设限额、锁交易；清 localStorage 与 IndexedDB 后刷新，限额和锁还在', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'riskManager', width: 1000, height: 700, persistLedger: true })
    const pane = page.locator('#pane')
    await startReplay(page)
    await openAccount(page)
    await pane.getByRole('button', { name: '给回放账户添加限额' }).click()
    const dialog = page.getByRole('dialog', { name: /添加限额/ })
    await dialog.getByRole('spinbutton', { name: '日亏限额额度' }).fill('5')
    await dialog.getByRole('button', { name: /下一步/ }).click()
    await dialog.getByRole('button', { name: '确认设置' }).click()
    await expect(pane.getByTestId('limit-dailyLoss')).toContainText('5.00 USDT')
    expect(await page.evaluate(() => window.panelHarness.execution.setLocked(true))).toMatchObject({ ok: true })
    await expect.poll(() => page.evaluate(() => window.agent!.execution.status().locked)).toBe(true)

    // 把浏览器这一头的存储清光：localStorage 与所有 IndexedDB
    await page.evaluate(async () => {
      localStorage.clear()
      sessionStorage.clear()
      const names = ((await indexedDB.databases?.()) ?? []).map((db) => db.name!).filter(Boolean)
      await Promise.all(
        names.map(
          (name) =>
            new Promise<void>((resolve) => {
              const request = indexedDB.deleteDatabase(name)
              request.onsuccess = request.onerror = request.onblocked = () => resolve()
            }),
        ),
      )
    })
    await page.reload()
    await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })

    await expect.poll(() => page.evaluate(() => window.agent!.execution.status().locked)).toBe(true)
    await expect(pane.getByTestId('limit-dailyLoss')).toContainText('5.00 USDT')
  })

  test('trading-raw-socket-locked: 锁上后页面外自己开的连接直接发 order.place 回 locked，委托不多一行、回放里没有成交', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'trades', symbol: null, width: 900, height: 260 })
    const endpoint = laneOfPage(page).endpoint
    await startReplay(page)
    const account = await openAccount(page)
    await page.evaluate(() => window.panelHarness.execution.setLocked(true))
    await expect.poll(() => page.evaluate(() => window.agent!.execution.status().locked)).toBe(true)
    const before = await orderCount(page)
    const request = { account, instrument: SIM1, side: 'buy', type: 'market', qty: QTY }

    expect(await rawRequest(page, endpoint, 'order.place', { cid: cid(), request })).toMatchObject({
      ok: false,
      code: 'locked',
    })
    await setTime(page, FIXED_TIME + 24_000)
    expect(await orderCount(page)).toBe(before)
    expect(await netQty(page, account)).toBe('0')

    // 解锁以后同样的原始帧就进去了：上面拒的是锁，不是这条连接发不了单
    await page.evaluate(() => window.panelHarness.execution.setLocked(false))
    expect(await rawRequest(page, endpoint, 'order.place', { cid: cid(), request })).toMatchObject({ ok: true })
    await setTime(page, FIXED_TIME + 30_000)
    await expect.poll(() => netQty(page, account), { timeout: 30_000 }).toBe(QTY)
  })

  test('trading-agent-page-closed: 页面关着，agent 连接提交减仓单成功、开仓单被锁拒；重开页面看到待确认 1，接受后在回放账户成交', async ({
    page,
    browser,
  }) => {
    await openPanel(page, { kind: 'trades', symbol: null, width: 900, height: 260 })
    await startReplay(page)
    const account = await openAccount(page)
    await buyMarket(page, account)
    await setTime(page, FIXED_TIME + 24_000)
    await expect.poll(() => netQty(page, account), { timeout: 30_000 }).toBe(QTY)
    await page.evaluate(() => window.panelHarness.execution.setLocked(true))
    await expect.poll(() => page.evaluate(() => window.agent!.execution.status().locked)).toBe(true)

    // 页面关掉，车道留着（服务里的锁、账户、待确认都在）
    const lane = keepLane(page)
    await page.close()
    const context = await browser.newContext()
    try {
      const other = await context.newPage()
      await other.goto('/panel.html?kind=trades&connect=off')
      const agent: Raw = { url: lane.endpoint.url, token: lane.agentToken }
      const reduce = { account, instrument: SIM1, side: 'sell', type: 'market', qty: '0.005' }
      const open = { account, instrument: SIM1, side: 'buy', type: 'market', qty: QTY }
      expect(
        await rawRequest(other, agent, 'pending.submit', { cid: cid(), request: open, note: '加仓', agent: 'e2e' }),
      ).toMatchObject({
        ok: false,
        code: 'locked',
      })
      expect(
        await rawRequest(other, agent, 'pending.submit', { cid: cid(), request: reduce, note: '减仓', agent: 'e2e' }),
      ).toMatchObject({
        ok: true,
      })
      // agent 角色没有直接下单的 op
      expect(await rawRequest(other, agent, 'order.place', { cid: cid(), request: reduce })).toMatchObject({
        fault: 'forbidden',
      })
      await other.close()

      // 重开页面（接着用这条车道）：待确认 1，锁还在；接受后减仓单在回放账户成交
      const reopened = await context.newPage()
      await adoptLane(reopened, lane)
      await openPanel(reopened, { kind: 'trades', symbol: null, width: 900, height: 260 })
      await expect
        .poll(() => reopened.evaluate(() => window.agent!.execution.status()))
        .toEqual({ locked: true, pending: 1 })
      const pendingId = await reopened.evaluate(() => window.panelHarness.execution.store.state.pending[0]!.id)
      expect(await reopened.evaluate((id) => window.panelHarness.execution.acceptPending(id), pendingId)).toMatchObject(
        { ok: true },
      )
      await startReplay(reopened)
      await setTime(reopened, FIXED_TIME + 60_000)
      await expect.poll(() => netQty(reopened, account), { timeout: 30_000 }).toBe('0.005')
    } finally {
      await context.close()
      await dropLane(lane)
    }
  })
})
