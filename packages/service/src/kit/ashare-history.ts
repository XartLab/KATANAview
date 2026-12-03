// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { runAshareHistory, type HistoricalInput } from './ashare-paper.ts'
import { kitHome } from './process.ts'

type Result = Awaited<ReturnType<typeof runAshareHistory>>
type Snapshot = { status: 'idle' | 'running' | 'ready' | 'error'; message?: string; result?: Result }
type Loader = (signal: AbortSignal) => Promise<HistoricalInput>

function loadInput(signal: AbortSignal): Promise<HistoricalInput> {
  const configured = process.env.KATANA_KIT_HISTORY_ROOT
  if (!configured) throw new Error('请设置 KATANA_KIT_HISTORY_ROOT 指向历史推理和通达信证据目录')
  const root = resolve(configured)
  const forecastDir = join(root, 'raw', '1d')
  const evidence = join(root, 'tdx-raw-history-evidence.json')
  if (!existsSync(evidence) || !existsSync(forecastDir)) throw new Error('历史证据或推理目录不存在')
  const files = readdirSync(forecastDir)
    .filter((name) => /^1d_\d{8}_k64_s16\.npz$/.test(name))
    .sort()
  if (files.length < 2 || files.length > 1000) throw new Error('需要至少两个、最多一千个 KiT 历史预测锚点')
  const home = kitHome()
  const python = join(home, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const candidates = [
    join(dirname(process.execPath), 'kit-history-input.py'),
    join(dirname(process.argv[1] ?? ''), 'kit-history-input.py'),
    join(process.cwd(), 'kit', 'ashare_history_input.py'),
    join(process.cwd(), 'packages', 'service', 'kit', 'ashare_history_input.py'),
  ]
  const worker = candidates.find((path) => existsSync(path))
  if (!existsSync(python) || !worker) throw new Error('KiT Python 环境或历史数据工作进程不可用')
  const env: NodeJS.ProcessEnv = { PYTHONUTF8: '1' }
  for (const key of [
    'PATH',
    'Path',
    'SystemRoot',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'HOME',
    'LOCALAPPDATA',
    'APPDATA',
  ])
    if (process.env[key]) env[key] = process.env[key]
  return new Promise((resolveInput, reject) => {
    execFile(
      python,
      [worker, '--evidence', evidence, ...files.map((name) => join(forecastDir, name))],
      { env, signal, timeout: 60_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error)
          return reject(
            new Error(`历史输入读取失败：${stderr.trim().split('\n').at(-1)?.slice(0, 300) || error.message}`),
          )
        try {
          resolveInput(JSON.parse(stdout) as HistoricalInput)
        } catch {
          reject(new Error('历史输入工作进程返回了无效 JSON'))
        }
      },
    )
  })
}

export function createAshareHistory(options: { load?: Loader } = {}) {
  const load = options.load ?? loadInput
  let state: Snapshot = { status: 'idle' }
  let current: Promise<void> | null = null
  let controller: AbortController | null = null
  let generation = 0
  return {
    start(): Promise<void> {
      if (current) return current
      const mine = ++generation
      controller = new AbortController()
      state = { status: 'running' }
      let work: Promise<HistoricalInput>
      try {
        work = load(controller.signal)
      } catch (error) {
        work = Promise.reject(error)
      }
      const pending = work
        .then((input) => (mine === generation ? runAshareHistory(input) : null))
        .then((result) => {
          if (mine === generation && result) state = { status: 'ready', result }
        })
        .catch((error: unknown) => {
          if (mine === generation)
            state = {
              status: 'error',
              message: error instanceof Error ? error.message : 'Historical simulation failed',
            }
        })
        .finally(() => {
          if (current === pending) {
            current = null
            controller = null
          }
        })
      current = pending
      return pending
    },
    snapshot(): Snapshot {
      return state
    },
    close() {
      generation++
      controller?.abort()
      controller = null
      current = null
      state = { status: 'idle' }
    },
  }
}
export type AshareHistory = ReturnType<typeof createAshareHistory>
