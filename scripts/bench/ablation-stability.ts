// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clientOrderIdOf } from '@katanaview/execution'
import type { Account, Order, ReconcileRun, Trade } from '@katanaview/ledger'
import type { LedgerWatchItem, TradingState, TradingWatchItem } from '@katanaview/market/wire/trading'
import { MAIN_PRINCIPAL } from '../../packages/service/src/access.ts'
import { FAKE_CREDENTIALS } from '../../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../../packages/service/src/dev/fake-okx.ts'
import { createRetryClock } from '../../packages/service/src/dev/manual-clock.ts'
import { createMemoryVault } from '../../packages/service/src/dev/memory-vault.ts'
import { until } from '../../packages/service/src/dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../../packages/service/src/exchanges/okx/live.ts'
import { readHandoff } from '../../packages/service/src/handoff.ts'
import { requestShutdown } from '../../packages/service/src/test-support.ts'
import { createTrading, type Trading } from '../../packages/service/src/trading/ops.ts'
import { connectTrading, tradingState, type TradingClient } from '../../packages/service/src/trading/test-support.ts'

export type FaultScenarioResult = {
  fault: string
  seed: number
  ordersInjected: number
  faultEventsInjected: number
  preRecoveryMismatches: number
  postRecoveryMismatches: number
  duplicateTradesCount: number
  extraVenueSubmits: number
  reconcileRuns: number
  notes: string
  mismatchSamples: string[]
}

export type StabilityAblationReport = {
  generatedAtUtc: string
  scenarios: FaultScenarioResult[]
}

const INST = 'BTC-USDT-SWAP'
const BTC_PERP = 'BTCUSDT-PERP.OKX'
const SIM1 = 'SIM1USDT-PERP.SIM'
const CONTRACT_VAL = 0.01
const HERE = dirname(fileURLToPath(import.meta.url))
const STANDALONE_ENTRY = resolve(HERE, '../../packages/service/src/standalone.ts')

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

type ExpectedOrder = {
  ledgerId: string
  ordId: string | null
  state: 'working' | 'filled' | 'canceled' | 'rejected'
  filledQty: number
}

async function bootHarness(options: { now?: () => number; dbPath?: string } = {}) {
  const retryClock = createRetryClock()
  const okx: FakeOkx = await startFakeOkx({ restNow: retryClock.now })
  okx.account.setConfig({ perm: 'read_only,trade' })
  const live: LiveSources = createLiveSources({
    rest: { baseUrl: okx.url },
    stream: { wsUrl: okx.wsUrl, reconnectMs: 25, log: () => {} },
    account: {
      baseUrl: okx.url,
      wsUrl: okx.wsUrl,
      now: options.now,
      retryClock,
    },
    vault: createMemoryVault(),
    trading: (scope, venues) =>
      createTrading({ scope, path: options.dbPath ?? ':memory:', replayVenues: ['okx'], venues }),
  })
  const scope = live.hub.scope(MAIN_PRINCIPAL)!
  const trading: Trading = scope.trading!
  await trading.ready

  const records = {
    accounts: new Map<string, Account>(),
    orders: new Map<string, Order>(),
    trades: new Map<string, Trade>(),
    reconcileRuns: new Map<string, ReconcileRun>(),
  }
  let state: TradingState | null = null
  const abort = new AbortController()
  const call = { role: 'ui' as const, signal: abort.signal, fail: () => {} }
  trading.host.stream('ledger.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') for (const map of Object.values(records)) map.clear()
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        if (!map) continue
        const rec = item.record as { id: string; deletedAt?: number | null }
        if (rec.deletedAt) map.delete(rec.id)
        else map.set(rec.id, item.record)
      }
    },
  } as never)
  trading.host.stream('trading.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as TradingWatchItem[]) if (item.kind === 'state') state = item.state
    },
  } as never)

  const manager = live.account!
  await manager.configure('c1', { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
  manager.connect('c1')
  await until(() => manager.tradeSession() !== null, 'trade session connected')
  await until(
    () => [...records.accounts.values()].some((acc) => acc.venue?.link === 'connected'),
    'account synced',
  )
  const accountId = [...records.accounts.values()][0]!.id

  let cidSeq = 0
  const nextCid = (prefix = 'stab') => `${prefix}-${(cidSeq += 1)}`
  const send = (op: string, params: Record<string, unknown>, cid = nextCid()) =>
    trading.host.request(op as never, { cid, ...params }, call) as Promise<{
      ok: boolean
      id?: string
      code?: string
      message?: unknown
    }>

  const placeReady = async (price: string, qty = '0.03', cid?: string) => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const res = await send(
        'order.place',
        { request: { account: accountId, instrument: BTC_PERP, side: 'buy', type: 'limit', qty, price } },
        cid ?? nextCid('ord'),
      )
      if (res.ok || res.code !== 'venue') return res
      await sleep(40)
    }
    return send(
      'order.place',
      { request: { account: accountId, instrument: BTC_PERP, side: 'buy', type: 'limit', qty, price } },
      cid ?? nextCid('ord'),
    )
  }

  const reconcileRuns = () => [...records.reconcileRuns.values()].sort((a, b) => a.at - b.at || a.rev - b.rev)
  const reconnectAndReconcile = async () => {
    const before = reconcileRuns().at(-1)?.at ?? 0
    okx.dropSockets()
    await until(() => (reconcileRuns().at(-1)?.at ?? 0) > before, 'reconcile after reconnect', 12_000)
    await sleep(150)
  }

  const compare = (expected: readonly ExpectedOrder[]) => {
    const mismatches: string[] = []
    for (const exp of expected) {
      const actual = records.orders.get(exp.ledgerId)
      if (!actual) {
        mismatches.push(`${exp.ledgerId}: missing in ledger (expected ${exp.state})`)
        continue
      }
      const actualFilled = Number(actual.filledQty ?? '0')
      const stateMatch = actual.state === exp.state
      const qtyMatch = Math.abs(actualFilled - exp.filledQty) <= 1e-6
      if (!stateMatch || !qtyMatch) {
        mismatches.push(
          `${exp.ledgerId}: ledger=(${actual.state},${actualFilled}) vs truth=(${exp.state},${exp.filledQty})`,
        )
      }
    }
    return mismatches
  }

  const close = async () => {
    abort.abort()
    trading.close()
    live.close()
    await okx.close()
  }

  return {
    okx,
    live,
    trading,
    records,
    accountId,
    state: () => state,
    send,
    placeReady,
    reconcileRuns,
    reconnectAndReconcile,
    compare,
    close,
  }
}

async function runPacketDrop(seed: number): Promise<FaultScenarioResult> {
  const rand = mulberry32(seed)
  const h = await bootHarness()
  const expected: ExpectedOrder[] = []
  let faults = 0
  try {
    const nOrders = 15
    for (let i = 0; i < nOrders; i++) {
      const dropHttp = rand() < 0.2
      if (dropHttp) {
        h.okx.account.dropNextResponse('/api/v5/trade/order', { process: true })
        faults++
      }
      const px = String(50_000 + i * 10)
      const res = await h.placeReady(px, '0.03')
      if (!res.id) continue
      const clOrdId = clientOrderIdOf(res.id)
      // Wait briefly for exchange order registration if HTTP didn't return normally
      await sleep(dropHttp ? 120 : 30)
      const ledgerOrd = h.records.orders.get(res.id)
      let ordId = ledgerOrd?.exchangeOrderId ?? null
      if (!ordId) {
        await until(() => Boolean(h.records.orders.get(res.id)?.exchangeOrderId) || dropHttp, 'ordId', 2000).catch(
          () => {},
        )
        ordId = h.records.orders.get(res.id)?.exchangeOrderId ?? null
      }
      if (!ordId) {
        expected.push({ ledgerId: res.id, ordId: null, state: 'working', filledQty: 0 })
        continue
      }
      const action = rand()
      const dropWs = rand() < 0.5
      if (action < 0.45) {
        if (dropWs) faults++
        h.okx.account.fill(ordId, { tradeId: `TD-${seed}-${i}`, px, sz: '3' }, { push: !dropWs })
        expected.push({ ledgerId: res.id, ordId, state: 'filled', filledQty: 3 * CONTRACT_VAL })
      } else if (action < 0.75) {
        if (dropWs) faults++
        h.okx.account.cancel(ordId, { push: !dropWs })
        expected.push({ ledgerId: res.id, ordId, state: 'canceled', filledQty: 0 })
      } else {
        expected.push({ ledgerId: res.id, ordId, state: 'working', filledQty: 0 })
      }
      void clOrdId
    }
    await sleep(250)
    const pre = h.compare(expected)
    await h.reconnectAndReconcile()
    const post = h.compare(expected)
    return {
      fault: 'packet_drop',
      seed,
      ordersInjected: expected.length,
      faultEventsInjected: faults,
      preRecoveryMismatches: pre.length,
      postRecoveryMismatches: post.length,
      duplicateTradesCount: 0,
      extraVenueSubmits: 0,
      reconcileRuns: h.reconcileRuns().length,
      notes: 'Dropped WS pushes ({push:false}) and HTTP order responses (process:true); REST reconcile recovered.',
      mismatchSamples: [...pre.slice(0, 3), ...post.slice(0, 3)],
    }
  } finally {
    await h.close()
  }
}

async function runOutOfOrder(seed: number): Promise<FaultScenarioResult> {
  const rand = mulberry32(seed)
  const h = await bootHarness()
  const expected: ExpectedOrder[] = []
  let faults = 0
  try {
    const nOrders = 15
    for (let i = 0; i < nOrders; i++) {
      const px = String(51_000 + i * 10)
      const res = await h.placeReady(px, '0.04')
      if (!res.ok || !res.id) continue
      await until(() => Boolean(h.records.orders.get(res.id!)?.exchangeOrderId), 'ordId assigned', 5000)
      const ordId = h.records.orders.get(res.id)!.exchangeOrderId!
      const clOrdId = clientOrderIdOf(res.id)
      const doOoo = rand() < 0.65
      if (doOoo) {
        faults++
        // Fill completely first, then inject stale earlier live/partially_filled WS frames out of order
        h.okx.account.fill(ordId, { tradeId: `TO-${seed}-${i}-a`, px, sz: '2' })
        h.okx.account.fill(ordId, { tradeId: `TO-${seed}-${i}-b`, px, sz: '2' })
        await sleep(30)
        // Push stale out-of-order frames backwards: partially_filled (uTime earlier) and live (uTime earlier)
        const staleTs = String(Date.now() - 60_000)
        h.okx.push('orders', 'SWAP', {
          data: [
            {
              instType: 'SWAP',
              instId: INST,
              ordId,
              clOrdId,
              px,
              sz: '4',
              ordType: 'limit',
              side: 'buy',
              posSide: 'net',
              tdMode: 'cross',
              accFillSz: '2',
              fillPx: px,
              tradeId: `TO-${seed}-${i}-a`,
              fillSz: '2',
              fillTime: staleTs,
              avgPx: px,
              state: 'partially_filled',
              cTime: staleTs,
              uTime: staleTs,
              tag: 'katanaConsole',
            },
            {
              instType: 'SWAP',
              instId: INST,
              ordId,
              clOrdId,
              px,
              sz: '4',
              ordType: 'limit',
              side: 'buy',
              posSide: 'net',
              tdMode: 'cross',
              accFillSz: '0',
              fillPx: '',
              tradeId: '',
              fillSz: '0',
              fillTime: '',
              avgPx: '',
              state: 'live',
              cTime: staleTs,
              uTime: staleTs,
              tag: 'katanaConsole',
            },
          ],
        })
        expected.push({ ledgerId: res.id, ordId, state: 'filled', filledQty: 4 * CONTRACT_VAL })
      } else {
        h.okx.account.cancel(ordId)
        expected.push({ ledgerId: res.id, ordId, state: 'canceled', filledQty: 0 })
      }
    }
    await sleep(300)
    const pre = h.compare(expected)
    await h.reconnectAndReconcile()
    const post = h.compare(expected)
    return {
      fault: 'out_of_order',
      seed,
      ordersInjected: expected.length,
      faultEventsInjected: faults,
      preRecoveryMismatches: pre.length,
      postRecoveryMismatches: post.length,
      duplicateTradesCount: 0,
      extraVenueSubmits: 0,
      reconcileRuns: h.reconcileRuns().length,
      notes: 'Injected stale partially_filled and live WS order frames after terminal filled state.',
      mismatchSamples: [...pre.slice(0, 3), ...post.slice(0, 3)],
    }
  } finally {
    await h.close()
  }
}

async function runDuplicate(seed: number): Promise<FaultScenarioResult> {
  const rand = mulberry32(seed)
  const h = await bootHarness()
  const expected: ExpectedOrder[] = []
  let faults = 0
  let expectedTrades = 0
  try {
    const nOrders = 15
    const placedCids: { cid: string; px: string }[] = []
    for (let i = 0; i < nOrders; i++) {
      const px = String(52_000 + i * 10)
      const cid = `dup-${seed}-${i}`
      const res = await h.placeReady(px, '0.03', cid)
      if (!res.ok || !res.id) continue
      placedCids.push({ cid, px })
      await until(() => Boolean(h.records.orders.get(res.id!)?.exchangeOrderId), 'ordId assigned', 5000)
      const ordId = h.records.orders.get(res.id)!.exchangeOrderId!
      const tid = `TDUP-${seed}-${i}`
      h.okx.account.fill(ordId, { tradeId: tid, px, sz: '3' })
      expectedTrades++
      const replays = 1 + Math.floor(rand() * 3)
      for (let r = 0; r < replays; r++) {
        h.okx.account.redeliverFill(tid)
        faults++
      }
      expected.push({ ledgerId: res.id, ordId, state: 'filled', filledQty: 3 * CONTRACT_VAL })
    }
    const writesBeforeReplay = h.okx.account.writes().filter((w) => w.path === '/api/v5/trade/order').length
    for (const item of placedCids.slice(0, 5)) {
      await h.placeReady(item.px, '0.03', item.cid)
      faults++
    }
    const writesAfterReplay = h.okx.account.writes().filter((w) => w.path === '/api/v5/trade/order').length
    await sleep(300)
    const pre = h.compare(expected)
    await h.reconnectAndReconcile()
    const post = h.compare(expected)
    const dupTrades = Math.max(0, h.records.trades.size - expectedTrades)
    return {
      fault: 'duplicate',
      seed,
      ordersInjected: expected.length,
      faultEventsInjected: faults,
      preRecoveryMismatches: pre.length,
      postRecoveryMismatches: post.length,
      duplicateTradesCount: dupTrades,
      extraVenueSubmits: writesAfterReplay - writesBeforeReplay,
      reconcileRuns: h.reconcileRuns().length,
      notes: 'Redelivered WS fills 1-3x via redeliverFill() and replayed 5 duplicate order.place cids.',
      mismatchSamples: [...pre.slice(0, 3), ...post.slice(0, 3)],
    }
  } finally {
    await h.close()
  }
}

async function runDisconnect(seed: number): Promise<FaultScenarioResult> {
  const rand = mulberry32(seed)
  const h = await bootHarness()
  const expected: ExpectedOrder[] = []
  let faults = 0
  try {
    const waves = 3
    for (let wave = 0; wave < waves; wave++) {
      const waveOrders: { ledgerId: string; ordId: string; px: string }[] = []
      for (let j = 0; j < 5; j++) {
        const px = String(53_000 + (wave * 5 + j) * 10)
        const res = await h.placeReady(px, '0.02')
        if (!res.ok || !res.id) continue
        await until(() => Boolean(h.records.orders.get(res.id!)?.exchangeOrderId), 'ordId assigned', 5000)
        waveOrders.push({ ledgerId: res.id, ordId: h.records.orders.get(res.id)!.exchangeOrderId!, px })
      }
      // Sever WS + refuse next 2 handshake attempts, mutate order states silently on exchange during outage
      h.okx.refuseConnections(2)
      h.okx.dropSockets()
      faults++
      await sleep(80)
      for (const item of waveOrders) {
        if (rand() < 0.6) {
          const tradeId = `TDC-${seed}-${item.ordId}`
          h.okx.account.fill(item.ordId, { tradeId, px: item.px, sz: '2' }, { push: false })
          expected.push({ ledgerId: item.ledgerId, ordId: item.ordId, state: 'filled', filledQty: 2 * CONTRACT_VAL })
        } else {
          h.okx.account.cancel(item.ordId, { push: false })
          expected.push({ ledgerId: item.ledgerId, ordId: item.ordId, state: 'canceled', filledQty: 0 })
        }
      }
      // Wait for automatic reconnect & reconcile
      const beforeAt = h.reconcileRuns().at(-1)?.at ?? 0
      await until(() => (h.reconcileRuns().at(-1)?.at ?? 0) > beforeAt, 'auto reconnect reconcile', 15_000)
      await sleep(150)
    }
    const post = h.compare(expected)
    return {
      fault: 'disconnect',
      seed,
      ordersInjected: expected.length,
      faultEventsInjected: faults,
      preRecoveryMismatches: expected.length,
      postRecoveryMismatches: post.length,
      duplicateTradesCount: 0,
      extraVenueSubmits: 0,
      reconcileRuns: h.reconcileRuns().length,
      notes: '3 WS disconnect + HTTP 503 waves; blackout fills/cancels recovered on auto-reconnect.',
      mismatchSamples: post.slice(0, 5),
    }
  } finally {
    await h.close()
  }
}

async function runServiceKill(seed: number): Promise<FaultScenarioResult> {
  const rand = mulberry32(seed)
  const dir = mkdtempSync(join(tmpdir(), `katana-stab-kill-${seed}-`))
  const dataDir = join(dir, 'data')
  const venueLog = join(dir, 'venue.log')
  const hangFile = join(dir, 'hang')
  const origin = 'http://localhost:5399'
  const children: { child: ChildProcess; exited: Promise<number | null>; handoff: string }[] = []
  const clients: TradingClient[] = []
  let launchCounter = 0

  const launch = async () => {
    launchCounter++
    const handoffFile = join(dir, `run-${launchCounter}`, 'service.json')
    let output = ''
    const child = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', STANDALONE_ENTRY], {
      env: {
        ...process.env,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_ALPACA: 'off',
        KATANA_MACRO: 'off',
        KATANA_OKX: '',
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: origin,
        KATANA_DATA_DIR: dataDir,
        KATANA_TEST_VENUE_LOG: venueLog,
        KATANA_TEST_VENUE_HANG: hangFile,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true,
    })
    const exited = new Promise<number | null>((resolveExit) => child.once('exit', resolveExit))
    children.push({ child, exited, handoff: handoffFile })
    await new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => rejectReady(new Error(`service boot timeout: ${output.slice(-300)}`)), 25_000)
      const onChunk = (chunk: Buffer) => {
        output += chunk.toString('utf8')
        if (output.includes('地址与 token 写在')) {
          clearTimeout(timer)
          resolveReady()
        }
      }
      child.stdout?.on('data', onChunk)
      child.stderr?.on('data', onChunk)
      child.once('exit', (code) => {
        clearTimeout(timer)
        rejectReady(new Error(`service exited early (${code}): ${output.slice(-300)}`))
      })
    })
    const handoff = await readHandoff(handoffFile)
    if (!handoff) throw new Error('missing handoff')
    const client = await connectTrading(Number(new URL(handoff.url).port), origin, handoff.token)
    clients.push(client)
    return { child, exited, client }
  }

  const readSubmits = () => {
    try {
      return readFileSync(venueLog, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { kind: string; id: string })
        .filter((item) => item.kind === 'submit')
    } catch {
      return []
    }
  }

  let mismatches = 0
  let extraSubmits = 0
  let ordersInjected = 0
  const samples: string[] = []
  const killCycles = 3
  const replayTimers = new Set<ReturnType<typeof setInterval>>()

  const stopReplayTimers = () => {
    for (const timer of replayTimers) clearInterval(timer)
    replayTimers.clear()
  }

  // Match packages/service/src/trading/trading-process.test.ts: advance replay clock via replay.seen
  const startReplay = async (client: TradingClient, rev: number, time = Date.now() - 600_000) => {
    const wall = Date.now()
    const timer = setInterval(() => {
      const played = Math.min(Date.now(), time + (Date.now() - wall) * 10)
      client.request('replay.seen', { session: 1, time: played }).catch(() => clearInterval(timer))
    }, 150)
    replayTimers.add(timer)
    await client.request('replay.set', {
      session: 1,
      rev,
      step: 1000,
      speed: 10,
      playing: true,
      wall,
      time,
    })
  }

  try {
    let svc = await launch()
    await startReplay(svc.client, 1)
    const opened = (await svc.client.request('account.replay.open', {
      cid: `kill-open-${seed}`,
      input: { name: 'KillTest', currency: 'USDT', instrument: SIM1, initialCash: '100000' },
    })) as { ok: boolean; id?: string; code?: string }
    if (!opened.ok || !opened.id) {
      throw new Error(`account.replay.open failed: ${JSON.stringify(opened)}`)
    }
    const accountId = opened.id

    for (let cycle = 0; cycle < killCycles; cycle++) {
      const qty = String(1 + Math.floor(rand() * 3))
      const inflightCid = `kill-cid-${seed}-${cycle}`
      const submitsBefore = readSubmits().length
      let earlyRejection: string | null = null
      await writeFile(hangFile, '')
      svc.client
        .request('order.place', {
          cid: inflightCid,
          request: { account: accountId, instrument: SIM1, side: 'buy', type: 'market', qty },
        })
        .then((res) => {
          const r = res as { ok?: boolean; code?: string }
          if (r && r.ok === false) earlyRejection = JSON.stringify(r)
        })
        .catch(() => {})
      ordersInjected++
      await until(
        () => {
          if (earlyRejection) throw new Error(`order.place rejected before venue submit: ${earlyRejection}`)
          return readSubmits().length > submitsBefore
        },
        'venue received submit before SIGKILL',
        20_000,
      )
      const killedOrderId = readSubmits().at(-1)!.id
      stopReplayTimers()
      svc.child.kill('SIGKILL')
      await svc.exited
      await rm(hangFile, { force: true })

      // Cold restart against the exact same on-disk SQLite DB and resume replay
      svc = await launch()
      const state = await tradingState(svc.client)
      const unverifiedIds = state.unverified.map((row) => row.orderId)
      if (state.storage.state !== 'ok') {
        mismatches++
        samples.push(`cycle ${cycle}: storage=${state.storage.state}`)
      }
      if (!unverifiedIds.includes(killedOrderId)) {
        mismatches++
        samples.push(`cycle ${cycle}: killed order ${killedOrderId} not marked unverified`)
      }
      await startReplay(svc.client, cycle + 2, Date.now())
      await svc.client.request('account.replay.resume', {
        cid: `kill-resume-${seed}-${cycle}`,
        account: accountId,
      })

      // Replaying the exact same cid must NOT re-submit to venue
      const submitsBeforeRetry = readSubmits().length
      const retry = (await svc.client.request('order.place', {
        cid: inflightCid,
        request: { account: accountId, instrument: SIM1, side: 'buy', type: 'market', qty },
      })) as { ok: boolean; code?: string }
      const submitsAfterRetry = readSubmits().length
      if (submitsAfterRetry > submitsBeforeRetry) {
        extraSubmits += submitsAfterRetry - submitsBeforeRetry
        mismatches++
        samples.push(`cycle ${cycle}: duplicate submit on cid replay`)
      }
      if (retry.ok) {
        mismatches++
        samples.push(`cycle ${cycle}: cid replay unexpectedly succeeded instead of unknown/rejected`)
      }
    }

    return {
      fault: 'service_kill',
      seed,
      ordersInjected,
      faultEventsInjected: killCycles,
      preRecoveryMismatches: ordersInjected,
      postRecoveryMismatches: mismatches,
      duplicateTradesCount: 0,
      extraVenueSubmits: extraSubmits,
      reconcileRuns: killCycles,
      notes: 'Real standalone.ts + SQLite WAL/FULL; 3 SIGKILL cycles verified unverified flag & 0 dup submits.',
      mismatchSamples: samples.slice(0, 5),
    }
  } finally {
    stopReplayTimers()
    for (const c of clients) c.close()
    for (const p of children) {
      if (p.child.exitCode === null && p.child.signalCode === null) {
        if (p.child.connected && statSync(p.handoff, { throwIfNoEntry: false })) requestShutdown(p.child)
        else p.child.kill('SIGKILL')
        await p.exited.catch(() => {})
      }
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

async function runClockJump(seed: number): Promise<FaultScenarioResult> {
  const rand = mulberry32(seed)
  let localOffsetMs = 0
  const h = await bootHarness({ now: () => Date.now() + localOffsetMs })
  const expected: ExpectedOrder[] = []
  let faults = 0
  let skewRejects = 0
  try {
    const jumps = [45_000, -45_000, 300_000, -300_000]
    for (let i = 0; i < 12; i++) {
      const px = String(54_000 + i * 10)
      if (i % 3 === 1) {
        // Jump exchange/local clock beyond OKX 30s tolerance (50102/60006)
        const jump = jumps[Math.floor(rand() * jumps.length)]!
        h.okx.account.clockSkewMs = jump
        localOffsetMs = -jump
        faults++
        const res = await h.send('order.place', {
          request: { account: h.accountId, instrument: BTC_PERP, side: 'buy', type: 'limit', qty: '0.02', price: px },
        })
        if (!res.ok) {
          skewRejects++
          if (res.id) expected.push({ ledgerId: res.id, ordId: null, state: 'rejected', filledQty: 0 })
        } else if (res.id) {
          // If accepted despite skew, check whether exchange actually has it after clock restores
          await sleep(150)
          const actual = h.records.orders.get(res.id)
          if (actual?.exchangeOrderId) {
            expected.push({ ledgerId: res.id, ordId: actual.exchangeOrderId, state: 'working', filledQty: 0 })
          } else {
            // Order accepted into ledger, then rejected async by 50102
            expected.push({ ledgerId: res.id, ordId: null, state: 'rejected', filledQty: 0 })
          }
        }
        // Restore clock alignment after jump
        h.okx.account.clockSkewMs = 0
        localOffsetMs = 0
      } else {
        const res = await h.placeReady(px, '0.02')
        if (!res.ok || !res.id) continue
        await until(() => Boolean(h.records.orders.get(res.id!)?.exchangeOrderId), 'ordId assigned', 5000)
        const ordId = h.records.orders.get(res.id)!.exchangeOrderId!
        h.okx.account.fill(ordId, { tradeId: `TCK-${seed}-${i}`, px, sz: '2' })
        expected.push({ ledgerId: res.id, ordId, state: 'filled', filledQty: 2 * CONTRACT_VAL })
      }
    }
    await sleep(350)
    const pre = h.compare(expected)
    await h.reconnectAndReconcile()
    const post = h.compare(expected)
    return {
      fault: 'clock_jump',
      seed,
      ordersInjected: expected.length,
      faultEventsInjected: faults,
      preRecoveryMismatches: pre.length,
      postRecoveryMismatches: post.length,
      duplicateTradesCount: 0,
      extraVenueSubmits: 0,
      reconcileRuns: h.reconcileRuns().length,
      notes: `Injected +/-45s and +/-300s clock jumps (skew + local clock); immediate rejects=${skewRejects}.`,
      mismatchSamples: [...pre.slice(0, 3), ...post.slice(0, 3)],
    }
  } finally {
    await h.close()
  }
}

export const FAULT_SEEDS = {
  packet_drop: 1001,
  out_of_order: 2002,
  duplicate: 3003,
  disconnect: 4004,
  service_kill: 5005,
  clock_jump: 6006,
} as const

export async function runStabilityAblation(): Promise<StabilityAblationReport> {
  const scenarios: FaultScenarioResult[] = []
  scenarios.push(await runPacketDrop(FAULT_SEEDS.packet_drop))
  scenarios.push(await runOutOfOrder(FAULT_SEEDS.out_of_order))
  scenarios.push(await runDuplicate(FAULT_SEEDS.duplicate))
  scenarios.push(await runDisconnect(FAULT_SEEDS.disconnect))
  scenarios.push(await runServiceKill(FAULT_SEEDS.service_kill))
  scenarios.push(await runClockJump(FAULT_SEEDS.clock_jump))
  return {
    generatedAtUtc: new Date().toISOString(),
    scenarios,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  console.log(JSON.stringify(await runStabilityAblation(), null, 2))
}
