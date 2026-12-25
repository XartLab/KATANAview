// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { type EngineBacktestOutcome } from '@katanaview/market/wire/engine'
import { readOutcome, runBacktest } from './backtest.ts'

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

const base = { command: process.execPath, args: [script], tail: ['--config', 'engine.toml'], cwd: dir }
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
