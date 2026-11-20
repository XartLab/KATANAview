// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify cleanup [--keep] [--all]：收尾。
//   默认：关掉 launch 起的进程（连子孙），只删状态文件里记着「这次 launch 建的」目录（车道的交接文件、开发入口的数据目录）与状态文件；
//         状态文件里没有的目录（别的线程留下的 katana-e2e-* 等）一概不碰。
//   --keep：只关进程，数据目录留着（下次接着用这次的连接和模拟盘账户）。
//   --all：另外清 /tmp 下共用的本机服务状态（katana-dev-data、katana-console-*、katana-e2e-*、katana-verify-*）。
//          这些是同一台机器上所有工作线程共用的：关完自己的进程以后还看得到别人的服务进程，就拒绝清，免得删掉别人正在用的数据。
// 证据包与日志（.verify/ 下）不删。
import { spawnSync } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { clearState, killGroup, parseArgs, pidAlive, readState } from './common.mjs'
import { stopWalkSessions } from './walk.mjs'

const SHARED = /^katana-(dev-data|console-|e2e-|verify-)/

async function stop(proc) {
  if (!pidAlive(proc.pid)) return '已退出'
  killGroup(proc.pid, 'SIGTERM')
  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 250))
    if (!pidAlive(proc.pid)) return '已关闭'
  }
  killGroup(proc.pid, 'SIGKILL')
  return '5 秒没退，强杀了'
}

/** 机器上还在跑的、看起来是本仓库服务或开发服务器的进程（别人的）。 */
function otherServices() {
  const { stdout } = spawnSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8' })
  return stdout
    .split('\n')
    .filter((line) =>
      /packages\/service\/src\/standalone\.ts|scripts\/dev-all\.mjs|vp (dev|preview)|e2e-build\.mjs/.test(line),
    )
    .filter((line) => !line.includes(' ps -eo'))
}

/**
 * 删状态文件里记着的、这次 launch 建的目录；返回删了哪些。--keep 一个不删。
 * 只认 <临时目录>/katana-* 这一层：状态文件被改坏也删不到别处。
 */
export function removeCreatedDirs(state, { keep = false, tmp = tmpdir() } = {}) {
  if (keep) return []
  const removed = []
  for (const dir of state?.createdDirs ?? []) {
    if (dirname(dir) !== tmp || !basename(dir).startsWith('katana-')) continue
    rmSync(dir, { recursive: true, force: true })
    removed.push(dir)
  }
  return removed
}

export async function cleanup(argv) {
  const { flags } = parseArgs(argv)
  const state = readState()
  const walks = stopWalkSessions()
  if (walks > 0) console.log(`走查的后台浏览器：关了 ${walks} 个`)
  if (!state) console.log('没有 launch 留下的记录。')
  for (const proc of state?.processes ?? []) console.log(`${proc.name}（pid ${proc.pid}）：${await stop(proc)}`)
  if (state) {
    if (flags.keep) console.log(`数据目录留着：${(state.createdDirs ?? []).join('、') || '（这次没建）'}`)
    for (const dir of removeCreatedDirs(state, { keep: Boolean(flags.keep) })) console.log(`删了 ${dir}`)
    clearState()
    console.log('状态文件已清。')
  }
  if (flags.all) {
    const others = otherServices()
    if (others.length > 0) {
      console.error('--all 拒绝清共用状态：还有别的服务进程在跑（可能是别的工作线程）：')
      for (const line of others.slice(0, 8)) console.error(`  ${line.trim().slice(0, 160)}`)
      return 1
    }
    for (const name of readdirSync(tmpdir()).filter((entry) => SHARED.test(entry))) {
      rmSync(join(tmpdir(), name), { recursive: true, force: true })
      console.log(`删了 ${join(tmpdir(), name)}`)
    }
  }
  return 0
}
