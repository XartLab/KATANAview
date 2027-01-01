// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort, type Account, type InstrumentInput, type Order } from '@katanaview/ledger'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { Venue, VenueOrderIn, VenueUpdate } from './types.ts'
import { EXIT_REPLACEMENTS_KEY, pendingReplacementOrderIds } from './venue-exits.ts'
import type { ExchangeIdentity, VenueSnapshot } from './venue-reports.ts'

// 换止损统一不变式的随机故障性质测试（#3651，fast-check）：
// 在每一步随机插入停机重启、断线重连、撤单失败、查单核实失败、新单被拒、用户在交易所手动撤单、按交易锁，
// 每一步和最终静默态都验证两条总规则：
//  1. 任何时刻（除非用户自己把两组止损都撤了），交易所至少有一组完整的止损；撤任何一张单前，另一组必须完整且在交易所挂着。
//  2. 退回方向（未提交前中止、被拒或按锁）绝不撤旧止损，止损不会比原来更松；用户手动撤光两组时必须明确标出仓位没有止损（lostStop）。

const PERP = 'BTCUSDT-PERP.OKX'
const SPEC: InstrumentInput = {
  ref: PERP,
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.01',
  minQty: '0.01',
}
const T0 = Date.UTC(2026, 10, 7, 12, 0, 0)
const IDENTITY: ExchangeIdentity = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX 1', currency: 'USDT' }

type ExchangeUnit = {
  key: string
  ids: string[]
  stopPrice: number | null
  side: 'old' | 'new'
  state: 'live' | 'canceled' | 'rejected'
}

type QueuedMsg =
  | { kind: 'submit'; unitKey: string; ids: string[]; reject: boolean }
  | { kind: 'cancel'; unitKey: string; ids: string[]; fail: boolean }
  | { kind: 'verify'; ids: string[] }
  | { kind: 'userCancel'; unitKey: string; ids: string[] }

type Action =
  | { kind: 'deliver' }
  | { kind: 'lock' }
  | { kind: 'disconnect' }
  | { kind: 'reconnect' }
  | { kind: 'restart' }
  | { kind: 'toggleCancelFail' }
  | { kind: 'toggleVerifyFail' }
  | { kind: 'toggleSubmitReject' }
  | { kind: 'userCancelOld'; index: number; delayed?: boolean }
  | { kind: 'userCancelNew'; index: number; delayed?: boolean }
  | { kind: 'tick' }

type Scenario = {
  /** 1 档（放松 58000 -> 55000 或收紧 58000 -> 59000）或 2 档分档换止损。 */
  mode: 'loosen1' | 'tighten1' | 'split2'
  actions: Action[]
}

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 5, arbitrary: fc.constant({ kind: 'deliver' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'lock' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'disconnect' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'reconnect' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'restart' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'toggleCancelFail' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'toggleVerifyFail' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'toggleSubmitReject' as const }) },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('userCancelOld' as const), index: fc.nat(1), delayed: fc.boolean() }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('userCancelNew' as const), index: fc.nat(1), delayed: fc.boolean() }),
  },
  { weight: 3, arbitrary: fc.constant({ kind: 'tick' as const }) },
)

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  mode: fc.constantFrom<'loosen1' | 'tighten1' | 'split2'>('loosen1', 'tighten1', 'split2'),
  actions: fc.array(actionArb, { minLength: 6, maxLength: 20 }),
})

const snapshot = (at: number): VenueSnapshot => ({
  orders: [],
  fills: [],
  positions: [{ instrument: PERP, qty: '2', avgPrice: '60000' }],
  balances: null,
  hedge: false,
  at,
})

async function runScenario(scenario: Scenario) {
  const port = createMemoryPort()
  const storageMap = new Map<string, string>()
  const storage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => void storageMap.set(key, value),
  }
  let counter = 0
  let now = T0 + 1_000
  let online = true
  let cancelFails = false
  let verifyFails = false
  let submitRejects = false
  let phase: 'init' | 'replacing' = 'init'
  let committed = false
  let abortedBeforeCommit = false
  let confirmedNewUnits = 0
  const totalNewUnits = scenario.mode === 'split2' ? 2 : 1

  const units = new Map<string, ExchangeUnit>()
  const orderToUnit = new Map<string, string>()
  const userCanceledUnits = new Set<string>()
  const queue: QueuedMsg[] = []

  const oldUnits = () => [...units.values()].filter((u) => u.side === 'old')
  const newUnits = () => [...units.values()].filter((u) => u.side === 'new')
  const exchangeOldComplete = () => oldUnits().length > 0 && oldUnits().every((u) => u.state === 'live')
  const exchangeNewComplete = () => newUnits().length === totalNewUnits && newUnits().every((u) => u.state === 'live')
  const liveExchangeStops = () => [...units.values()].filter((u) => u.stopPrice !== null && u.state === 'live')
  const userTouchedAny = () => userCanceledUnits.size > 0

  let ledger!: ReturnType<typeof createLedger>
  let gateway!: ReturnType<typeof createGateway>
  let activeVenue!: Venue & { verify?: () => void }
  let emitVenue!: (update: VenueUpdate) => void
  let unverified = new Set<string>()
  let replacementDone = false

  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  const accountId = () => (ledger.queryAll({ kind: 'accounts' }) as Account[])[0]!.id

  async function boot(isRestart: boolean) {
    if (isRestart) {
      gateway.dispose()
      // 生产环境 SQLite 台账通过 commitSync 在发往交易所前同步落盘（store.ts）；内存 port 只有异步 commit，
      // 模拟重启前必须 flush，否则新开的 ledger 会读到尚未落盘的旧快照而丢失已登记的新旧保护单
      await ledger.flush()
      queue.length = 0
      replacementDone = true
      if (!committed && phase === 'replacing') abortedBeforeCommit = true
    }
    ledger = createLedger({
      open: () => Promise.resolve(port),
      now: () => now,
      newId: () => `o${(counter += 1)}`,
    })
    await ledger.ready

    unverified = new Set<string>()
    if (isRestart) {
      const pending = new Set(pendingReplacementOrderIds(storage))
      for (const order of orders())
        if (pending.has(order.id) && (order.state === 'working' || order.state === 'partial')) unverified.add(order.id)
    }

    const venue: Venue & { verify?: () => void } = {
      id: 'okx',
      source: 'sim',
      nativeBracket: true,
      reduceOnly: true,
      triggerPxTypes: ['last', 'mark'],
      check: () =>
        online ? { ok: true } : { ok: false, code: 'venue', message: { id: 'test.off', message: 'Offline' } },
      now: () => now,
      configure: () => {},
      submit: (input: VenueOrderIn) => {
        const ids = input.oco
          ? [input.oco.takeProfit?.id, input.oco.stopLoss?.id].filter((id): id is string => id !== undefined)
          : [input.id]
        const stopPx = input.oco?.stopLoss?.stopPrice ?? input.stopPrice
        const unitKey = ids[0]!
        const side: 'old' | 'new' = phase === 'init' ? 'old' : 'new'
        const reject = phase === 'replacing' && submitRejects
        const unit: ExchangeUnit = {
          key: unitKey,
          ids,
          stopPrice: stopPx ? Number(stopPx) : null,
          side,
          state: reject ? 'rejected' : 'live',
        }
        units.set(unitKey, unit)
        for (const id of ids) orderToUnit.set(id, unitKey)
        queue.push({ kind: 'submit', unitKey, ids, reject })
        return { ok: true, pending: true }
      },
      amend: () => ({ ok: true, pending: true }),
      cancel: (orderId: string) => {
        const unitKey = orderToUnit.get(orderId)
        const unit = unitKey ? units.get(unitKey) : undefined
        if (unit && phase === 'replacing') {
          // 统一总规则 1 & 2：未提交的退回方向绝不撤旧止损；若另一侧没有在途晚到的用户撤单推送，撤前另一组必须在场
          const hasInflightUserCancel = (side: 'old' | 'new') =>
            queue.some((m) => m.kind === 'userCancel' && units.get(m.unitKey)?.side === side)
          if (unit.side === 'old') {
            expect(committed).toBe(true)
            if (!hasInflightUserCancel('new')) expect(exchangeNewComplete()).toBe(true)
          } else if (!hasInflightUserCancel('old')) {
            expect(exchangeOldComplete()).toBe(true)
          }
        }
        if (unit) queue.push({ kind: 'cancel', unitKey: unit.key, ids: unit.ids, fail: cancelFails })
        return { ok: true, pending: true }
      },
      knows: () => true,
      restore: () => ({ ok: true }),
      lastTime: () => now,
      watch: () => {},
      lastPrice: () => '60000',
      onUpdate: (listener) => {
        emitVenue = listener
        return () => {}
      },
      verify: () => {
        if (!online || unverified.size === 0) return
        const queued = new Set(queue.flatMap((m) => (m.kind === 'verify' ? m.ids : [])))
        const ids = [...unverified].filter((id) => !queued.has(id))
        if (ids.length > 0) queue.push({ kind: 'verify', ids })
      },
      dispose: () => {},
    }
    activeVenue = venue

    gateway = createGateway({
      ledger,
      storage,
      replay: createFakeReplayPort().port,
      specFor: (ref) => (ref === PERP ? SPEC : null),
      wallNow: () => now,
      riskPollMs: 0,
      venues: [() => venue],
      isUnverified: (id) => unverified.has(id),
      inflight: {
        before: () => {},
        after: (ids) => {
          for (const id of ids) unverified.delete(id)
        },
        unverified: (ids) => {
          for (const id of ids) unverified.add(id)
        },
      },
    })

    if (online) {
      gateway.reports.link(IDENTITY, 'connected', false)
      gateway.reports.snapshot(IDENTITY, snapshot(now))
      venue.verify?.()
    } else {
      gateway.reports.startup()
    }
  }

  function deliverMessage(msg: QueuedMsg) {
    if (!online) return
    now += 100
    if (msg.kind === 'submit') {
      const unit = units.get(msg.unitKey)!
      if (msg.reject) {
        if (!committed && phase === 'replacing') abortedBeforeCommit = true
        emitVenue({
          fills: [],
          orders: msg.ids.map((orderId) => ({
            orderId,
            state: 'rejected',
            filledQty: '0',
            avgPrice: null,
            endedAt: now,
          })),
          settled: msg.ids,
        })
        return
      }
      if (phase === 'replacing' && unit.side === 'new') {
        confirmedNewUnits += 1
        if (confirmedNewUnits === totalNewUnits && !abortedBeforeCommit && !gateway.isLocked() && exchangeNewComplete())
          committed = true
      }
      emitVenue({
        fills: [],
        orders: msg.ids.map((orderId) => ({
          orderId,
          state: unit.state === 'canceled' ? 'canceled' : 'working',
          filledQty: '0',
          avgPrice: null,
          endedAt: unit.state === 'canceled' ? now : null,
        })),
        settled: msg.ids,
      })
      return
    }
    if (msg.kind === 'cancel') {
      const unit = units.get(msg.unitKey)!
      if (msg.fail && unit.state === 'live') {
        emitVenue({
          fills: [],
          orders: [],
          cancelFailed: msg.ids.map((orderId) => ({ orderId, why: '50011 Rate limit', live: true })),
        })
        return
      }
      const alreadyGone = unit.state !== 'live'
      unit.state = 'canceled'
      emitVenue({
        fills: [],
        orders: msg.ids.map((orderId) => ({
          orderId,
          state: 'canceled',
          filledQty: '0',
          avgPrice: null,
          endedAt: now,
        })),
        ...(alreadyGone
          ? { cancelFailed: msg.ids.map((orderId) => ({ orderId, why: 'already canceled' })) }
          : { cancelConfirmed: msg.ids }),
      })
      return
    }
    if (msg.kind === 'userCancel') {
      emitVenue({
        fills: [],
        orders: msg.ids.map((orderId) => ({
          orderId,
          state: 'canceled',
          filledQty: '0',
          avgPrice: null,
          endedAt: now,
        })),
      })
      return
    }
    if (verifyFails) return
    const changedOrders: VenueUpdate['orders'] = []
    const settled: string[] = []
    for (const id of msg.ids) {
      if (!unverified.has(id)) continue
      const unitKey = orderToUnit.get(id)
      const unit = unitKey ? units.get(unitKey) : undefined
      const row = orders().find((o) => o.id === id)
      settled.push(id)
      if (!unit || !row || (row.state !== 'working' && row.state !== 'partial')) continue
      if (unit.state === 'canceled' || unit.state === 'rejected') {
        changedOrders.push({
          orderId: id,
          state: unit.state,
          filledQty: '0',
          avgPrice: null,
          endedAt: now,
        })
      }
    }
    if (settled.length > 0) emitVenue({ fills: [], orders: changedOrders, settled })
  }

  function assertStepInvariant() {
    if (phase !== 'replacing') return
    // 用户未手动撤单时，交易所每一步都至少有一组完整止损；退回方向绝不丢失原有止损
    if (!userTouchedAny()) {
      expect(exchangeOldComplete() || exchangeNewComplete()).toBe(true)
      if (!committed) expect(exchangeOldComplete()).toBe(true)
    }
  }

  await boot(false)
  // 初始挂出旧止损（58000）并确认在交易所生效
  const initStop = gateway.setProtection(accountId(), PERP, { stopLoss: '58000' }, 'ui')
  expect(initStop.ok).toBe(true)
  while (queue.length > 0) deliverMessage(queue.shift()!)
  expect(exchangeOldComplete()).toBe(true)

  // 发起换止损
  phase = 'replacing'
  const existing = orders().filter((o) => o.state === 'working')
  const started =
    scenario.mode === 'loosen1'
      ? gateway.setProtection(accountId(), PERP, { takeProfit: '65000', stopLoss: '55000' }, 'ui')
      : scenario.mode === 'tighten1'
        ? gateway.setProtection(accountId(), PERP, { takeProfit: '65000', stopLoss: '59000' }, 'ui')
        : gateway.setProtection(
            accountId(),
            PERP,
            {
              positionQty: '2',
              expectedExits: existing.map(({ id, rev }) => ({ id, rev })),
              levels: [
                { qty: '1', takeProfit: '64000', stopLoss: '57500' },
                { qty: '1', takeProfit: '65000', stopLoss: '56000' },
              ],
            },
            'ui',
          )
  expect(started.ok).toBe(true)
  const donePromise = gateway.protectionCompletion(started)
  if (donePromise) void donePromise.then(() => void (replacementDone = true))
  else replacementDone = true
  const hasPersistedPlan = () => {
    const raw = storageMap.get(EXIT_REPLACEMENTS_KEY)
    if (!raw) return false
    try {
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed) && parsed.length > 0
    } catch {
      return false
    }
  }
  const isFinished = () => replacementDone && !hasPersistedPlan()
  assertStepInvariant()

  // 随机插入故障并逐步检查不变式
  for (const action of scenario.actions) {
    await Promise.resolve()
    if (isFinished()) break
    switch (action.kind) {
      case 'deliver': {
        const next = queue.shift()
        if (next) deliverMessage(next)
        break
      }
      case 'lock': {
        if (!committed) abortedBeforeCommit = true
        gateway.setLocked(true)
        break
      }
      case 'disconnect': {
        if (online) {
          online = false
          queue.length = 0
          if (!committed) abortedBeforeCommit = true
          gateway.reports.link(IDENTITY, 'disconnected', false)
        }
        break
      }
      case 'reconnect': {
        if (!online) {
          online = true
          now += 500
          gateway.reports.link(IDENTITY, 'connected', false)
          gateway.reports.snapshot(IDENTITY, snapshot(now))
          gateway.tick()
        }
        break
      }
      case 'restart': {
        now += 500
        await boot(true)
        break
      }
      case 'toggleCancelFail': {
        cancelFails = !cancelFails
        break
      }
      case 'toggleVerifyFail': {
        verifyFails = !verifyFails
        break
      }
      case 'toggleSubmitReject': {
        submitRejects = !submitRejects
        break
      }
      case 'userCancelOld': {
        const live = oldUnits().filter((u) => u.state === 'live')
        const picked = live[action.index % Math.max(1, live.length)]
        if (picked) {
          picked.state = 'canceled'
          userCanceledUnits.add(picked.key)
          if (online) {
            if (action.delayed) {
              queue.push({ kind: 'userCancel', unitKey: picked.key, ids: picked.ids })
            } else {
              now += 50
              emitVenue({
                fills: [],
                orders: picked.ids.map((orderId) => ({
                  orderId,
                  state: 'canceled',
                  filledQty: '0',
                  avgPrice: null,
                  endedAt: now,
                })),
              })
            }
          }
        }
        break
      }
      case 'userCancelNew': {
        const live = newUnits().filter((u) => u.state === 'live')
        const picked = live[action.index % Math.max(1, live.length)]
        if (picked) {
          picked.state = 'canceled'
          userCanceledUnits.add(picked.key)
          if (online) {
            if (action.delayed) {
              queue.push({ kind: 'userCancel', unitKey: picked.key, ids: picked.ids })
            } else {
              now += 50
              emitVenue({
                fills: [],
                orders: picked.ids.map((orderId) => ({
                  orderId,
                  state: 'canceled',
                  filledQty: '0',
                  avgPrice: null,
                  endedAt: now,
                })),
              })
            }
          }
        }
        break
      }
      case 'tick': {
        now += 2_000
        activeVenue.verify?.()
        gateway.tick()
        break
      }
    }
    assertStepInvariant()
  }

  // 恢复连通与接口正常，推进到静默态并校验最终不变式
  cancelFails = false
  verifyFails = false
  submitRejects = false
  if (!online) {
    online = true
    now += 500
    gateway.reports.link(IDENTITY, 'connected', false)
    gateway.reports.snapshot(IDENTITY, snapshot(now))
  }
  for (let round = 0; round < 30; round += 1) {
    activeVenue.verify?.()
    while (queue.length > 0) deliverMessage(queue.shift()!)
    now += 35_000
    gateway.tick()
    activeVenue.verify?.()
    if (queue.length === 0 && unverified.size === 0) break
  }
  while (queue.length > 0) deliverMessage(queue.shift()!)

  const remaining = liveExchangeStops()
  if (remaining.length === 0) {
    // 唯一例外：用户手动撤光了所有止损，必须明确标出仓位没有止损（lostStop）
    expect(userTouchedAny()).toBe(true)
    expect(orders().some((row) => Boolean(row.lostStop))).toBe(true)
  } else if (!userTouchedAny()) {
    // 无人手动干预时，最终必须干净收敛到恰好一组完整止损；退回方向只能留下原来的 58000，不能更松
    const liveOldCount = oldUnits().filter((u) => u.state === 'live').length
    const liveNewCount = newUnits().filter((u) => u.state === 'live').length
    if (!committed) {
      expect(exchangeOldComplete()).toBe(true)
      expect(liveNewCount).toBe(0)
    } else {
      expect((exchangeOldComplete() && liveNewCount === 0) || (exchangeNewComplete() && liveOldCount === 0)).toBe(true)
    }
  }
  gateway.dispose()
}

describe('换止损统一不变式随机性质测试（#3651）', () => {
  it('固定复现（seed 3651, path 1:0:0:0:0）：loosen1 中途重启后按退回核实并收敛，不残留更松新止损', async () => {
    await runScenario({
      mode: 'loosen1',
      actions: [
        { kind: 'reconnect' },
        { kind: 'restart' },
        { kind: 'toggleVerifyFail' },
        { kind: 'toggleVerifyFail' },
        { kind: 'userCancelNew', index: 0 },
        { kind: 'toggleVerifyFail' },
      ],
    })
    await runScenario({
      mode: 'loosen1',
      actions: [
        { kind: 'reconnect' },
        { kind: 'restart' },
        { kind: 'toggleVerifyFail' },
        { kind: 'toggleVerifyFail' },
        { kind: 'tick' },
        { kind: 'deliver' },
      ],
    })
  })

  it('恢复撤新单在途时用户手动撤掉旧止损：等撤单回报回来后标出仓位无止损（lostStop）', async () => {
    await runScenario({
      mode: 'split2',
      actions: [
        { kind: 'tick' },
        { kind: 'restart' },
        { kind: 'deliver' },
        { kind: 'toggleVerifyFail' },
        { kind: 'toggleCancelFail' },
        { kind: 'lock' },
        { kind: 'userCancelOld', index: 0 },
      ],
    })
  })

  it('退回撤新止损期间用户手动撤旧止损且推送晚到：删计划前核实旧止损，两条路径均标无止损', async () => {
    // 路径 1（finishPlan）：按锁进入退回并撤新止损，用户在撤单回报前手动撤旧止损且推送排队晚到
    await runScenario({
      mode: 'loosen1',
      actions: [
        { kind: 'lock' },
        { kind: 'deliver' },
        { kind: 'userCancelOld', index: 0, delayed: true },
        { kind: 'deliver' },
      ],
    })
    // 路径 2（recoverReplacements）：重启核实后退回撤新止损，撤单在途时用户手动撤旧止损且推送晚到
    await runScenario({
      mode: 'loosen1',
      actions: [
        { kind: 'restart' },
        { kind: 'deliver' },
        { kind: 'userCancelOld', index: 0, delayed: true },
        { kind: 'deliver' },
      ],
    })
  })

  it('每步随机注入重启、断线、撤单/查单失败、手动撤单与交易锁：全程守住完整止损与退回不更松，全撤必告警', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        await runScenario(scenario)
      }),
      { numRuns: 150, seed: 3651 },
    )
  })
})
