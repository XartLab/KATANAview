// SPDX-License-Identifier: AGPL-3.0-only
// 独立进程内的开发演练。只有收到已提交的阶段通知才强杀，不用等待若干毫秒来猜测时序。
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function launch(directory, buildDir, point = '') {
  const { PATH, HOME, TMPDIR } = process.env
  const child = fork(new URL('server.mjs', import.meta.url), [], {
    execArgv: [],
    env: { PATH, HOME, TMPDIR, RFQ_DATA: directory, RFQ_BUILD: buildDir, RFQ_CRASH_AT: point },
  })
  const exit = once(child, 'exit')
  function next() {
    return Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(30_000) }).then(([message]) => message),
      exit.then(([code, signal]) => {
        throw new Error('训练服务提前退出 ' + (signal ?? code))
      }),
    ])
  }
  async function connect() {
    const { origin } = await next()
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    return async (action) => {
      const result = await fetch(origin + '/__training/rfq', {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: { origin, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify(action),
      })
      const state = await result.json()
      assert.equal(result.status, 200, state.error)
      return state
    }
  }
  async function stop(signal) {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal)
    return exit
  }
  return { connect, next, stop, pid: child.pid }
}

// 进程退出后单独打开库，用未完成的委托和实际回放台账回执交叉核对，不能用界面状态计数。
function coldRead(directory) {
  const db = new DatabaseSync(join(directory, 'rfq.sqlite'), { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    const rows = db.prepare('SELECT key, value FROM kv').all()
    const values = (prefix) => rows.filter((row) => row.key.startsWith(prefix)).map((row) => JSON.parse(row.value))
    const [state] = values('rfq:state')
    assert.equal(state.requests.length, 1)
    const [request] = state.requests
    const submits = values('rfq:submit:')
    const receipts = values('rfq:receipt:')
    const handoffs = values('rfq:handoff:')
    assert.ok(submits.length >= receipts.length)
    assert.equal(state.events.filter((e) => e.kind === 'submit').length, submits.length)
    assert.equal(handoffs.length, request.status === 'filled' ? 1 : 0)
    for (const receipt of receipts) {
      assert.equal(receipt.request, request.id)
      assert.equal(receipt.quote, request.selected)
      assert.equal(receipt.order.comment, receipt.quote)
      assert.equal(receipt.provider, 'B')
      assert.equal(receipt.trade.orderId, submits[0].order)
      assert.equal(receipt.trade.accountId, submits[0].account)
      assert.equal(receipt.trade.price, submits[0].price)
      assert.equal(receipt.trade.qty, submits[0].qty)
      if (request.fill) {
        assert.equal(receipt.trade.id, request.fill.id)
        assert.equal(receipt.trade.id, handoffs[0].fill)
        assert.equal(handoffs[0].settlement, 'pending')
      }
    }
    return { state, request, submits, receipts }
  } finally {
    db.close()
  }
}

async function exercise(point, directory, buildDir) {
  const first = launch(directory, buildDir, point)
  let target
  try {
    const send = await first.connect()
    const {
      requests: [r],
    } = await send({ type: 'request', symbol: 'BTC/USD', side: 'buy', qty: 2, providers: ['A', 'B'] })
    const best = r.quotes.reduce((a, b) => (a.ask < b.ask ? a : b))
    target = { request: r.id, quote: best.id }
    if (point !== 'selected') await send({ type: 'select', ...target })
    const checkpoint = first.next()
    const inflight = send({ type: point === 'selected' ? 'select' : 'execute', ...target }).then(
      () => false,
      () => true,
    )
    assert.equal((await checkpoint).point, point)
    const [, signal] = await first.stop('SIGKILL')
    assert.equal(signal, 'SIGKILL')
    assert.equal(await inflight, true)
  } finally {
    await first.stop('SIGKILL')
  }

  const before = coldRead(directory)
  const count = point === 'filled' || point === 'submitted' ? 1 : 0
  assert.equal(before.submits.length, point === 'sent' ? 1 : count)
  assert.equal(before.receipts.length, count)
  assert.equal(before.request.status, point === 'sent' || point === 'submitted' ? 'pending' : point)
  const second = launch(directory, buildDir)
  assert.notEqual(first.pid, second.pid)
  try {
    const send = await second.connect()
    const recovered = await send({ type: 'read' })
    assert.deepEqual(recovered.requests, before.state.requests)
    assert.deepEqual(recovered.events, before.state.events)
    if (point !== 'selected') {
      // 客户端在未收到响应时重试，不能借此重发或把未知状态改成成功。
      const retry = await send({ type: 'execute', ...target })
      assert.deepEqual(retry.events, recovered.events)
      assert.deepEqual(retry.requests, recovered.requests)
      const verify = { type: 'reconcile', request: target.request }
      const one = await send(verify)
      const two = await send(verify)
      assert.deepEqual(two.events, one.events)
      assert.deepEqual(two.requests, one.requests)
      assert.equal(
        two.events.filter((e) => e.kind === 'unknown').length,
        point === 'sent' || point === 'pending' ? 1 : 0,
      )
      for (const kind of ['fill', 'audit', 'handoff'])
        assert.equal(two.events.filter((e) => e.kind === kind).length, count)
    }
  } finally {
    const [code] = await second.stop('SIGTERM')
    assert.equal(code, 0)
  }
  const after = coldRead(directory)
  assert.deepEqual(after.submits, before.submits)
  assert.deepEqual(after.receipts, before.receipts)
  assert.equal(after.request.status, point === 'submitted' ? 'filled' : point === 'sent' ? 'pending' : point)
  return {
    point,
    beforePid: first.pid,
    afterPid: second.pid,
    signal: 'SIGKILL',
    dispatchesBefore: before.submits.length,
    dispatchesAfter: after.submits.length,
    statusBefore: before.request.status,
    statusAfter: after.request.status,
    receipts: after.receipts.length,
    fill: after.request.fill?.id ?? null,
    unknown: after.state.events.filter((e) => e.kind === 'unknown').length,
  }
}

export async function interruptChecks(root, buildDir) {
  await mkdir(root, { recursive: true })
  const checks = []
  for (const point of ['selected', 'pending', 'sent', 'submitted', 'filled']) {
    const directory = join(root, point)
    await mkdir(directory)
    checks.push(await exercise(point, directory, buildDir))
  }
  return checks
}
