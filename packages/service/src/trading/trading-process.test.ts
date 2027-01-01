// SPDX-License-Identifier: AGPL-3.0-only
// 要真进程的验收（0029 第 9 节 PR2）：崩溃恢复和第二个进程占同一个数据目录。照 standalone.test.ts：node 直接跑 standalone.ts（开发 / 测试入口），
// KATANA_DATA_DIR 给运行的 token 开一份落盘的交易库；场所间谍（dev/venue-spy.ts）把每次 submit 写进日志文件，并能让 submit 卡住不回话。
// 进程内的测试做不到：强杀（SIGKILL）没有机会收尾，库文件上的独占锁是系统在进程死掉时放的。

import { textOf } from '@katanaview/market/wire/message'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, rmSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { readHandoff } from '../handoff.ts'
import { requestShutdown } from '../test-support.ts'
import { connectTrading, tradingState, type TradingClient } from './test-support.ts'

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'standalone.ts')
const ORIGIN = 'http://localhost:5340'
const SIM1 = 'SIM1USDT-PERP.SIM'

let root = ''
const children: ServiceProcess[] = []
const clients: TradingClient[] = []
let counter = 0

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-trading-process-'))
})
afterEach(async () => {
  // 退出通知可能晚于下一条用例的启动，等待后不能再读全局 root。
  const directory = root
  const hung = existsSync(files().hang)
  for (const client of clients.splice(0)) client.close()
  const results = await Promise.all(children.splice(0).map((service) => stopService(service, hung)))
  rmSync(directory, { recursive: true, force: true })
  const stale = results.find(Boolean)
  if (stale) throw new Error(`服务已退出但未清理交接文件：${stale}`)
})

const files = () => ({
  data: join(root, 'data'),
  log: join(root, 'venue.log'),
  hang: join(root, 'hang'),
})

type ServiceProcess = { child: ChildProcess; exited: Promise<number | null>; handoffFile: string }
type Running = ServiceProcess & { client: TradingClient; output: () => string }

async function stopService({ child, exited, handoffFile }: ServiceProcess, hung: boolean) {
  const stopped = () => child.exitCode !== null || child.signalCode !== null
  if (stopped()) return
  // 场所卡在 Atomics.wait 或服务尚未启动时收不到关闭消息，强杀后必须等系统释放 SQLite。
  const released = () => statSync(handoffFile, { throwIfNoEntry: false }) === undefined
  if (hung || !child.connected || released()) {
    child.kill('SIGKILL')
    await exited
    return
  }
  requestShutdown(child)
  // dev/run.ts 在关库、释放监听之后才删除自己的交接文件。Windows 的 disconnect 和 exit 都可能晚到。
  await eventually(released, (done) => done || stopped())
  if (!released()) return handoffFile
}

/** 起一个服务进程（运行的 token 开一份落盘的交易库），连上，返回交易客户端。 */
async function launch(): Promise<Running> {
  const { data, log, hang } = files()
  counter += 1
  const handoffFile = join(root, `run-${counter}`, 'service.json')
  let output = ''
  const child = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', ENTRY], {
    env: {
      ...process.env,
      // 崩溃恢复只用 SIM1。交易模块启动会等回放场所的品种规格，不能让公网请求决定测试能否在时限内连上。
      KATANA_BINANCE: 'off',
      KATANA_ASHARE: 'off',
      KATANA_ALPACA: 'off',
      KATANA_MACRO: 'off',
      KATANA_OKX: '',
      KATANA_SERVICE_HANDOFF: handoffFile,
      KATANA_SERVICE_ORIGINS: ORIGIN,
      KATANA_DATA_DIR: data,
      KATANA_TEST_VENUE_LOG: log,
      KATANA_TEST_VENUE_HANG: hang,
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  })
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve))
  const service = { child, exited, handoffFile }
  children.push(service)
  await new Promise<void>((resolve, reject) => {
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8')
      if (output.includes('地址与 token 写在')) resolve()
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    child.once('exit', (code) => reject(new Error(`服务进程提前退出（${code}）：${output}`)))
  })
  const handoff = await readHandoff(handoffFile)
  if (!handoff) throw new Error('没有交接文件')
  const client = await connectTrading(Number(new URL(handoff.url).port), ORIGIN, handoff.token)
  clients.push(client)
  return { ...service, client, output: () => output }
}

type VenueCall = { kind: 'submit' | 'restore'; id: string; side?: string }
/** 场所间谍的日志：每次 submit、restore 一行（dev/venue-spy.ts）。 */
const venueLog = async (): Promise<VenueCall[]> => {
  try {
    return (await readFile(files().log, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as VenueCall)
  } catch {
    return []
  }
}
const submitLog = async () => (await venueLog()).filter((call) => call.kind === 'submit')

async function eventually<T>(read: () => T | Promise<T>, done: (value: T) => boolean, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > deadline) throw new Error(`等不到：${JSON.stringify(value).slice(0, 400)}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const timers = new Set<ReturnType<typeof setInterval>>()
afterEach(() => {
  for (const timer of timers) clearInterval(timer)
  timers.clear()
})

let ids = 0
const cid = () => `proc-${(ids += 1)}`

/** 系统时钟上的回放：默认从 10 分钟前起，10 倍速往前走，追上现在就停在现在。 */
const startReplay = (client: TradingClient, rev: number, time = Date.now() - 600_000) => {
  const wall = Date.now()
  // 页面播放时定期报「已播到」，撮合跟着它走
  const timer = setInterval(() => {
    const played = Math.min(Date.now(), time + (Date.now() - wall) * 10)
    client.request('replay.seen', { session: 1, time: played }).catch(() => clearInterval(timer))
  }, 150)
  timers.add(timer)
  return client.request('replay.set', {
    session: 1,
    rev,
    step: 1000,
    speed: 10,
    playing: true,
    wall,
    time,
  })
}

const tradesOf = async (client: TradingClient) => {
  const watch = client.watch('ledger.watch')
  await watch.until(() => watch.items.some((item) => (item as { type: string }).type === 'synced'))
  watch.close()
  return (watch.items as { type: string; kind?: string; record?: Record<string, unknown> }[])
    .filter((item) => item.type === 'record')
    .map((item) => ({ ...item.record, table: item.kind }))
}

describe('崩溃恢复（0029 第 7 节）', () => {
  it('设锁、设限额、下单后强杀；同一个库再起：锁和限额还在，在途订单标待核实，场所收到 0 次重发，放宽的冷却时间没被重置', async () => {
    // ---- 第一个进程 ----
    const first = await launch()
    await startReplay(first.client, 1)
    const opened = (await first.client.request('account.replay.open', {
      cid: cid(),
      input: { name: '崩溃测试', currency: 'USDT', instrument: SIM1, initialCash: '100000' },
    })) as { ok: true; id: string }
    expect(opened).toMatchObject({ ok: true })
    const account = opened.id
    // 先建一个多仓（锁着时只有减仓单能走到场所，所以仓位要在锁之前有）
    await first.client.request('order.place', {
      cid: cid(),
      request: { account, instrument: SIM1, side: 'buy', type: 'market', qty: '1' },
    })
    await eventually(
      () => tradesOf(first.client),
      (rows) => rows.some((row) => row.table === 'trades'),
    )
    const limit = (value: string) => ({
      type: 'limit.set',
      limit: { kind: 'dailyLoss', accountId: account, value, action: 'lock' },
      confirmed: true,
    })
    expect(await first.client.request('risk.action', { cid: cid(), action: limit('500') })).toMatchObject({
      ok: true,
      effect: 'applied',
    })
    expect(await first.client.request('risk.action', { cid: cid(), action: limit('1000') })).toMatchObject({
      ok: true,
      effect: 'pending',
    })
    const riskBefore = first.client.watch('risk.watch')
    await riskBefore.until(() => riskBefore.items.length > 0)
    const confirmableAt = (riskBefore.items.at(-1) as { view: { pending: { confirmableAt: number }[] } }).view
      .pending[0].confirmableAt
    expect(await first.client.request('lock.set', { cid: cid(), locked: true })).toEqual({ ok: true })

    // 平仓（锁着时放行的减仓单）：场所收到 submit 就卡住，模拟「发出去了，没收到回话」
    await writeFile(files().hang, '')
    const closeCid = cid()
    first.client.request('position.close', { cid: closeCid, account, instrument: SIM1 }).catch(() => {})
    const submits = await eventually(submitLog, (lines) => lines.length >= 2)
    expect(submits.map((line) => line.side)).toEqual(['buy', 'sell'])
    first.child.kill('SIGKILL')
    await first.exited
    await rm(files().hang)

    // ---- 同一个库再起一个进程 ----
    const second = await launch()
    const state = await tradingState(second.client)
    expect(state.locked.locked).toBe(true)
    expect(state.storage.state).toBe('ok')
    expect(state.unverified.map((item) => item.orderId)).toEqual([submits[1].id])
    const risk = second.client.watch('risk.watch')
    await risk.until(() => risk.items.length > 0)
    const view = (risk.items.at(-1) as { view: { limits: { value: string }[]; pending: { confirmableAt: number }[] } })
      .view
    expect(view.limits.map((item) => item.value)).toEqual(['500'])
    expect(view.pending.map((item) => item.confirmableAt)).toEqual([confirmableAt])

    // 接着回放、续上账户：挂单接回场所时，待核实的那张不能被再发一遍
    // 第一个进程按 10 倍速已经把账户记到了「10 分钟前 + 10 × 运行秒数」；从 10 分钟前再起就接不上，所以从现在起
    await startReplay(second.client, 1, Date.now())
    expect(await second.client.request('account.replay.resume', { cid: cid(), account })).toMatchObject({ ok: true })
    // 重试同一个 cid：结果未知，不重跑
    expect(await second.client.request('position.close', { cid: closeCid, account, instrument: SIM1 })).toMatchObject({
      ok: false,
      code: 'unknown',
    })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(await submitLog()).toEqual(submits)
    // 待核实的那张单没有被接回场所（接回去就等于再发一遍）
    expect((await venueLog()).filter((call) => call.kind === 'restore').map((call) => call.id)).not.toContain(
      submits[1].id,
    )
    // 锁还锁着：增加敞口的单仍被拒（崩溃没有把锁松开）
    expect(
      await second.client.request('order.place', {
        cid: cid(),
        request: { account, instrument: SIM1, side: 'buy', type: 'market', qty: '1' },
      }),
    ).toMatchObject({ ok: false, code: 'locked' })
    expect(await submitLog()).toEqual(submits)
  }, 120_000)
})

describe('第二个进程占同一个数据目录', () => {
  it('第二个进程的交易模块不启用，写命令被拒；第一个进程不受影响', async () => {
    const first = await launch()
    const second = await launch()
    const state = await tradingState(second.client)
    expect(state.storage.state).toBe('disabled')
    expect(state.storage.reasons.map(textOf).join()).toContain('另一个服务进程')
    expect(await second.client.request('lock.set', { cid: cid(), locked: false })).toMatchObject({
      ok: false,
      code: 'ledger',
    })
    expect(
      await second.client.request('order.place', {
        cid: cid(),
        request: { account: 'a', instrument: SIM1, side: 'buy', type: 'market', qty: '1' },
      }),
    ).toMatchObject({ ok: false, code: 'ledger' })
    // 第一个进程照常
    expect((await tradingState(first.client)).storage.state).toBe('ok')
    expect(await first.client.request('lock.set', { cid: cid(), locked: true })).toEqual({ ok: true })
    // 第一个进程死掉（系统放锁），再起的进程就启用了，并读到第一个进程设的锁
    first.child.kill('SIGKILL')
    await first.exited
    const third = await launch()
    const afterState = await tradingState(third.client)
    expect(afterState.storage.state).toBe('ok')
    expect(afterState.locked.locked).toBe(true)
  }, 120_000)
})
