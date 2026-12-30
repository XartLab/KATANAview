// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这些原因写给引擎、由它原样打到 stderr 上，和引擎自己的中文报错同一行；服务端还没有界面语言可读（同 alerts/webhook.ts） */
// 「策略引擎」连接（docs/user/engine.md）：用户只填 k-atana 文件夹，服务在那里起 `<python> scripts/katana.py engine --config [<toml>]`，
// 退出了按退避重启，断开、删掉连接或服务关闭时停掉；最后几行 stderr 是这一行的原因。引擎起来以后照旧由 nautilus-bridge.ts 去连它的桥。
// 设置不保密，存在数据目录的 engine-connections.json（不进保险箱）；没有数据目录就只在内存里。
// 管理接口与别的提供方同形（ConnectionAdmin），请求体 {provider: 'engine', env, folder, config?, python?, account?}。
// 引擎的 stderr 里有几种现状行（k-atana backend/app/engine）：要密钥、就绪、网关掉线与恢复；密钥只经它的 stdin 回过去。

import { spawn, spawnSync } from 'node:child_process'
import { type EngineHost } from '@katanaview/market/wire/engine'
import { readBacktests, runBacktest, type BacktestCommand } from './backtest.ts'
import { existsSync, realpathSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { ENGINE_BRIDGE_URL } from '@katanaview/market/wire/engine'
import type { Message } from '@katanaview/market/wire/message'
import { bundledLaunch, bundledScript, bundleRoot, type EngineBundle } from './engine-bundle.ts'
import { credentialsReply, type OkxSecrets } from './engine-creds.ts'
import { answersWebSocket, freePort } from './engine-port.ts'
import type { AccountChannel } from '../connection-list.ts'
import type { AdminReply, ConnectionAdmin } from '../credential-admin.ts'
import { signalTree, treeAlive } from '../runners/process-tree.ts'

export const ENGINE_PROVIDER = 'engine'

/** 退避：1 秒起、每次翻倍、最多 30 秒（起步值，待定，没有实测）。 */
export const RESTART_BASE_MS = 1000
export const RESTART_MAX_MS = 30_000
/** 就绪以后又活过这么久算起稳了，退避从头算（起步值，待定）。 */
export const SETTLE_MS = 5000
/** 点启动以后从没就绪过、连着这么多次退出就算起不来（failed），不再重启，等人改设置（起步值，待定）。就绪过以后不设上限。 */
export const MAX_QUICK_EXITS = 5
/** 停的时候 SIGTERM 后等多久再 SIGKILL（同 runners/transport.ts 的 CLOSE_GRACE_MS 的量级，待定）。 */
export const STOP_GRACE_MS = 5000
/**
 * 引擎报了一步（KATANA-STAGE）以后这么久没有下一步也没就绪，算卡死。
 * 依据: sandbox 配真 uta 实测整个启动约 25 秒，最长一步 19 秒；引擎自己的连接限时是 35 秒（k-atana 的 CONNECT_TIMEOUT_SECS），2026-12-22。
 * 只从第一条 STAGE 起算：`uv run` 头一次装依赖可能要几分钟。
 */
export const STAGE_TIMEOUT_MS = 90_000
/** 原因里留几行 stderr。 */
const REASON_LINES = 3
const TAIL_CHARS = 4000
const CREDENTIALS_REQUEST = /^KATANA-CREDENTIALS-REQUEST (demo|live)$/
const ENGINE_READY = 'KATANA-ENGINE-READY'
const GATEWAY_UP = 'KATANA-GATEWAY-UP'
const GATEWAY_DOWN = 'KATANA-GATEWAY-DOWN'
const REFUSED_EXIT = 2
const ELSEWHERE_LINE = '已经有引擎在跑'
const STAGE = 'KATANA-STAGE'
const ENGINE_FAILED = 'KATANA-ENGINE-FAILED'
const STAGES = ['account', 'load', 'gateway', 'node'] as const
export type EngineStage = (typeof STAGES)[number]
const STAGE_NAMES: Record<EngineStage, string> = {
  account: '核对账户',
  load: '装载节点',
  gateway: '启动网关',
  node: '连接交易所',
}
/** 引擎日志带终端颜色码；INFO 行不是原因，留着会把真正那一句挤出去。 */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g
const INFO_LINE = /\| INFO\s*\||\[INFO\]/

/** account：交给引擎的 OKX 连接 id（不是密钥）；不填且那个环境只有一个就用它。 */
export type EngineSettings = {
  folder: string
  config?: string
  python?: string
  account?: string
  /** 界面上选了本机模拟撮合：不看 engine.toml，服务自己写一份，状态另放一个目录。 */
  matching?: 'sandbox'
}

// 用 [[venues]] 写法：引擎只有这样才会自己拉起只读行情的 uta（顶层 exec 写法不拉起，收不到行情）。
const SANDBOX_CONFIG = `# Written by KATANA for local matching; rewritten on every start.
balance = "10000"

[[venues]]
kind = "sandbox"
`

const DEFAULT_PORT = Number(new URL(ENGINE_BRIDGE_URL).port)

/**
 * 本机撮合的工作区兜底：k-atana 缺 katana.toml 就不起（k-atana#3754），没用过命令行的人卡在第一步。
 * 环境变量已指、或 k-atana 文件夹往上找得到的照原样用（里面可能有自己的风控线），都没有才在撮合目录里建一个。
 * 写的内容同 `katana.py init`（除注释外只有 version = 1）。
 */
function sandboxWorkspace(dir: string, folder: string): Record<string, string> {
  if (process.env.KATANA_WORKSPACE?.trim()) return {}
  // 同引擎那边的 Path.resolve()：链接和目录联接先解开再往上找。
  const start = existsSync(folder) ? realpathSync(folder) : resolve(folder)
  for (let at = start, last = ''; at !== last; last = at, at = dirname(at))
    if (existsSync(join(at, 'katana.toml'))) return {}
  const workspace = join(dir, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const file = join(workspace, 'katana.toml')
  if (!existsSync(file)) writeFileSync(file, 'version = 1\n')
  return { KATANA_WORKSPACE: workspace }
}

function sandboxSetup(dir: string, port: number | null): { config: string; stateRoot: string } {
  mkdirSync(dir, { recursive: true })
  const config = join(dir, 'sandbox.toml')
  // port 是顶层键，要写在 [[venues]] 前面。
  const line = port === null || port === DEFAULT_PORT ? '' : `port = ${port}\n`
  writeFileSync(config, SANDBOX_CONFIG.replace('balance', `${line}balance`))
  return { config, stateRoot: join(dir, 'state-sandbox') }
}

const REAL_ACCOUNT_RECORDS = new Set(['KATANA_RISK_DIR', 'KATANA_EXCEPTIONS'])

/**
 * 本机撮合的环境：停止记号、亏损账跟着自己的状态目录走。风控目录和例外单队列必须拿掉，它们指着
 * 真账户的记录：模拟盘亏到线会停掉真账户，在模拟盘解除也会解除真账户的。
 */
function sandboxEnv(parent: NodeJS.ProcessEnv, stateRoot: string): NodeJS.ProcessEnv {
  const own = Object.entries(parent).filter(([key]) => !REAL_ACCOUNT_RECORDS.has(key.toUpperCase()))
  return { ...Object.fromEntries(own), KATANA_STATE_ROOT: stateRoot }
}

/** 选了本机撮合时换成服务写的那份配置。没地方写就报错：绝不能悄悄按默认配置连账户。 */
function withSandbox(settings: EngineSettings, dir: string | undefined, port: number | null = null) {
  if (settings.matching !== 'sandbox') return { effective: settings, sandbox: null }
  if (!dir) throw new Error('本机服务没有数据目录，起不了本机模拟撮合')
  const sandbox = sandboxSetup(dir, port)
  return { effective: { ...settings, config: sandbox.config }, sandbox }
}

/**
 * 回测怎么起：解释器和配置跟起引擎时一致，限额和费率才对得上（k-atana#4061）。
 * 状态目录不跟着本机撮合换：引擎把回测结果和下载的历史数据放在里面，换了就看不到旧结果、数据也要重下。
 */
function backtestBase(
  settings: EngineSettings,
  bundle: EngineBundle | undefined,
  dir: string | undefined,
  port: number | null,
): BacktestCommand {
  // 这里也会重写 sandbox.toml：端口照引擎这次起的写，否则在跑（或正要读它）的引擎那行就没了。
  const { effective } = withSandbox(settings, dir, port)
  if (effective.folder === '' && bundle) {
    const { config, ...launch } = bundledScript(bundle, 'backtest.py', configPath(effective))
    return { ...launch, tail: ['--config', config] }
  }
  const { command, args, config } = katanaLauncher(effective, realHasUv)
  return { command, args: [...args, 'backtest'], tail: config, cwd: effective.folder, env: process.env }
}

export type EngineStop = 'worker' | 'unknown' | 'stopped'
export type EngineLink = 'idle' | 'starting' | 'running' | 'restarting' | 'failed' | EngineStop

export type EngineState = {
  link: EngineLink
  reason?: string
  pid?: number
  stage?: EngineStage
  /** 起进程被引擎锁拒掉：这个状态目录的引擎由别处在跑，面板不再重试。 */
  elsewhere?: boolean
}

/** 起进程要用到的那一小部分（单测里用假的）。 */
export type ChildLike = {
  readonly pid?: number | undefined
  stdin: { write(line: string): unknown; on(event: 'error', listener: (error: Error) => void): unknown } | null
  stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}

export type SpawnEngine = (command: string, args: readonly string[], cwd: string, env?: NodeJS.ProcessEnv) => ChildLike

export type Timers = {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export type SupervisorOptions = {
  spawn?: SpawnEngine
  /** 安装包自带的引擎（engine-bundle.ts）；连接里没填 k-atana 文件夹时用它。 */
  bundle?: EngineBundle | undefined
  /** 本机模拟撮合的配置和状态放哪。 */
  sandboxDir?: string
  /** 引擎桥的端口：没给就照引擎默认。 */
  bridgePort?: {
    /** 本机模拟撮合起进程前挑一个空闲端口。 */
    choose(): Promise<number>
    /** 这次起的引擎听哪个端口；null 是照原来配的地址。 */
    use(port: number | null): void
    processExited?(): void
    /** 停了：桥回到原来的地址。 */
    release(): void
  }
  timers?: Timers
  now?: () => number
  /** 杀整棵进程树（uv run 会再起 python）；默认按进程组发信号。 */
  /** 返回 true：确认整棵树都结束了（只有 Windows 的 taskkill 给得出）。 */
  killTree?: (child: ChildLike, signal: NodeJS.Signals) => unknown
  treeAlive?: (pid: number) => boolean | undefined
  fresh?: () => boolean
  /** 有没有 uv；默认问一次 `uv --version`。 */
  hasUv?: () => boolean
  onChange?: (state: EngineState) => void
  /** 引擎要密钥时回给它的那一行（engine-creds.ts 的 credentialsReply）；不给就回「没有密钥来源」。 */
  credentials?: (env: OkxSecrets['env'], settings: EngineSettings) => string
  log?: (message: string, error?: unknown) => void
}

const realSpawn: SpawnEngine = (command, args, cwd, env) =>
  spawn(command, [...args], {
    cwd,
    ...(env ? { env } : {}),
    stdio: ['pipe', 'ignore', 'pipe'],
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

const realKillTree = (child: ChildLike, signal: NodeJS.Signals) =>
  child.pid === undefined ? undefined : signalTree(child.pid, signal)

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
  // 随包引擎没有 k-atana 文件夹可拼，相对路径由 checkEngineSettings 拒掉。
  return isAbsolute(config) ? config : join(settings.folder, config)
}

/** katana.py 怎么起（解释器和脚本）以及 --config 那一对参数；起引擎和回测共用，各自拼自己认识的参数。 */
export function katanaLauncher(
  settings: EngineSettings,
  hasUv: () => boolean,
): { command: string; args: string[]; config: string[] } {
  // 完整解释器路径（Windows 常带空格，如 C:\Program Files\Python313\python.exe）整段当一条命令；存在这个文件就不按空格切。
  const pythonRaw = settings.python?.trim()
  const python =
    pythonRaw !== undefined && pythonRaw !== '' && existsSync(pythonRaw) ? [pythonRaw] : splitCommand(pythonRaw ?? '')
  const base = python.length > 0 ? python : hasUv() ? ['uv', 'run', 'python'] : ['python']
  const config = configPath(settings)
  return {
    command: base[0]!,
    args: [...base.slice(1), join('scripts', 'katana.py')],
    config: ['--config', ...(config === null ? [] : [config])],
  }
}

/** 要起的命令：python 命令 + scripts/katana.py engine --credentials-stdin --config [<toml>]。 */
export function engineCommand(settings: EngineSettings, hasUv: () => boolean): { command: string; args: string[] } {
  const { command, args, config } = katanaLauncher(settings, hasUv)
  return { command, args: [...args, 'engine', '--credentials-stdin', ...config] }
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
  const credentials = options.credentials ?? (() => JSON.stringify({ error: '本机服务没有可用的密钥保险箱' }) + '\n')

  let settings: EngineSettings | null = null
  let child: ChildLike | null = null
  let exited: Promise<void> = Promise.resolve()
  let state: EngineState = { link: 'idle' }
  let tail = ''
  /** 还没等到换行的半行。 */
  let partial = ''
  let quickExits = 0
  let delay = RESTART_BASE_MS
  let pending: unknown = null
  let settle: unknown = null
  let generation = 0
  let stuck: unknown = null
  /** 这次点启动以后就绪过没有：没有过的连接失败直接报，不重试五轮。 */
  let everReady = false
  const probe = options.treeAlive ?? treeAlive
  // uv 先退出时仍要查它的组。探测失败不能当成整组退出。
  let group: number | undefined
  let untracked = false
  const remaining = (): EngineStop => {
    const alive = group === undefined ? false : probe(group)
    if (alive || (everReady && options.fresh?.())) return 'worker'
    return untracked || alive === undefined ? 'unknown' : 'stopped'
  }

  const unstick = () => {
    if (stuck !== null) timers.clear(stuck)
    stuck = null
  }
  /** 放弃这次启动：收掉进程，不再重启。 */
  const giveUp = (why: string) => {
    void halt().catch((error: unknown) => log('engine stop failed', error))
    publish({ link: 'failed', reason: why })
  }

  /** 正在收的那次停：没收完不起新的（端口、uta 还被旧进程占着）。 */
  let halting: Promise<void> | null = null

  const publish = (next: EngineState) => {
    if (everReady && next.link === 'failed' && !next.elsewhere) {
      const link = remaining()
      state = link === 'stopped' ? next : { ...next, link }
    } else state = next
    options.onChange?.(state)
  }
  const reason = () => lastLines(tail + partial)

  const fail = (error: unknown) =>
    publish({ link: 'failed', reason: error instanceof Error ? error.message : String(error) })

  const launch = () => {
    pending = null
    if (!settings) return
    const own = ++generation
    const bridge = options.bridgePort
    if (!bridge || settings.matching !== 'sandbox') {
      bridge?.use(null)
      return run(own, null)
    }
    publish({ link: 'starting' })
    bridge.choose().then(
      (port) => {
        // 挑端口这一会儿又停了或改了设置：听后来的那次。
        if (own !== generation) return
        bridge.use(port)
        run(own, port)
      },
      (error: unknown) => {
        if (own === generation) fail(error)
      },
    )
  }

  const run = (own: number, port: number | null) => {
    if (!settings) return
    let spawned: ChildLike
    let command = ''
    try {
      const { effective, sandbox } = withSandbox(settings, options.sandboxDir, port)
      const plan =
        effective.folder === '' && options.bundle
          ? bundledLaunch(options.bundle, configPath(effective))
          : { ...engineCommand(effective, hasUv), cwd: effective.folder, env: undefined }
      if (sandbox) {
        // 自带引擎的工作区由 bundledLaunch 建好了（plan.env 有值）。
        const workspace = plan.env ? {} : sandboxWorkspace(options.sandboxDir!, effective.folder)
        plan.env = sandboxEnv({ ...(plan.env ?? process.env), ...workspace }, sandbox.stateRoot)
      }
      command = plan.command
      spawned = spawnEngine(plan.command, plan.args, plan.cwd, plan.env)
    } catch (error) {
      fail(error)
      return
    }
    child = spawned
    /** 卡步被杀了、还没退出：之后它报的步骤不再理，免得顶掉补 SIGKILL 的闹钟。 */
    let killing = false
    /** 引擎报就绪的时刻；没报过是 null。 */
    let readyAt: number | null = null
    tail = ''
    partial = ''
    const pid = spawned.pid === undefined ? {} : { pid: spawned.pid }
    const onLine = (raw: string) => {
      const line = raw.replace(ANSI, '')
      if (INFO_LINE.test(line)) return
      const asked = CREDENTIALS_REQUEST.exec(line)
      if (asked) {
        spawned.stdin?.write(credentials(asked[1] as OkxSecrets['env'], settings!))
        return
      }
      if (line.startsWith(`${STAGE} `)) {
        const stage = STAGES.find((name) => name === line.slice(STAGE.length + 1))
        if (stage === undefined || readyAt !== null || killing) return
        publish({ link: 'starting', stage, ...pid })
        unstick()
        stuck = timers.set(() => {
          stuck = null
          const why = `卡在「${STAGE_NAMES[stage]}」超过 ${STAGE_TIMEOUT_MS / 1000} 秒`
          if (!everReady) return giveUp(`${why}\n${reason() ?? ''}`.trim())
          // 跑起来过的引擎还管着仓位：只杀这一个进程，退出后照常按退避重试。
          killing = true
          tail = (tail + why + '\n').slice(-TAIL_CHARS)
          killTree(spawned, 'SIGTERM')
          stuck = timers.set(() => {
            stuck = null
            killTree(spawned, 'SIGKILL')
          }, STOP_GRACE_MS)
        }, STAGE_TIMEOUT_MS)
        return
      }
      if (line.startsWith(`${ENGINE_FAILED} `)) {
        const why = line.slice(ENGINE_FAILED.length + 1)
        tail = (tail + why + '\n').slice(-TAIL_CHARS)
        if (!everReady) giveUp(why)
        return
      }
      if (line === ENGINE_READY) {
        unstick()
        if (group !== undefined && probe(group) !== false) untracked = true
        group = spawned.pid
        if (group === undefined) untracked = true
        everReady = true
        readyAt = now()
        publish({ link: 'running', ...pid })
        settle = timers.set(() => {
          settle = null
          quickExits = 0
          delay = RESTART_BASE_MS
        }, SETTLE_MS)
        return
      }
      // 网关（uta）的现状只在引擎就绪以后改界面：起的时候一直是 starting。
      if (line === GATEWAY_UP) {
        if (readyAt !== null) publish({ link: 'running', ...pid })
        return
      }
      if (line.startsWith(`${GATEWAY_DOWN} `)) {
        const why = line.slice(GATEWAY_DOWN.length + 1)
        tail = (tail + why + '\n').slice(-TAIL_CHARS)
        if (readyAt !== null) publish({ link: 'restarting', reason: why, ...pid })
        return
      }
      tail = (tail + line + '\n').slice(-TAIL_CHARS)
    }
    publish({ link: 'starting', ...(spawned.pid === undefined ? {} : { pid: spawned.pid }) })
    let done!: () => void
    exited = new Promise((resolve) => (done = resolve))
    // 引擎正要退出时写 stdin 会 EPIPE：原因看它自己的 stderr。
    spawned.stdin?.on('error', (error) => log('engine stdin closed', error))
    spawned.stderr?.on('data', (chunk) => {
      if (own !== generation) return
      const lines = (partial + chunk.toString()).split(/\r?\n/)
      partial = lines.pop()!.slice(-TAIL_CHARS)
      for (const line of lines) onLine(line)
    })
    // 命令不存在（ENOENT）这类起不来的：重启也没用，等人改设置。
    spawned.once('error', (error) => {
      done()
      if (own !== generation) return
      generation += 1
      if (settle !== null) timers.clear(settle)
      settle = null
      unstick()
      child = null
      publish({ link: 'failed', reason: `${command}: ${error.message}` })
    })
    spawned.once('exit', (code, signal) => {
      if (readyAt !== null) options.bridgePort?.processExited?.()
      done()
      if (own !== generation) return
      if (settle !== null) timers.clear(settle)
      settle = null
      unstick()
      child = null
      const why = reason() ?? `exited with ${code ?? signal}`
      log(`engine exited (${code ?? signal})`)
      // 退出码 2 是「重试也不会好」那一类；其中引擎锁这一种说明别人已经接手（k-atana instance_lock.py 的原话）
      if (code === REFUSED_EXIT && (tail + partial).includes(ELSEWHERE_LINE)) {
        publish({ link: 'failed', reason: `引擎由别处运行：${why}`, elsewhere: true })
        return
      }
      if (readyAt === null || now() - readyAt < SETTLE_MS) quickExits += 1
      else {
        quickExits = 0
        delay = RESTART_BASE_MS
      }
      // 跑起来过的引擎管着仓位（断网、交易所抽风都可能连着失败很久）：一直退避重试，不设上限。
      if (!everReady && quickExits >= MAX_QUICK_EXITS) {
        publish({ link: 'failed', reason: why })
        return
      }
      const retry = () => {
        if (own !== generation) return
        if (remaining() === 'worker') {
          pending = timers.set(retry, delay)
          return
        }
        if (state.link === 'worker')
          publish({ link: remaining() === 'unknown' ? 'unknown' : 'restarting', reason: why })
        launch()
      }
      const link = remaining()
      publish(link === 'stopped' ? { link: 'restarting', reason: why } : { link })
      pending = timers.set(retry, delay)
      delay = Math.min(delay * 2, RESTART_MAX_MS)
    })
  }

  const end = async (): Promise<void> => {
    generation += 1
    if (pending !== null) timers.clear(pending)
    if (settle !== null) timers.clear(settle)
    pending = null
    settle = null
    unstick()
    const running = child
    child = null
    if (!running) return
    // Windows 查不了进程树：taskkill 说整棵都结束了，就是停了
    if (killTree(running, 'SIGTERM') === true && running.pid === group) group = undefined
    let timer: unknown = null
    const gone = await new Promise<boolean>((resolve) => {
      timer = timers.set(() => resolve(false), STOP_GRACE_MS)
      void exited.then(() => {
        if (running.pid === undefined || probe(running.pid) !== true) resolve(true)
      })
    })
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
      everReady = false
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
      if (settings === null) {
        const link = remaining()
        if (link === 'stopped') options.bridgePort?.release()
        publish({ link })
      }
    },
    state: () => {
      if (!settings && (state.link === 'worker' || state.link === 'unknown')) {
        const link = remaining()
        if (link === 'stopped') {
          options.bridgePort?.release()
          state = { link }
        }
        return { link }
      }
      return state
    },
  }
}

// ---- 设置与管理接口 ----

type Stored = Record<string, EngineSettings>

const invalid = (message: Message, field?: string): AdminReply => ({
  status: 422,
  body: { error: 'rejected', message, ...(field ? { field } : {}) },
})
const NO_FOLDER: Message = /*i18n*/ { id: 'service.engine.noFolder', message: '找不到这个文件夹' }
const NEEDS_FOLDER: Message = /*i18n*/ {
  id: 'service.engine.needsFolder',
  message: '这个版本没有自带引擎：填 k-atana 文件夹',
}
const NO_SCRIPT: Message = /*i18n*/ {
  id: 'service.engine.noScript',
  message: '这个文件夹里没有 scripts/katana.py：要填 k-atana 仓库的根目录',
}
const NO_CONFIG: Message = /*i18n*/ { id: 'service.engine.noConfig', message: '找不到 engine.toml' }
const SANDBOX_OR_CONFIG: Message = /*i18n*/ {
  id: 'service.engine.sandboxOrConfig',
  message: '选了本机模拟撮合就不用填 engine.toml：清掉一个',
}
const BAD_BODY: Message = /*i18n*/ { id: 'service.credentials.badBody', message: '请求体不对' }
const BUSY: Message = /*i18n*/ {
  id: 'service.engine.busy',
  message: '已经有一个策略引擎在跑：先断开它',
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value.trim() : undefined

/**
 * 改设置时没填的项沿用已存的：表单里空着是「不改」。不这样，只改 Python 命令就会丢掉本机撮合或 engine.toml，换了运行模式。
 * 选了本机撮合就不带旧的 engine.toml；选回 engine.toml（'config'）就去掉本机撮合。
 */
function keepUnchanged(old: EngineSettings | undefined, body: unknown): unknown {
  if (!old || typeof body !== 'object' || body === null || Array.isArray(body)) return body
  const next: Record<string, unknown> = { ...(body as Record<string, unknown>) }
  for (const key of ['folder', 'config', 'python', 'account', 'matching'] as const) {
    const empty = next[key] === undefined || next[key] === ''
    if (!empty || old[key] === undefined || old[key] === '') continue
    if (key === 'config' && next.matching === 'sandbox') continue
    next[key] = old[key]
  }
  return next
}

export function parseEngineSettings(
  body: unknown,
  bundled = false,
): { ok: true; settings: EngineSettings } | AdminReply {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { status: 400, body: { error: 'invalid', message: BAD_BODY } }
  const record = body as Record<string, unknown>
  const folder = text(record.folder, 1000)
  if (!folder && !bundled) return invalid(NEEDS_FOLDER, 'folder')
  const config = text(record.config, 1000)
  const python = text(record.python, 300)
  const account = text(record.account, 43)
  // 认不得的成交方式不猜：当成没选会按 engine.toml 起，可能是实盘。
  if (![undefined, '', 'config', 'sandbox'].includes(record.matching as string | undefined))
    return invalid(BAD_BODY, 'matching')
  const sandbox = record.matching === 'sandbox'
  if (sandbox && config) return invalid(SANDBOX_OR_CONFIG, 'config')
  return {
    ok: true,
    settings: {
      folder: folder ?? '',
      ...(config ? { config } : {}),
      ...(python ? { python } : {}),
      ...(account ? { account } : {}),
      ...(sandbox ? { matching: 'sandbox' as const } : {}),
    },
  }
}

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 文件夹在、像 k-atana（有 scripts/katana.py）、填了的 engine.toml 在；不过回 422 带指向的字段。没填的 toml 由引擎自己找，找不到写在 stderr 里。 */
export function checkEngineSettings(settings: EngineSettings, bundled = false): AdminReply | null {
  if (settings.folder === '' && bundled) {
    const own = configPath(settings)
    return own === null || (isAbsolute(own) && existsSync(own)) ? null : invalid(NO_CONFIG, 'config')
  }
  if (!isDir(settings.folder)) return invalid(NO_FOLDER, 'folder')
  if (!existsSync(join(settings.folder, 'scripts', 'katana.py'))) return invalid(NO_SCRIPT, 'folder')
  const config = configPath(settings)
  if (config !== null && !existsSync(config)) return invalid(NO_CONFIG, 'config')
  return null
}

export type EngineConnectionsOptions = {
  dataDir?: string | undefined
  /** 安装包里引擎目录的路径；默认读环境变量 KATANA_ENGINE_BUNDLE（桌面主进程设的）。 */
  bundle?: string | undefined
  supervisor?: (supervisorOptions: SupervisorOptions) => EngineSupervisor
  /** 引擎要密钥时从哪里取（#3198 判据 2，engine-creds.ts）。 */
  okxSecrets?: () => readonly OkxSecrets[]
  /** 面板用的引擎桥：本机模拟撮合换了端口时让它跟过去；不给（KATANA_ENGINE_URL=off）就不换端口。 */
  bridge?:
    | {
        readonly baseUrl: string
        moveTo(url: string | null): void
        attached(): boolean
        fresh?(): boolean
        processExited?(): void
      }
    | undefined
  log?: (message: string, error?: unknown) => void
}

export type EngineConnections = {
  /**
   * 眼下有没有面板自己起、就绪着的引擎（手机推送只由看护方发，k-atana#3881）。只点了「连接」不算：
   * 命令行看护的引擎已在跑时，这边起的进程会被引擎锁拒掉，那一台归看护进程推。
   */
  managed(): boolean
  /** 面板起、就绪过、还没放弃拉起的引擎（关面板时要告别的那种）。 */
  running(): boolean
  /** 眼下有没有任何一个面板起的引擎进程在起、在跑、在重起（关应用前要不要问）。 */
  live(): boolean
  /** 面板看护的引擎换了状态（重启中、起不来了……）就告诉订阅者；返回取消订阅。 */
  watch(listener: (state: EngineState) => void): () => void
  admin: ConnectionAdmin
  channel: AccountChannel
  /** 启动前回测：用正在连的（或唯一一条）连接填的文件夹和 python。 */
  backtest: NonNullable<EngineHost['backtest']>
  /** 读回测记录：同一个文件夹和 python；引擎不用在跑。 */
  backtestRead: NonNullable<EngineHost['backtestRead']>
  close(): Promise<EngineStop>
}

export function createEngineConnections(options: EngineConnectionsOptions = {}): EngineConnections {
  const log = options.log ?? (() => {})
  const file = options.dataDir ? join(options.dataDir, 'engine-connections.json') : null
  const makeSupervisor = options.supervisor ?? createEngineSupervisor
  const root = bundleRoot(options.bundle ?? process.env.KATANA_ENGINE_BUNDLE)
  const bundle: EngineBundle | undefined =
    root !== undefined && options.dataDir ? { root, dataDir: join(options.dataDir, 'engine') } : undefined
  const bundled = bundle !== undefined
  const stored: Stored = load()
  const wanted = new Set<string>()
  const supervisors = new Map<string, EngineSupervisor>()
  const listeners = new Set<(state: EngineState) => void>()
  const cameUp = new Set<string>()
  /** 眼下自己起的进程就绪着的（网关断开时进程还在，仍算）。 */
  const up = new Set<string>()
  function load(): Stored {
    if (!file) return {}
    try {
      const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
      const out: Stored = {}
      const raw = (value as { connections?: unknown }).connections
      if (typeof raw === 'object' && raw !== null)
        for (const [id, entry] of Object.entries(raw)) {
          const parsed = parseEngineSettings(entry, bundled)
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

  const bridge = options.bridge
  /** 最近一次给本机模拟撮合挑的端口。 */
  let sandboxPort: number | null = null
  const bridgePort: SupervisorOptions['bridgePort'] = bridge && {
    choose: async () => {
      const preferred = Number(new URL(bridge.baseUrl).port)
      const port = await freePort(preferred)
      // 占着端口的是引擎就不换：桥只有一条，挪走了那台还在跑，急停和交易锁却够不着它。
      if (port !== preferred && (bridge.attached() || (await answersWebSocket(bridge.baseUrl))))
        throw new Error(
          `端口已被正在运行的引擎占用（${preferred}）：本机模拟撮合没有启动，面板没有换到别处。要用本机模拟，先关掉那台引擎的进程，再断开并重新连接这个连接。`,
        )
      return port
    },
    processExited: () => bridge.processExited?.(),
    use: (port) => {
      if (port === null) return bridge.moveTo(null)
      sandboxPort = port
      const url = new URL(bridge.baseUrl)
      if (url.port === String(port)) return bridge.moveTo(null)
      url.port = String(port)
      bridge.moveTo(url.href.replace(/\/$/, ''))
    },
    // 上一个还没收完、下一个已经在起时，不能把桥挪回去。
    release: () => {
      if (wanted.size === 0) bridge.moveTo(null)
    },
  }

  const supervisorOf = (id: string) => {
    let found = supervisors.get(id)
    if (!found) {
      found = makeSupervisor({
        log,
        bundle,
        ...(bridge?.fresh ? { fresh: bridge.fresh } : {}),
        onChange: (state) => {
          if (state.link === 'running' || (state.link === 'worker' && wanted.has(id))) {
            cameUp.add(id)
            up.add(id)
          } else if (!(state.link === 'restarting' && state.pid !== undefined)) up.delete(id)
          for (const listener of listeners) listener(state)
        },
        ...(bridgePort ? { bridgePort } : {}),
        ...(options.dataDir ? { sandboxDir: join(options.dataDir, 'engine') } : {}),
        credentials: (env, settings) => credentialsReply(env, options.okxSecrets?.() ?? [], settings.account),
      })
      supervisors.set(id, found)
    }
    return found
  }

  const row = (id: string) => {
    const matching = stored[id]?.matching
    const state = supervisors.get(id)?.state() ?? { link: 'idle' as const }
    const connected = wanted.has(id)
    return {
      id,
      provider: ENGINE_PROVIDER,
      env: 'live' as const,
      stored: 'ok' as const,
      ...(matching ? { matching } : {}),
      active: state.link === 'running',
      connected,
      link:
        connected || state.link === 'worker'
          ? state.link
          : state.link === 'idle' || state.link === 'stopped'
            ? 'stopped'
            : 'unknown',
      ...(state.reason ? { reason: state.reason } : {}),
      ...(state.stage ? { stage: state.stage } : {}),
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
      cameUp.delete(id)
      up.delete(id)
      supervisor.start(settings)
    }
    return row(id)
  }
  const disconnect = (id: string) => {
    if (!stored[id]) return null
    wanted.delete(id)
    cameUp.delete(id)
    up.delete(id)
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
      const parsed = parseEngineSettings(keepUnchanged(stored[id], body), bundled)
      if (!('ok' in parsed)) return parsed
      const failed = checkEngineSettings(parsed.settings, bundled)
      if (failed) return failed
      stored[id] = parsed.settings
      save()
      // 改了设置：在跑的按新设置重起。
      if (wanted.has(id)) supervisorOf(id).start(parsed.settings)
      return { status: 200, body: { connection: row(id), warnings: [] } }
    },
    async delete(id) {
      if (stored[id]) {
        wanted.delete(id)
        cameUp.delete(id)
        up.delete(id)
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
      const parsed = parseEngineSettings(body, bundled)
      if (!('ok' in parsed)) return parsed
      const failed = checkEngineSettings(parsed.settings, bundled)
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

  const running = new Set<() => void>()
  /** 用正在连的（或唯一一条）连接起一次回测类命令；记着它，服务关掉时一起取消。 */
  const inFolder = (
    start: (base: Parameters<typeof runBacktest>[0], done: Parameters<typeof runBacktest>[2]) => () => void,
    done: Parameters<typeof runBacktest>[2],
  ) => {
    const settings = stored[[...wanted][0] ?? Object.keys(stored)[0] ?? '']
    if (!settings) {
      done({ ok: false, code: 'no_connection', message: '' })
      return () => {}
    }
    let base: Parameters<typeof runBacktest>[0]
    try {
      const dir = options.dataDir ? join(options.dataDir, 'engine') : undefined
      base = backtestBase(settings, bundle, dir, sandboxPort)
    } catch (error) {
      done({ ok: false, message: error instanceof Error ? error.message : String(error) })
      return () => {}
    }
    const cancel = start(base, (outcome) => {
      running.delete(cancel)
      done(outcome)
    })
    running.add(cancel)
    return () => {
      running.delete(cancel)
      cancel()
    }
  }
  const backtest: EngineConnections['backtest'] = (input, done) =>
    inFolder((base, finish) => runBacktest(base, input, finish), done)
  const backtestRead: EngineConnections['backtestRead'] = (run, done, grid) =>
    inFolder((base, finish) => readBacktests(base, run, finish, grid), done)

  const live = (state: EngineState) => state.link !== 'stopped' && state.link !== 'idle' && state.link !== 'failed'
  return {
    managed: () => up.size > 0,
    running: () =>
      [...supervisors].some(([id, supervisor]) => {
        const state = supervisor.state()
        return state.link === 'worker' || state.link === 'unknown' || (cameUp.has(id) && live(state))
      }),
    // 断开的那个还没收完时又连了别的：得看全部，不能只看最后一条状态
    live: () => [...supervisors.values()].some((s) => live(s.state())),
    watch(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    admin,
    channel,
    backtest,
    backtestRead,
    async close() {
      for (const cancel of running) cancel()
      running.clear()
      wanted.clear()
      cameUp.clear()
      up.clear()
      await Promise.all([...supervisors.values()].map((item) => item.stop()))
      const states = [...supervisors.values()].map((item) => item.state().link)
      if (states.includes('worker')) return 'worker'
      return states.every((link) => link === 'stopped') ? 'stopped' : 'unknown'
    },
  }
}
