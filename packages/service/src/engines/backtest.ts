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
/** `backtest get` 带整条权益曲线和逐笔成交，小时线几年有几兆。 */
const MAX_READ_OUTPUT = 64 * 1024 * 1024
/** 发给界面的权益点数和成交笔数上限：画一条线、看最近的成交用不着更多。 */
const CURVE_POINTS = 600
const RECENT_TRADES = 200

/** tail 是服务定的尾部参数（`--config [<engine.toml>]`）；页面给不了路径。 */
export type BacktestCommand = { command: string; args: string[]; tail: string[]; cwd: string; env: NodeJS.ProcessEnv }

/** 起一次回测；返回的函数取消它（连子进程一起杀），取消后不再回调。 */
export function runBacktest(
  base: BacktestCommand,
  input: EngineBacktestInput,
  done: (outcome: EngineBacktestOutcome) => void,
): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'kv-backtest-'))
  const params = join(dir, 'params.json')
  writeFileSync(params, JSON.stringify(input.params))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  // spawn 可能当场抛错（python 填的是 .bat），那时没有「结束」事件来清临时目录
  try {
    return launch(
      base,
      [
        `--strategy=${input.strategy}`,
        ...(input.instrument === undefined ? [] : [`--instrument=${input.instrument}`]),
        `--params=${params}`,
        ...base.tail,
        '--actor=human',
        '--json',
      ],
      MAX_OUTPUT,
      readOutcome,
      done,
      cleanup,
    )
  } catch (error) {
    cleanup()
    throw error
  }
}

/**
 * 读回测记录：`katana.py backtest list`，给了 run 就是 `backtest get <run>`；grid 时是 `backtest grid list / get`（k-atana#4060/#4061）。
 * 只读结果包，不要引擎在跑，也不带 --config。返回取消函数。
 */
export function readBacktests(
  base: Pick<BacktestCommand, 'command' | 'args' | 'cwd' | 'env'>,
  run: string | undefined,
  done: (outcome: EngineBacktestOutcome) => void,
  grid?: boolean,
): () => void {
  return launch(
    base,
    [...(grid ? ['grid'] : []), ...(run === undefined ? ['list'] : ['get', run])],
    MAX_READ_OUTPUT,
    (out, err, code) => readStored(run, out, err, code),
    done,
  )
}

/** 起一次 `katana.py backtest …`；返回的函数取消它（连子进程一起杀），取消后不再回调。 */
function launch(
  base: Pick<BacktestCommand, 'command' | 'args' | 'cwd' | 'env'>,
  args: string[],
  limit: number,
  read: (out: string, err: string, code: number | null) => EngineBacktestOutcome,
  done: (outcome: EngineBacktestOutcome) => void,
  cleanup?: () => void,
): () => void {
  const child = spawn(base.command, [...base.args, ...args], {
    cwd: base.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    detached: process.platform !== 'win32',
    windowsHide: true,
    env: { ...base.env, PYTHONIOENCODING: 'utf-8' },
  })
  let out = ''
  let err = ''
  let cancelled = false
  let finished = false
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (out.length < limit) out += chunk
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    err = (err + chunk).slice(-4000)
  })
  const finish = (outcome: EngineBacktestOutcome) => {
    if (finished) return
    finished = true
    cleanup?.()
    if (!cancelled) done(outcome)
  }
  child.once('error', (error) => finish({ ok: false, message: `${base.command}: ${error.message}` }))
  child.once('close', (code) => finish(read(out, err, code)))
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

/** 老引擎没有这些命令时的原文：没有 backtest 这个命令，或 list / get 被当成跑回测、缺 --strategy。 */
const UNSUPPORTED = /unknown command 'backtest'|the following arguments are required: --strategy/

/** `backtest list` 打印数组、`get` 打印对象，都缩进排版；前面可能混着环境同步的提示行，所以从顶格的开头找。 */
export function readStored(
  run: string | undefined,
  out: string,
  err: string,
  code: number | null,
): EngineBacktestOutcome {
  let value: unknown = null
  for (const start of out.matchAll(/^[[{]/gm)) {
    try {
      value = JSON.parse(out.slice(start.index))
      break
    } catch {
      // 不是从这里开始
    }
  }
  if (code === 0) {
    if (run === undefined && Array.isArray(value)) return { ok: true, result: { runs: value } }
    if (run !== undefined && isRun(value)) return { ok: true, result: trimRun(value) }
    if (run !== undefined && isGrid(value)) return { ok: true, result: value }
  }
  const tail = (err.trim() || out.trim()).split(/\r?\n/).slice(-8).join('\n')
  const message = tail || `exit ${code}`
  return UNSUPPORTED.test(err) ? { ok: false, code: 'unsupported', message } : { ok: false, message }
}

const isRun = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Record<string, unknown>).metrics === 'object' &&
  (value as Record<string, unknown>).metrics !== null

const isGrid = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Array.isArray((value as Record<string, unknown>).trials)

/** 只减量，不算数：权益隔点取（首尾都留）、成交留最近的、资金费逐笔不带（合计在 funding 里）。 */
function trimRun(doc: Record<string, unknown>): Record<string, unknown> {
  const { equity, trades, funding_flows: _flows, ...rest } = doc
  const curve = Array.isArray(equity) ? equity : []
  const step = Math.max(1, Math.ceil((curve.length - 1) / (CURVE_POINTS - 1)))
  const rows = Array.isArray(trades) ? trades : []
  return {
    ...rest,
    equity: curve.filter((_, at) => at % step === 0 || at === curve.length - 1),
    trades: rows.slice(-RECENT_TRADES),
    trades_total: rows.length,
  }
}
