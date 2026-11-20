// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify launch [--lane]：把工作台起起来，等到就绪，把地址与进程记进状态文件（drive 与 cleanup 读它），然后返回；进程留在后台。
//
// 默认（开发入口）：scripts/dev-all.mjs，界面的开发服务器加本机服务，带会动的模拟行情，给人和 agent-browser 探索用。
//   数据目录与交接文件放在 /tmp/katana-verify-<端口>/，不碰 /tmp/katana-dev-data 那份共用的状态（别的工作线程可能正在用）。
// --lane（确定性）：本机服务的测试车道（时间固定、数据固定）加整个应用的打包产物预览，命令与环境变量同 playwright.config.ts（e2e/lane-stack.ts）；
//   换前换后比数、跑旅程（drive）用它。端口默认从 5330 起连用三个，被占就整体往后挪 10，也可以设 E2E_PORT。
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fmtSeconds,
  httpStatus,
  isDirty,
  killGroup,
  missingDirs,
  parseArgs,
  pidAlive,
  portBusy,
  readState,
  ROOT,
  shortCommit,
  VERIFY_DIR,
  waitUntil,
  writeState,
} from './common.mjs'

const tail = (path, lines = 6) => {
  try {
    return readFileSync(path, 'utf8').trimEnd().split('\n').slice(-lines).join('\n')
  } catch {
    return '（没有日志）'
  }
}

/** 从 base 起，每次往后挪 step，找 count 个连续空闲端口。 */
async function pickPorts(base, count, step) {
  for (let start = base; start < base + step * 30; start += step) {
    const ports = Array.from({ length: count }, (_, i) => start + i)
    const busy = await Promise.all(ports.map((port) => portBusy(port)))
    if (!busy.some(Boolean)) return ports
  }
  throw new Error(`从 ${base} 起找不到 ${count} 个连续空闲端口`)
}

/** 后台起一条命令：各占一个进程组，输出进日志文件；返回 { pid, log }。 */
function startDetached(name, command, args, env, shell = false) {
  mkdirSync(join(VERIFY_DIR, 'logs'), { recursive: true })
  const log = join(VERIFY_DIR, 'logs', `${name}.log`)
  const fd = openSync(log, 'w')
  const child = spawn(command, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd], shell })
  closeSync(fd)
  child.unref()
  return { name, pid: child.pid, log, child }
}

/** 等到就绪；进程先退出就立刻报（带日志末尾），超时报卡在哪。 */
async function ready(label, proc, probe, timeoutMs) {
  try {
    return await waitUntil(
      label,
      async () => {
        if (proc.child.exitCode !== null) throw new Error(`${proc.name} 进程退出了（${proc.child.exitCode}）`)
        return probe()
      },
      { timeoutMs },
    )
  } catch (error) {
    throw new Error(
      `${error.message}\n  ${proc.name} 日志（${proc.log}）末尾：\n${tail(proc.log).replace(/^/gm, '    ')}`,
    )
  }
}

async function launchLane(at) {
  const fixed = process.env.E2E_PORT
  const ports = fixed ? [Number(fixed), Number(fixed) + 1, Number(fixed) + 2] : await pickPorts(5330, 3, 10)
  if (fixed && (await Promise.all(ports.map((port) => portBusy(port)))).some(Boolean)) {
    throw new Error(`E2E_PORT=${fixed} 起的三个端口（${ports.join('、')}）有被占的`)
  }
  // 端口常量在 e2e/local-service-support.ts 里按 E2E_PORT 算，要在 import 之前设好。
  process.env.E2E_PORT = String(ports[0])
  const stack = await import('../../e2e/lane-stack.ts')
  const support = await import('../../e2e/local-service-support.ts')
  const token = randomBytes(24).toString('hex')
  const env = {
    ...process.env,
    PATH: `${join(ROOT, 'node_modules', '.bin')}:${process.env.PATH}`,
    E2E_PORT: String(ports[0]),
    // 预览服务器的找服务插件读的交接文件 = 车道服务写的那个：普通浏览器打开预览地址，页面向同源的 /__katana/service 要地址与 token，
    // 跟 dev:all 同一条路（scripts/service-handoff-plugin.ts），不靠 Playwright 注入。
    KATANA_SERVICE_HANDOFF: stack.laneService.env.KATANA_SERVICE_HANDOFF,
    KATANA_TEST_ADMIN_TOKEN: token,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? stack.SENTINEL_API_KEY,
  }
  const createdDirs = missingDirs(
    ['lanes', 'handoff', 'feed'].map((kind) => join(tmpdir(), `katana-e2e-${kind}-${ports[0]}`)),
  )
  const service = startDetached('service', stack.laneService.command, [], { ...env, ...stack.laneService.env }, true)
  const app = startDetached(
    'app',
    stack.laneAppCommand(join(ROOT, 'node_modules', '.cache', 'katana-e2e', 'app')),
    [],
    env,
    true,
  )
  const state = {
    mode: 'lane',
    commit: shortCommit(),
    dirty: isDirty(),
    startedAt: new Date().toISOString(),
    port: ports[0],
    token,
    urls: { app: support.APP_ORIGIN, service: support.SERVICE_URL },
    processes: [
      { name: 'service', pid: service.pid, log: service.log, ports: [support.SERVICE_PORT] },
      { name: 'app', pid: app.pid, log: app.log, ports: [support.APP_PORT] },
    ],
    // 只记起之前不存在的：这些是这次 launch 建的，cleanup 只删它们；已有的（别的线程用同一端口留下的）不碰。
    createdDirs,
  }
  writeState(state)
  try {
    console.log(
      `起测试车道（端口 ${ports.join('、')}）：本机服务，加整个应用的打包产物预览（冷打约半分钟，日志 ${app.log}）`,
    )
    const started = Date.now()
    const upService = await ready(
      '本机服务 /health',
      service,
      async () => (await httpStatus(`${support.SERVICE_URL}/health`)) > 0,
      60_000,
    )
    console.log(`[就绪] 本机服务 ${support.SERVICE_URL}（${fmtSeconds(upService)}）`)
    const upApp = await ready(
      '预览页面',
      app,
      async () => (await httpStatus(`${support.APP_ORIGIN}/`)) === 200,
      300_000,
    )
    console.log(`[就绪] 整个应用 ${support.APP_ORIGIN}/（${fmtSeconds(upApp)}）`)
    if (at !== null) {
      // 拨时钟：建一条时间固定在 at 的车道（旅程的 laneTime 同一套，e2e/lanes.ts），再把交接文件里的 token 换成这条车道的：
      // 普通浏览器打开页面，向 /__katana/service 要到的就是这条车道（时钟在 at），不用往页面里注入任何东西。
      const handoffs = await import('../../packages/service/src/handoff.ts')
      const lanes = await import('../../e2e/lanes.ts')
      const lane = await lanes.laneClient(support.SERVICE_URL, token).create(at)
      const current = await handoffs.readHandoff(support.LANES_HANDOFF)
      if (!current) throw new Error(`读不到车道服务的交接文件 ${support.LANES_HANDOFF}`)
      await handoffs.writeHandoff(support.LANES_HANDOFF, { ...current, token: lane.token })
      state.at = new Date(at).toISOString()
      state.lane = lane.lane
      writeState(state)
      console.log(
        `[时钟] 车道 ${lane.lane} 固定在 ${state.at}；服务按这一刻出数据（浏览器自己的时钟仍是真实时间；已开着的页面刷新才换车道）`,
      )
    }
    return { state, elapsed: Date.now() - started }
  } catch (error) {
    for (const proc of state.processes) killGroup(proc.pid, 'SIGTERM')
    throw error
  }
}

async function launchDev() {
  const [uiPort] = await pickPorts(5173, 1, 1)
  const work = join(tmpdir(), `katana-verify-${uiPort}`)
  const createdDirs = missingDirs([work])
  mkdirSync(join(work, 'data'), { recursive: true, mode: 0o700 })
  const { devEnv } = await import('../dev-processes.mjs')
  const handoff = join(work, 'service.json')
  const env = {
    ...devEnv(),
    PATH: `${join(ROOT, 'node_modules', '.bin')}:${process.env.PATH}`,
    KATANA_DATA_DIR: join(work, 'data'),
    KATANA_SERVICE_HANDOFF: handoff,
    KATANA_SERVICE_ORIGINS: `http://127.0.0.1:${uiPort},http://localhost:${uiPort}`,
  }
  const dev = startDetached(
    'dev-all',
    'node',
    ['scripts/dev-all.mjs', '--port', String(uiPort), '--host', '127.0.0.1', '--strictPort'],
    env,
  )
  const state = {
    mode: 'dev',
    commit: shortCommit(),
    dirty: isDirty(),
    startedAt: new Date().toISOString(),
    urls: { app: `http://127.0.0.1:${uiPort}` },
    processes: [{ name: 'dev-all', pid: dev.pid, log: dev.log, ports: [uiPort] }],
    createdDirs,
  }
  writeState(state)
  try {
    console.log(`起开发入口（界面 ${uiPort}，本机服务一起；数据目录 ${work}/data）`)
    const started = Date.now()
    await ready('界面 200', dev, async () => (await httpStatus(`${state.urls.app}/`)) === 200, 120_000)
    await ready('服务写好交接文件', dev, async () => /\[service\] 地址与 token 写在/.test(tail(dev.log, 200)), 120_000)
    console.log(`[就绪] 界面 ${state.urls.app}/，本机服务已交接`)
    console.log('提示：开发入口的模拟行情会动，换前换后对不上数；要比数用 pnpm verify launch --lane。')
    return { state, elapsed: Date.now() - started }
  } catch (error) {
    killGroup(dev.pid, 'SIGTERM')
    throw error
  }
}

export async function launch(argv) {
  const { flags, positional } = parseArgs(argv)
  // 写 --at <时间> 或 --at=<时间> 都行。
  if (flags.at === true && positional[0]) flags.at = positional[0]
  const existing = readState()
  if (existing) {
    if (existing.processes.some((proc) => pidAlive(proc.pid))) {
      console.error(
        `已经起着一套（${existing.mode}，${existing.urls.app}，提交 ${existing.commit}）：直接用，或先 pnpm verify cleanup。`,
      )
      return 1
    }
    console.log('上次 launch 的进程都已退出，状态作废，重来。')
  }
  let at = null
  if (flags.at !== undefined) {
    at = typeof flags.at === 'string' ? Date.parse(flags.at) : Number.NaN
    if (!flags.lane || Number.isNaN(at)) {
      console.error('用法：pnpm verify launch --lane --at <ISO 时间，如 2026-09-30T15:30:00+08:00>（--at 只配 --lane）')
      return 2
    }
  }
  try {
    const { state, elapsed } = flags.lane ? await launchLane(at) : await launchDev()
    console.log(
      `launch ${state.mode}：用时 ${fmtSeconds(elapsed)}；地址 ${state.urls.app}；状态 ${join(VERIFY_DIR, 'state.json')}`,
    )
    return 0
  } catch (error) {
    console.error(`launch 失败：${error.message}`)
    console.error('已把起了一半的进程关掉；状态留着，pnpm verify cleanup 清。')
    return 1
  }
}
