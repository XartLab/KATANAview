// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify 各子命令共用：路径与状态文件、起进程要用的小工具、终端输出的格式。
// 证据包、日志与状态都放在仓库根的 .verify/（已在 .gitignore 里），跟构建产物一类：它是工具的产出，不是个人草稿（草稿目录不许仓库代码引用，AGENTS.md「开工前」）。
// 环境变量 KATANA_VERIFY_OUT 可以换到别处。别的文件一律从这里取路径，不再自己拼。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dirname, '..', '..')
/** 证据包、日志与启动状态的根目录：仓库根的 .verify/，KATANA_VERIFY_OUT 可覆盖（相对路径按仓库根算）。 */
export const VERIFY_DIR = process.env.KATANA_VERIFY_OUT
  ? resolve(ROOT, process.env.KATANA_VERIFY_OUT)
  : join(ROOT, '.verify')
const STATE_FILE = join(VERIFY_DIR, 'state.json')

/** 起来的这套环境（launch 写、drive 读、cleanup 清）：{ mode, commit, startedAt, port?, token?, urls, processes: [{ name, pid, log }], createdDirs（这次 launch 建的目录，cleanup 只删它们）}。 */
export function readState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'))
  } catch {
    return null
  }
}

export function writeState(state) {
  mkdirSync(VERIFY_DIR, { recursive: true })
  // token 在里面：只让自己读。
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
}

export function clearState() {
  rmSync(STATE_FILE, { force: true })
}

export function git(...args) {
  const { stdout, status } = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  return status === 0 ? stdout.trim() : ''
}

export const shortCommit = () => git('rev-parse', '--short=8', 'HEAD') || 'unknown'
export const isDirty = () => git('status', '--porcelain', '--untracked-files=no') !== ''

export function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** 端口上有没有东西在听。 */
export function portBusy(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((done) => {
    const socket = connect({ port, host })
    const finish = (busy) => {
      socket.destroy()
      done(busy)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

/** GET 一个地址，回 HTTP 状态码；连不上回 0。 */
export async function httpStatus(url, timeoutMs = 3000) {
  try {
    const reply = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    await reply.body?.cancel()
    return reply.status
  } catch {
    return 0
  }
}

/** 等 predicate 变真；超时抛带 what 的错。 */
export async function waitUntil(what, predicate, { timeoutMs, everyMs = 500 }) {
  const started = Date.now()
  for (;;) {
    if (await predicate()) return Date.now() - started
    if (Date.now() - started > timeoutMs)
      throw new Error(`等不到「${what}」（等了 ${Math.round(timeoutMs / 1000)} 秒）`)
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

/** 连子孙一起停：起进程时 detached 各占一个进程组，往整个组发信号（同 scripts/dev-processes.mjs 的 kill）。 */
export function killGroup(pid, signal) {
  try {
    process.kill(-pid, signal)
  } catch {
    try {
      process.kill(pid, signal)
    } catch {
      // 已经退出了。
    }
  }
}

/** candidates 里这一刻还不存在的目录：launch 起之前先问一次，起完以后只有这些是它建的，cleanup 只删这些（别的线程留下的不碰）。 */
export const missingDirs = (candidates) => candidates.filter((dir) => !existsSync(dir))

export const fmtSeconds = (ms) => `${(ms / 1000).toFixed(1)} 秒`

export const mark = { ok: '[ok]  ', warn: '[警告]', fail: '[红]  ', info: '      ' }

/** 命令行参数：位置参数与 --flag / --key=value。 */
export function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (const arg of argv) {
    if (!arg.startsWith('--')) positional.push(arg)
    else {
      const [key, ...rest] = arg.slice(2).split('=')
      flags[key] = rest.length > 0 ? rest.join('=') : true
    }
  }
  return { positional, flags }
}
