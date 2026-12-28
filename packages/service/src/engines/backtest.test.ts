// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { type EngineBacktestOutcome } from '@katanaview/market/wire/engine'
import { readBacktests, readOutcome, readStored, runBacktest } from './backtest.ts'

const dir = mkdtempSync(join(tmpdir(), 'kv-backtest-test-'))
// 顶替 python scripts/katana.py：按策略名决定怎么结束，回显收到的参数和参数文件
const script = join(dir, 'fake.cjs')
writeFileSync(
  script,
  `const args = process.argv.slice(2)
const get = (name) => (args.find((a) => a.startsWith('--' + name + '=')) || '').split('=').slice(1).join('=')
if (get('strategy') === 'slow') setTimeout(() => {}, 60000)
else if (get('strategy') === 'refused') { console.log(JSON.stringify({ error: '只支持日线' })); process.exit(1) }
else {
  console.log('downloading...')
  console.log(JSON.stringify({ metrics: {}, args, params: JSON.parse(require('fs').readFileSync(get('params'), 'utf8')) }, null, 2))
}`,
)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const base = {
  command: process.execPath,
  args: [script, 'backtest'],
  tail: ['--config', 'engine.toml'],
  cwd: dir,
  env: process.env,
}
const run = (strategy: string) =>
  new Promise<EngineBacktestOutcome>((resolve) =>
    runBacktest(base, { strategy, instrument: 'BTC-USDT-SWAP.OKX', params: { lookback: 20 } }, resolve),
  )

describe('启动前回测', () => {
  it('参数按数组传给 katana.py，表单参数走文件，结果包原样带回', async () => {
    const outcome = await run('tsmom')
    expect(outcome).toMatchObject({ ok: true, result: { params: { lookback: 20 } } })
    const args = (outcome as unknown as { result: { args: string[] } }).result.args
    expect(args[0]).toBe('backtest')
    expect(args).toContain('--instrument=BTC-USDT-SWAP.OKX')
    expect(args).toContain('--actor=human')
    expect(args.join(' ')).toContain('--config engine.toml')
  })

  it('被拒绝时带回原文', async () => {
    expect(await run('refused')).toEqual({ ok: false, message: '只支持日线' })
  })

  it('参数解析失败带回 stderr', () => {
    expect(readOutcome('', 'usage: x\nerror: unknown command backtest\n', 2)).toEqual({
      ok: false,
      message: 'usage: x\nerror: unknown command backtest',
    })
  })

  it('取消后不回调', async () => {
    let called = false
    const cancel = runBacktest(base, { strategy: 'slow', params: {} }, () => (called = true))
    cancel()
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(called).toBe(false)
  })
})

describe('回测记录', () => {
  const read = (id: string | undefined, printed: string, code = 0, err = '') => readStored(id, printed, err, code)

  it('list 打印的数组原样带回，前面的提示行不碍事', () => {
    const rows = [{ run_id: 'a', total_return: 0.1 }]
    expect(read(undefined, `Resolved [3] packages\n${JSON.stringify(rows, null, 2)}\n`)).toEqual({
      ok: true,
      result: { runs: rows },
    })
    expect(read(undefined, '[]\n')).toEqual({ ok: true, result: { runs: [] } })
  })

  it('get 只减量：权益留首尾、成交留最近 200 笔、资金费逐笔不带', () => {
    const equity = Array.from({ length: 5000 }, (_, at) => ({ ts: String(at), equity: at }))
    const trades = Array.from({ length: 250 }, (_, at) => ({ n: at }))
    const outcome = read('a', JSON.stringify({ metrics: { turnover: 3 }, equity, trades, funding_flows: [1] }, null, 2))
    const doc = (outcome as { result: Record<string, unknown[]> }).result
    expect(doc.equity.length).toBeLessThanOrEqual(601)
    expect(doc.equity[0]).toEqual(equity[0])
    expect(doc.equity.at(-1)).toEqual(equity.at(-1))
    expect(doc.trades).toEqual(trades.slice(-200))
    expect(doc.trades_total).toBe(250)
    expect(doc.funding_flows).toBeUndefined()
    expect(doc.metrics).toEqual({ turnover: 3 })
  })

  it('老引擎没有这个命令时认出来', () => {
    for (const err of [
      "katana.py: unknown command 'backtest'.",
      'backtest.py: error: the following arguments are required: --strategy',
    ])
      expect(read(undefined, '', 2, err)).toMatchObject({ ok: false, code: 'unsupported' })
    expect(read('a', '', 2, 'error: 没有这次运行: a')).toEqual({ ok: false, message: 'error: 没有这次运行: a' })
  })

  it('给 katana.py 的是 backtest list / get <编号>', async () => {
    const echo = join(dir, 'echo.cjs')
    writeFileSync(echo, 'console.error(process.argv.slice(2).join(" ")); process.exit(3)')
    const asked = (id: string | undefined) =>
      new Promise<EngineBacktestOutcome>((resolve) =>
        readBacktests({ command: process.execPath, args: [echo, 'backtest'], cwd: dir, env: process.env }, id, resolve),
      )
    expect(await asked(undefined)).toEqual({ ok: false, message: 'backtest list' })
    expect(await asked('0123456789abcdef')).toEqual({ ok: false, message: 'backtest get 0123456789abcdef' })
  })
})

describe('参数扫描记录', () => {
  it('给 katana.py 的是 backtest grid list / get；逐组结果原样带回', async () => {
    const echo = join(dir, 'echo.cjs')
    writeFileSync(echo, 'console.error(process.argv.slice(2).join(" ")); process.exit(3)')
    const asked = (id: string | undefined) =>
      new Promise<EngineBacktestOutcome>((resolve) =>
        readBacktests(
          { command: process.execPath, args: [echo, 'backtest'], cwd: dir, env: process.env },
          id,
          resolve,
          true,
        ),
      )
    expect(await asked(undefined)).toEqual({ ok: false, message: 'backtest grid list' })
    expect(await asked('0123456789abcdef')).toEqual({ ok: false, message: 'backtest grid get 0123456789abcdef' })
    const doc = { trials: [{ status: 'error', error: 'x' }] }
    expect(readStored('a', JSON.stringify(doc, null, 2), '', 0)).toEqual({ ok: true, result: doc })
  })
})
