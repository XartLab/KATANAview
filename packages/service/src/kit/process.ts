// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { KitBar } from './history.ts'

export type KitScale = '1m' | '5m' | '15m' | '1h' | '1d'
export type KitResult = {
  scale: string
  nativeScale: KitScale
  status: 'ready' | 'insufficient_forecast_coverage'
  mode?: 'native' | 'derived'
  inputEnd: number
  generatedAt?: number
  targetStart?: number
  targetEnd?: number
  forecastEnd?: number
  samples?: number
  close?: { q05: number; q50: number; q95: number }
  trajectory?: { times: number[]; paths: number[][] }
}
export type KitRuntime = {
  start(): Promise<Record<KitScale, number>>
  predict(symbol: string, scale: KitScale, bars: readonly KitBar[]): Promise<KitResult[]>
  close(): void
}

export function kitHome(): string {
  if (process.env.KATANA_KIT_HOME) return resolve(process.env.KATANA_KIT_HOME)
  let parent = process.cwd()
  for (let i = 0; i < 5; i++) {
    const candidate = join(parent, 'KiT')
    if (existsSync(join(candidate, 'kit_v1'))) return candidate
    const next = dirname(parent)
    if (next === parent) break
    parent = next
  }
  throw new Error('未找到 KiT：请将 KATANA_KIT_HOME 指向本机 KiT 目录')
}

function workerFile(): string {
  const candidates = [
    join(dirname(process.execPath), 'kit-worker.py'),
    join(dirname(process.argv[1] ?? ''), 'kit-worker.py'),
    join(process.cwd(), 'kit', 'worker.py'),
    join(process.cwd(), 'packages', 'service', 'kit', 'worker.py'),
  ]
  const found = candidates.find((path) => existsSync(path))
  if (!found) throw new Error('未找到 KiT 工作进程文件')
  return found
}

/** One private Python worker owns the loaded checkpoint. The child has no service token. */
export function createKitProcess(): KitRuntime {
  let child: ChildProcessWithoutNullStreams | null = null
  let starting: Promise<Record<KitScale, number>> | null = null
  let pending: {
    id: number
    symbol: string
    timer: NodeJS.Timeout
    resolve: (results: KitResult[]) => void
    reject: (error: Error) => void
  } | null = null
  let readyResolve: ((required: Record<KitScale, number>) => void) | null = null
  let readyReject: ((error: Error) => void) | null = null
  let startTimer: NodeJS.Timeout | undefined
  let nextId = 0

  const fail = (message: string) => {
    const error = new Error(message)
    clearTimeout(startTimer)
    readyReject?.(error)
    readyResolve = null
    readyReject = null
    if (pending) clearTimeout(pending.timer)
    pending?.reject(error)
    pending = null
  }

  return {
    start() {
      if (starting) return starting
      starting = new Promise((resolveReady, rejectReady) => {
        readyResolve = resolveReady
        readyReject = rejectReady
        try {
          const home = kitHome()
          const python = join(home, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
          if (!existsSync(python)) throw new Error('KiT Python 环境不可用')
          const env: NodeJS.ProcessEnv = { KATANA_KIT_HOME: home, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1' }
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
            'CUDA_PATH',
          ])
            if (process.env[key]) env[key] = process.env[key]
          const proc = spawn(python, ['-u', workerFile()], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
          child = proc
          let stderr = ''
          proc.stderr.on('data', (data: Buffer) => {
            stderr = (stderr + data.toString('utf8')).slice(-2048)
          })
          proc.stdin.on('error', () => {
            if (child === proc) {
              fail('KiT input pipe closed')
              proc.kill()
            }
          })
          startTimer = setTimeout(() => {
            fail('KiT startup timed out')
            proc.kill()
          }, 60_000)
          proc.once('error', (error) => {
            if (child === proc) fail(`KiT process failed to start: ${error.message}`)
          })
          proc.once('exit', (code) => {
            if (child !== proc) return
            child = null
            const detail = stderr.trim().split('\n').at(-1)?.slice(0, 300)
            fail(`KiT process exited (${code ?? 'signal'})${detail ? `: ${detail}` : ''}`)
          })
          createInterface({ input: proc.stdout }).on('line', (line) => {
            if (child !== proc) return
            try {
              const data: unknown = JSON.parse(line)
              if (!data || typeof data !== 'object') throw new Error('invalid response')
              const message = data as Record<string, unknown>
              if (message.type === 'ready') {
                const required = message.required as Record<string, unknown> | undefined
                if (
                  !required ||
                  !(['1m', '5m', '15m', '1h', '1d'] as const).every(
                    (scale) =>
                      Number.isSafeInteger(required[scale]) &&
                      Number(required[scale]) >= 2 &&
                      Number(required[scale]) <= 100_000,
                  )
                )
                  throw new Error('invalid lookback')
                clearTimeout(startTimer)
                readyResolve?.(required as Record<KitScale, number>)
                readyResolve = null
                readyReject = null
              } else if (pending && message.id === pending.id) {
                const current = pending
                clearTimeout(current.timer)
                pending = null
                if (message.type === 'error')
                  current.reject(new Error(typeof message.message === 'string' ? message.message : 'KiT 推理失败'))
                else if (
                  message.type === 'result' &&
                  message.symbol === current.symbol &&
                  Array.isArray(message.results)
                )
                  current.resolve(message.results as KitResult[])
                else current.reject(new Error('KiT 结果格式错误'))
              }
            } catch {
              fail('KiT process returned an invalid result')
              proc.kill()
            }
          })
        } catch (error) {
          fail(error instanceof Error ? error.message : 'KiT process failed to start')
        }
      })
      return starting
    },
    predict(symbol, scale, bars) {
      if (!child || !starting) return Promise.reject(new Error('KiT 进程未运行'))
      if (pending) return Promise.reject(new Error('KiT 进程正在推理'))
      const proc = child
      return new Promise((resolveResult, rejectResult) => {
        const id = ++nextId
        const timer = setTimeout(() => {
          if (pending?.id !== id) return
          fail('KiT inference timed out')
          proc.kill()
        }, 120_000)
        pending = { id, symbol, timer, resolve: resolveResult, reject: rejectResult }
        proc.stdin.write(`${JSON.stringify({ id, symbol, scale, bars })}\n`, (error) => {
          if (error && pending?.id === id) {
            clearTimeout(timer)
            pending = null
            rejectResult(new Error('无法向 KiT 进程发送行情'))
          }
        })
      })
    },
    close() {
      fail('KiT process stopped')
      child?.kill()
      child = null
      starting = null
    },
  }
}
