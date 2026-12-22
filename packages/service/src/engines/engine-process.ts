// SPDX-License-Identifier: AGPL-3.0-only
// 「策略引擎」连接（docs/user/engine.md）：用户只填 k-atana 文件夹，服务在那里起 `<python> scripts/katana.py engine --config [<toml>]`，
// 退出了按退避重启，断开、删掉连接或服务关闭时停掉；最后几行 stderr 是这一行的原因。引擎起来以后照旧由 nautilus-bridge.ts 去连它的桥。
// 设置不保密，存在数据目录的 engine-connections.json（不进保险箱）；没有数据目录就只在内存里。
// 管理接口与别的提供方同形（ConnectionAdmin），请求体 {provider: 'engine', env, folder, config?, python?}。

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import type { Message } from '@katanaview/market/wire/message'
import { syncOkxSecrets, type OkxSecrets } from './engine-creds.ts'
import type { AccountChannel } from '../connection-list.ts'
import type { AdminReply, ConnectionAdmin } from '../credential-admin.ts'
import { signalTree } from '../runners/process-tree.ts'

export const ENGINE_PROVIDER = 'engine'

/** 退避：1 秒起、每次翻倍、最多 30 秒（起步值，待定，没有实测）。 */
export const RESTART_BASE_MS = 1000
export const RESTART_MAX_MS = 30_000
/** 活过这么久算起来了（running），退避从头算（起步值，待定：python 起 Nautilus 通常几秒）。 */
export const SETTLE_MS = 5000
/** 连着这么多次没活过 SETTLE_MS 就算起不来（failed），不再重启，等人改设置（起步值，待定）。 */
export const MAX_QUICK_EXITS = 5
/** 停的时候 SIGTERM 后等多久再 SIGKILL（同 runners/transport.ts 的 CLOSE_GRACE_MS 的量级，待定）。 */
export const STOP_GRACE_MS = 5000
/** 原因里留几行 stderr。 */
const REASON_LINES = 3
const TAIL_CHARS = 4000

export type EngineSettings = { folder: string; config?: string; python?: string }

export type EngineLink = 'idle' | 'starting' | 'running' | 'restarting' | 'failed' | 'stopped'

export type EngineState = { link: EngineLink; reason?: string; pid?: number }

/** 起进程要用到的那一小部分（单测里用假的）。 */
export type ChildLike = {
  readonly pid?: number | undefined
  stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}

export type SpawnEngine = (command: string, args: readonly string[], cwd: string) => ChildLike

export type Timers = {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export type SupervisorOptions = {
  spawn?: SpawnEngine
  timers?: Timers
  now?: () => number
  /** 杀整棵进程树（uv run 会再起 python）；默认按进程组发信号。 */
  killTree?: (child: ChildLike, signal: NodeJS.Signals) => void
  /** 有没有 uv；默认问一次 `uv --version`。 */
  hasUv?: () => boolean
  onChange?: (state: EngineState) => void
  log?: (message: string, error?: unknown) => void
}

const realSpawn: SpawnEngine = (command, args, cwd) =>
  spawn(command, [...args], {
    cwd,
    stdio: ['ignore', 'ignore', 'pipe'],
    shell: false,
    detached: process.platform !== 'win32',
    windowsHide: true,
  })

const realTimers: Timers = {
  set: (callback, ms) => {
    const timer = setTimeout(callback, ms)
    timer.unref?.()
    return timer
  },
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
}

const realKillTree = (child: ChildLike, signal: NodeJS.Signals) => {
  if (child.pid !== undefined) signalTree(child.pid, signal)
}

let uvKnown: boolean | null = null
const realHasUv = (): boolean => {
  if (uvKnown === null)
    uvKnown = spawnSync('uv', ['--version'], { stdio: 'ignore', timeout: 5000, windowsHide: true }).status === 0
  return uvKnown
}

/** 命令按空白切开，不经 shell（`uv run python`、`C:\Python313\python.exe` 都行）。 */
export const splitCommand = (command: string): string[] => command.trim().split(/\s+/).filter(Boolean)

/**
 * 填了 engine.toml 就用它（相对路径按 k-atana 文件夹算）；没填是 null：只传 `--config`，由 k-atana 用它自己的默认位置
 * （<KATANA_STATE_ROOT>/engine/engine.toml，k-atana 的 backend/app/execution/engine_node/node_config.py 的 default_path，2026-12-17 读）。
 */
export const configPath = (settings: EngineSettings): string | null => {
  const config = settings.config?.trim()
  if (!config) return null
  return isAbsolute(config) ? config : join(settings.folder, config)
}

/** 要起的命令：python 命令 + scripts/katana.py engine --config [<toml>]。 */
export function engineCommand(settings: EngineSettings, hasUv: () => boolean): { command: string; args: string[] } {
  // 完整解释器路径（Windows 常带空格，如 C:\Program Files\Python313\python.exe）整段当一条命令；存在这个文件就不按空格切。
  const pythonRaw = settings.python?.trim()
  const python =
    pythonRaw !== undefined && pythonRaw !== '' && existsSync(pythonRaw) ? [pythonRaw] : splitCommand(pythonRaw ?? '')
  const base = python.length > 0 ? python : hasUv() ? ['uv', 'run', 'python'] : ['python']
  const config = configPath(settings)
  return {
    command: base[0]!,
    args: [...base.slice(1), join('scripts', 'katana.py'), 'engine', '--config', ...(config === null ? [] : [config])],
  }
}

const lastLines = (text: string): string | undefined => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return lines.length > 0 ? lines.slice(-REASON_LINES).join('\n') : undefined
}

export type EngineSupervisor = {
  start(settings: EngineSettings): void
  stop(): Promise<void>
  state(): EngineState
}

/** 一个引擎进程：起、看着、退出了按退避重启、停。 */
export function createEngineSupervisor(options: SupervisorOptions = {}): EngineSupervisor {
  const spawnEngine = options.spawn ?? realSpawn
  const timers = options.timers ?? realTimers
  const now = options.now ?? Date.now
  const killTree = options.killTree ?? realKillTree
  const hasUv = options.hasUv ?? realHasUv
  const log = options.log ?? (() => {})

  let settings: EngineSettings | null = null
  let child: ChildLike | null = null
  let exited: Promise<void> = Promise.resolve()
  let state: EngineState = { link: 'idle' }
  let tail = ''
  let quickExits = 0
  let delay = RESTART_BASE_MS
  let pending: unknown = null
  let settle: unknown = null
  let generation = 0

  /** 正在收的那次停：没收完不起新的（端口、uta 还被旧进程占着）。 */
  let halting: Promise<void> | null = null

  const publish = (next: EngineState) => {
    state = next
    options.onChange?.(state)
  }
  const reason = () => lastLines(tail)

  const launch = () => {
    pending = null
    if (!settings) return
    const own = ++generation
    const { command, args } = engineCommand(settings, hasUv)
    let spawned: ChildLike
    try {
      spawned = spawnEngine(command, args, settings.folder)
    } catch (error) {
      publish({ link: 'failed', reason: error instanceof Error ? error.message : String(error) })
      return
    }
    child = spawned
    const startedAt = now()
    publish({ link: 'starting', ...(spawned.pid === undefined ? {} : { pid: spawned.pid }) })
    let done!: () => void
    exited = new Promise((resolve) => (done = resolve))
    spawned.stderr?.on('data', (chunk) => {
      tail = (tail + chunk.toString()).slice(-TAIL_CHARS)
    })
    settle = timers.set(() => {
      settle = null
      if (own !== generation || child !== spawned) return
      quickExits = 0
      delay = RESTART_BASE_MS
      publish({ link: 'running', ...(spawned.pid === undefined ? {} : { pid: spawned.pid }) })
    }, SETTLE_MS)
    // 命令不存在（ENOENT）这类起不来的：重启也没用，等人改设置。
    spawned.once('error', (error) => {
      done()
      if (own !== generation) return
      generation += 1
      if (settle !== null) timers.clear(settle)
      settle = null
      child = null
      publish({ link: 'failed', reason: `${command}: ${error.message}` })
    })
    spawned.once('exit', (code, signal) => {
      done()
      if (own !== generation) return
      if (settle !== null) timers.clear(settle)
      settle = null
      child = null
      const why = reason() ?? `exited with ${code ?? signal}`
      log(`engine exited (${code ?? signal})`)
      if (now() - startedAt < SETTLE_MS) quickExits += 1
      else {
        quickExits = 0
        delay = RESTART_BASE_MS
      }
      if (quickExits >= MAX_QUICK_EXITS) {
        publish({ link: 'failed', reason: why })
        return
      }
      publish({ link: 'restarting', reason: why })
      pending = timers.set(launch, delay)
      delay = Math.min(delay * 2, RESTART_MAX_MS)
    })
  }

  const end = async (): Promise<void> => {
    generation += 1
    if (pending !== null) timers.clear(pending)
    if (settle !== null) timers.clear(settle)
    pending = null
    settle = null
    const running = child
    child = null
    if (!running) return
    killTree(running, 'SIGTERM')
    let timer: unknown = null
    const gone = await Promise.race([
      exited.then(() => true),
      new Promise<false>((resolve) => (timer = timers.set(() => resolve(false), STOP_GRACE_MS))),
    ])
    if (timer !== null) timers.clear(timer)
    if (!gone) {
      killTree(running, 'SIGKILL')
      await exited
    }
  }

  const halt = (): Promise<void> => {
    const previous = halting
    const run = Promise.all([previous, end()]).then(() => {
      if (halting === run) halting = null
    })
    halting = run
    return run
  }

  return {
    start(next) {
      const before = child
      settings = next
      tail = ''
      quickExits = 0
      delay = RESTART_BASE_MS
      if (before || pending !== null || halting) {
        publish({ link: 'starting' })
        const own = before || pending !== null ? halt() : halting!
        own
          .then(() => {
            // 期间又停了、或又改了设置：这一次不起，听后来的那次。
            if (settings === next && !child) launch()
          })
          .catch((error: unknown) => log('engine restart failed', error))
        return
      }
      launch()
    },
    async stop() {
      settings = null
      await halt()
      // 收进程的时候又点了启动：状态归那次启动，这里不盖成 stopped。
      if (settings === null) publish({ link: 'stopped' })
    },
    state: () => state,
  }
}

// ---- 设置与管理接口 ----

type Stored = Record<string, EngineSettings>

const invalid = (message: Message, field?: string): AdminReply => ({
  status: 422,
  body: { error: 'rejected', message, ...(field ? { field } : {}) },
})
const NO_FOLDER: Message = /*i18n*/ { id: 'service.engine.noFolder', message: '找不到这个文件夹' }
const NO_SCRIPT: Message = /*i18n*/ {
  id: 'service.engine.noScript',
  message: '这个文件夹里没有 scripts/katana.py：要填 k-atana 仓库的根目录',
}
const NO_CONFIG: Message = /*i18n*/ { id: 'service.engine.noConfig', message: '找不到 engine.toml' }
const BAD_BODY: Message = /*i18n*/ { id: 'service.credentials.badBody', message: '请求体不对' }
const BUSY: Message = /*i18n*/ {
  id: 'service.engine.busy',
  message: '已经有一个策略引擎在跑：先断开它',
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value.trim() : undefined

export function parseEngineSettings(body: unknown): { ok: true; settings: EngineSettings } | AdminReply {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { status: 400, body: { error: 'invalid', message: BAD_BODY } }
  const record = body as Record<string, unknown>
  const folder = text(record.folder, 1000)
  if (!folder) return invalid(NO_FOLDER, 'folder')
  const config = text(record.config, 1000)
  const python = text(record.python, 300)
  return { ok: true, settings: { folder, ...(config ? { config } : {}), ...(python ? { python } : {}) } }
}

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 文件夹在、像 k-atana（有 scripts/katana.py）、填了的 engine.toml 在；不过回 422 带指向的字段。没填的 toml 由引擎自己找，找不到写在 stderr 里。 */
export function checkEngineSettings(settings: EngineSettings): AdminReply | null {
  if (!isDir(settings.folder)) return invalid(NO_FOLDER, 'folder')
  if (!existsSync(join(settings.folder, 'scripts', 'katana.py'))) return invalid(NO_SCRIPT, 'folder')
  const config = configPath(settings)
  if (config !== null && !existsSync(config)) return invalid(NO_CONFIG, 'config')
  return null
}

export type EngineConnectionsOptions = {
  dataDir?: string | undefined
  supervisor?: () => EngineSupervisor
  /** 起进程前同步一次 OKX 约定密钥的来源（#3198 判据 2，engine-creds.ts）；没有就不动文件。 */
  okxSecrets?: () => readonly OkxSecrets[]
  log?: (message: string, error?: unknown) => void
}

export type EngineConnections = {
  admin: ConnectionAdmin
  channel: AccountChannel
  close(): Promise<void>
}

export function createEngineConnections(options: EngineConnectionsOptions = {}): EngineConnections {
  const log = options.log ?? (() => {})
  const file = options.dataDir ? join(options.dataDir, 'engine-connections.json') : null
  const makeSupervisor = options.supervisor ?? (() => createEngineSupervisor({ log }))
  const stored: Stored = load()
  const wanted = new Set<string>()
  const supervisors = new Map<string, EngineSupervisor>()
  const syncSecrets = (settings: EngineSettings) => {
    const source = options.okxSecrets
    if (!source) return
    syncOkxSecrets(settings.folder, source(), process.env, log)
  }
  function load(): Stored {
    if (!file) return {}
    try {
      const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
      const out: Stored = {}
      const raw = (value as { connections?: unknown }).connections
      if (typeof raw === 'object' && raw !== null)
        for (const [id, entry] of Object.entries(raw)) {
          const parsed = parseEngineSettings(entry)
          if ('ok' in parsed) out[id] = parsed.settings
        }
      return out
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('engine-connections.json could not be read', error)
      return {}
    }
  }
  const save = () => {
    if (!file) return
    try {
      mkdirSync(dirname(file), { recursive: true })
      const temporary = `${file}.tmp`
      writeFileSync(temporary, JSON.stringify({ connections: stored }), { mode: 0o600 })
      renameSync(temporary, file)
    } catch (error) {
      log('engine-connections.json could not be written', error)
    }
  }

  const supervisorOf = (id: string) => {
    let found = supervisors.get(id)
    if (!found) {
      found = makeSupervisor()
      supervisors.set(id, found)
    }
    return found
  }

  const row = (id: string) => {
    const state = supervisors.get(id)?.state() ?? { link: 'idle' as const }
    const connected = wanted.has(id)
    return {
      id,
      provider: ENGINE_PROVIDER,
      env: 'live' as const,
      stored: 'ok' as const,
      active: state.link === 'running',
      connected,
      link: connected ? state.link : 'stopped',
      ...(state.reason ? { reason: state.reason } : {}),
      warnings: [],
    }
  }
  const rows = () => Object.keys(stored).map(row)

  const connect = (id: string) => {
    const settings = stored[id]
    if (!settings) return null
    if ([...wanted].some((other) => other !== id)) return { busy: true as const }
    // 刚断开、进程还没收完时 link 还是旧的：原来没要连着的，一律再起（看护层等旧进程走了才起）。
    const wasWanted = wanted.has(id)
    wanted.add(id)
    const supervisor = supervisorOf(id)
    const { link } = supervisor.state()
    if (!wasWanted || link === 'idle' || link === 'stopped' || link === 'failed') {
      syncSecrets(settings)
      supervisor.start(settings)
    }
    return row(id)
  }
  const disconnect = (id: string) => {
    if (!stored[id]) return null
    wanted.delete(id)
    supervisors
      .get(id)
      ?.stop()
      .catch((error: unknown) => log('engine stop failed', error))
    return row(id)
  }

  const admin: ConnectionAdmin = {
    list: () => ({ connections: rows() }),
    get: (id) => (stored[id] ? row(id) : null),
    async put(id, body) {
      const parsed = parseEngineSettings(body)
      if (!('ok' in parsed)) return parsed
      const failed = checkEngineSettings(parsed.settings)
      if (failed) return failed
      stored[id] = parsed.settings
      save()
      // 改了设置：在跑的按新设置重起（重起前同步一次约定密钥）。
      if (wanted.has(id)) {
        syncSecrets(parsed.settings)
        supervisorOf(id).start(parsed.settings)
      }
      return { status: 200, body: { connection: row(id), warnings: [] } }
    },
    async delete(id) {
      if (stored[id]) {
        wanted.delete(id)
        await supervisors.get(id)?.stop()
        supervisors.delete(id)
        delete stored[id]
        save()
      }
      return { status: 200, body: { connections: rows() } }
    },
    connect(id) {
      const done = connect(id)
      if (done === null) return { status: 404, body: { error: 'not_found' } }
      if ('busy' in done) return { status: 409, body: { error: 'not_connectable', message: BUSY } }
      return { status: 200, body: done }
    },
    disconnect(id) {
      const done = disconnect(id)
      return done ? { status: 200, body: done } : { status: 404, body: { error: 'not_found' } }
    },
    async validate(body) {
      const parsed = parseEngineSettings(body)
      if (!('ok' in parsed)) return parsed
      const failed = checkEngineSettings(parsed.settings)
      if (failed) return { status: 200, body: { ok: false, ...(failed.body as object) } }
      return { status: 200, body: { ok: true, permissions: [], warnings: [] } }
    },
  }

  const channel: AccountChannel = {
    providers: [ENGINE_PROVIDER],
    connections: () => rows().map(({ id, provider, env, connected }) => ({ id, provider, env, connected })),
    connect: (id) => {
      const done = connect(id)
      return done && !('busy' in done) ? done : null
    },
    disconnect,
  }

  return {
    admin,
    channel,
    async close() {
      wanted.clear()
      await Promise.all([...supervisors.values()].map((item) => item.stop()))
    },
  }
}
