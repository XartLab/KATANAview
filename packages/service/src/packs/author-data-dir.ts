// SPDX-License-Identifier: AGPL-3.0-only
// `katana-pack dev` 把包装进哪个数据目录（#2272）。以前只认 --data-dir，不给就是默认目录；pnpm dev:all 的服务读的是另一个目录
// （scripts/dev-processes.mjs 的 KATANA_DATA_DIR 默认值），两边对不上，装了在工作台里看不见。
// 次序照 kubectl、Docker 这类工具的惯例：显式的命令行选项 > 环境变量 > 找到的运行中的实例 > 默认值，而且每次都把用了哪个、为什么打印出来：
//   1. --data-dir
//   2. KATANA_DATA_DIR（本机服务读的同一个环境变量；shell 里设一次，服务与作者工具就一致）
//   3. 运行中的本机服务的交接文件（handoff.ts，服务启动时写进自己的数据目录；陈旧的不算：pid 已不在，或 pid 被别的进程复用而交接文件里的端口连不上）
//   4. 默认数据目录——此时没有服务在跑，打印提示：装上之后要让服务用同一个目录启动才看得见，不静默装到别处
import { connect } from 'node:net'
import { isAbsolute, resolve } from 'node:path'
import { defaultDataDir } from '../data-dir.ts'
import { handoffPath, readHandoff, type Handoff } from '../handoff.ts'

export type AuthorDataDir = {
  dir: string
  source: 'flag' | 'env' | 'service' | 'default'
  /** 给人看的几行：用了哪个目录、为什么、要注意什么。 */
  notes: string[]
}

export type ResolveOptions = {
  flag?: string | undefined
  /** 相对路径按它解析（命令行的调用目录）。 */
  cwd: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  /** 测试里换掉：读交接文件、判断这个交接文件说的服务还在不在。 */
  read?: (path: string) => Promise<Handoff | null>
  alive?: (handoff: Handoff) => boolean | Promise<boolean>
}

const processAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM：进程在，只是不属于当前用户。
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// 端口连得上才算（便宜：只建一个 TCP 连接就断，不发请求）：服务崩了没来得及删交接文件、它的 pid 又被别的进程用上时，kill(pid, 0) 会说「在」。
// 500 毫秒是本机回环的上限（回环连接是微秒级，留给调度），连不上就当没有服务，只多打一行提示，不拦装包。
const PROBE_TIMEOUT_MS = 500
const portOpen = (url: string) =>
  new Promise<boolean>((done) => {
    let target: URL
    try {
      target = new URL(url)
    } catch {
      return done(false)
    }
    const socket = connect({ host: target.hostname, port: Number(target.port) || 80, timeout: PROBE_TIMEOUT_MS })
    socket.once('connect', () => (socket.destroy(), done(true)))
    socket.once('timeout', () => (socket.destroy(), done(false)))
    socket.once('error', () => done(false))
  })
const serviceAlive = async (handoff: Handoff) => processAlive(handoff.pid) && (await portOpen(handoff.url))

export async function resolveAuthorDataDir(options: ResolveOptions): Promise<AuthorDataDir> {
  const env = options.env ?? process.env
  const read = options.read ?? readHandoff
  const alive = options.alive ?? serviceAlive
  const path = handoffPath(env)
  // 交接文件读不了（权限不对、内容坏了）不拦装包：当作没找到，把原因带进提示。
  let running: Handoff | null = null
  let readProblem = ''
  try {
    const found = await read(path)
    if (found && (await alive(found))) running = found
  } catch (error) {
    readProblem = `（读交接文件 ${path} 失败：${error instanceof Error ? error.message : String(error)}）`
  }
  // 交接文件里的目录必须是绝对路径：相对路径按作者自己的目录解析，会装进服务看不见的地方。
  const serviceDir = running?.dataDir && isAbsolute(running.dataDir) ? running.dataDir : undefined
  const relative = running?.dataDir !== undefined && serviceDir === undefined

  if (options.flag) {
    const dir = resolve(options.cwd, options.flag)
    return { dir, source: 'flag', notes: [`数据目录 ${dir}（--data-dir）`] }
  }
  if (env.KATANA_DATA_DIR) {
    const dir = resolve(options.cwd, env.KATANA_DATA_DIR)
    const notes = [`数据目录 ${dir}（环境变量 KATANA_DATA_DIR）`]
    if (serviceDir && resolve(serviceDir) !== dir)
      notes.push(`注意：运行中的本机服务（pid ${running!.pid}）用的是 ${serviceDir}，不是这个目录；装进去它看不见。`)
    return { dir, source: 'env', notes }
  }
  if (serviceDir) {
    const dir = serviceDir
    return { dir, source: 'service', notes: [`数据目录 ${dir}（运行中的本机服务 pid ${running!.pid} 正在用的）`] }
  }
  const dir = defaultDataDir(options.platform, env)
  const why = running
    ? relative
      ? `运行中的本机服务（pid ${running.pid}）交接文件里的数据目录 ${running.dataDir} 不是绝对路径，不知道它在哪`
      : `运行中的本机服务（pid ${running.pid}）没有数据目录（没给 KATANA_DATA_DIR），它装不了也看不见扩展包`
    : `没找到运行中的本机服务${readProblem}`
  return {
    dir,
    source: 'default',
    notes: [
      `数据目录 ${dir}（默认位置）`,
      `提示：${why}。装进默认目录后，服务要用同一个目录启动才看得见；`,
      '  pnpm dev:all 用的是 $TMPDIR/katana-dev-data：先起它再重跑这条命令，或加 --data-dir <目录> / 设 KATANA_DATA_DIR。',
    ],
  }
}
