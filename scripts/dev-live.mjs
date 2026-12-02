// SPDX-License-Identifier: AGPL-3.0-only
// pnpm dev:live：常驻的开发入口。跟 pnpm dev:all 一样起界面的开发服务器和本机服务，另外每隔一会儿拉一次远端的 main，
// 有新提交就快进过去，按改了什么决定怎么接上，浏览器不用关：
//   - 只动了界面与图表（src/、packages/ui、packages/chart…）：什么都不做，开发服务器自己热更新；
//   - 动了本机服务用到的包（packages/service、market、execution、ledger、alerts）：只重启服务，界面会自己重连；
//   - 动了依赖（package.json、pnpm-lock.yaml、pnpm-workspace.yaml）或开发入口本身：pnpm install 后两个都重启，
//     开发服务器回来后浏览器里的页面自己重新载入。
// 工作区有没提交的改动、或本地有不在远端 main 上的提交时不跟（只记一行日志），免得盖掉手上的东西：这个入口给「看最新 main」的那份检出用。
// 环境变量：DEV_LIVE_REMOTE（默认 origin）、DEV_LIVE_BRANCH（默认 main）、DEV_LIVE_INTERVAL（秒，默认 15）。
// 多出来的参数原样交给界面的开发服务器（pnpm dev:live --port 5173 --strictPort）。

import { execFile, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { devEnv, startChild, stopChild } from './dev-processes.mjs'

/** 本机服务（packages/service）运行时用到的工作区包：这些包的源码变了要重启服务（服务跑的是源码，不热更新）。 */
const SERVICE_PACKAGES = ['service', 'market', 'execution', 'ledger', 'alerts', 'script']

/**
 * 按这次快进改到的文件决定怎么接上：'reinstall' 重装依赖并全部重启，'restart-service' 只重启服务，'hmr' 交给开发服务器热更新。
 * @param {string[]} files 改到的文件（仓库根的相对路径，正斜杠）
 * @returns {'reinstall' | 'restart-service' | 'hmr'}
 */
export function planUpdate(files) {
  const reinstall = files.some(
    (file) =>
      /(^|\/)package\.json$/.test(file) ||
      file === 'pnpm-lock.yaml' ||
      file === 'pnpm-workspace.yaml' ||
      /^scripts\/dev-(all|live|processes)\.mjs$/.test(file),
  )
  if (reinstall) return 'reinstall'
  const service = files.some((file) => SERVICE_PACKAGES.some((name) => file.startsWith(`packages/${name}/`)))
  return service ? 'restart-service' : 'hmr'
}

const run = promisify(execFile)
const git = async (...args) => (await run('git', args, { windowsHide: true })).stdout.trim()

async function main() {
  const remote = process.env.DEV_LIVE_REMOTE ?? 'origin'
  const branch = process.env.DEV_LIVE_BRANCH ?? 'main'
  const intervalMs = Number(process.env.DEV_LIVE_INTERVAL ?? 15) * 1000
  const uiArgs = process.argv.slice(2)
  const env = devEnv()
  const log = (line) => console.log(`[live] ${line}`)

  let stopping = false
  const children = { ui: null, service: null }
  const start = (name) => {
    const child = startChild(name, name === 'ui' ? ['run', 'dev', ...uiArgs] : ['run', 'dev:service'], env)
    child.on('exit', (code, signal) => {
      // 我们自己重启时换掉了它，或者正在整体退出：不算意外。
      if (stopping || children[name] !== child) return
      log(`${name} 退出了（${signal ?? code}），整体退出`)
      void shutdown(code ?? 1)
    })
    children[name] = child
  }
  const restart = async (name) => {
    const old = children[name]
    children[name] = null
    if (old) await stopChild(old)
    start(name)
  }
  const shutdown = async (code) => {
    if (stopping) return
    stopping = true
    clearInterval(timer)
    await Promise.all(Object.values(children).map((child) => (child ? stopChild(child) : Promise.resolve())))
    process.exit(code)
  }

  start('ui')
  start('service')
  log(`跟 ${remote}/${branch}，每 ${intervalMs / 1000} 秒看一次`)

  let busy = false
  let lastSkip = ''
  const follow = async () => {
    if (busy || stopping) return
    busy = true
    try {
      await git('fetch', '--quiet', remote, branch)
      const [head, next] = await Promise.all([git('rev-parse', 'HEAD'), git('rev-parse', 'FETCH_HEAD')])
      if (head === next) return
      const skip = async () => {
        if (await git('status', '--porcelain', '--untracked-files=no')) return '工作区有没提交的改动'
        const ancestor = await run('git', ['merge-base', '--is-ancestor', head, next]).then(
          () => true,
          () => false,
        )
        return ancestor ? '' : `本地有不在 ${remote}/${branch} 上的提交`
      }
      const reason = await skip()
      if (reason) {
        // 同一个原因只记一次，免得每 15 秒刷一行。
        if (reason !== lastSkip) log(`${reason}，不跟（${next.slice(0, 8)} 等着）`)
        lastSkip = reason
        return
      }
      lastSkip = ''
      const files = (await git('diff', '--name-only', head, next)).split('\n').filter(Boolean)
      await git('merge', '--ff-only', '--quiet', next)
      const plan = planUpdate(files)
      const subject = await git('log', '-1', '--format=%s', next)
      log(`跟上 ${next.slice(0, 8)}「${subject}」，${files.length} 个文件，${PLAN_TEXT[plan]}`)
      if (plan === 'reinstall') {
        const install = spawnSync('pnpm', ['install', '--frozen-lockfile'], {
          stdio: 'inherit',
          shell: process.platform === 'win32',
        })
        if (install.status !== 0) log(`pnpm install 失败（${install.status}），照旧重启，看上面的报错`)
        await Promise.all([restart('service'), restart('ui')])
      } else if (plan === 'restart-service') {
        await restart('service')
      }
    } catch (error) {
      log(`跟 main 出错：${error instanceof Error ? error.message.split('\n')[0] : String(error)}，下一轮再试`)
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void follow(), intervalMs)
  void follow()

  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void shutdown(0))
}

const PLAN_TEXT = {
  hmr: '交给开发服务器热更新',
  'restart-service': '重启本机服务',
  reinstall: '依赖变了：重装并重启两边',
}

// 只在直接运行时起（单测只引 planUpdate）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
