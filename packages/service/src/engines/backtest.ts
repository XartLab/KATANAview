// SPDX-License-Identifier: AGPL-3.0-only
// 启动表单的「先回测」：在「策略引擎」连接填的 k-atana 文件夹里起一次 `katana.py backtest --json`（k-atana#3755）。
// 成功打印结果包，拒绝打印 {"error": …} 并退出 1，参数解析失败只写 stderr。原文照样带给界面。

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type EngineBacktestInput, type EngineBacktestOutcome } from '@katanaview/market/wire/engine'
import { signalTree } from '../runners/process-tree.ts'

/** 结果包只有指标和文件路径；超过这个量说明打印的不是它。 */
const MAX_OUTPUT = 4 * 1024 * 1024

/** tail 是服务定的尾部参数（`--config [<engine.toml>]`）；页面给不了路径。 */
export type BacktestCommand = { command: string; args: string[]; tail: string[]; cwd: string }

/** 起一次回测；返回的函数取消它（连子进程一起杀），取消后不再回调。 */
export function runBacktest(
  base: BacktestCommand,
  input: EngineBacktestInput,
  done: (outcome: EngineBacktestOutcome) => void,
): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'kv-backtest-'))
  const params = join(dir, 'params.json')
  writeFileSync(params, JSON.stringify(input.params))
  const child = spawn(
    base.command,
    [
      ...base.args,
      'backtest',
      `--strategy=${input.strategy}`,
      ...(input.instrument === undefined ? [] : [`--instrument=${input.instrument}`]),
      `--params=${params}`,
      ...base.tail,
      '--actor=human',
      '--json',
    ],
    {
      cwd: base.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    },
  )
  let out = ''
  let err = ''
  let cancelled = false
  let finished = false
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (out.length < MAX_OUTPUT) out += chunk
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    err = (err + chunk).slice(-4000)
  })
  const finish = (outcome: EngineBacktestOutcome) => {
    if (finished) return
    finished = true
    rmSync(dir, { recursive: true, force: true })
    if (!cancelled) done(outcome)
  }
  child.once('error', (error) => finish({ ok: false, message: `${base.command}: ${error.message}` }))
  child.once('close', (code) => finish(readOutcome(out, err, code)))
  return () => {
    if (finished || cancelled) return
    cancelled = true
    if (child.pid !== undefined) signalTree(child.pid, 'SIGKILL')
  }
}

export function readOutcome(out: string, err: string, code: number | null): EngineBacktestOutcome {
  // 结果是最后打印的那个 JSON 对象；前面可能混着下载数据的提示行
  let value: unknown = null
  for (let at = out.indexOf('{'); at >= 0; at = out.indexOf('\n{', at + 1)) {
    try {
      value = JSON.parse(out.slice(at))
      break
    } catch {
      // 不是从这里开始
    }
  }
  const body = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  if (typeof body?.error === 'string') return { ok: false, message: body.error }
  if (code === 0 && body && typeof body.metrics === 'object' && body.metrics !== null) return { ok: true, result: body }
  const tail = (err.trim() || out.trim()).split(/\r?\n/).slice(-8).join('\n')
  return { ok: false, message: tail || `exit ${code}` }
}
