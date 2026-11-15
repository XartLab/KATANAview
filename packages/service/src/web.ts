// SPDX-License-Identifier: AGPL-3.0-only
// 网页版入口（决策记录 0035）：不用桌面外壳，本机服务自己托管界面，用户用自己的浏览器打开。
// 打包成单个可执行文件（Node 的 single executable application，packages/service/scripts/package-web.mjs），旁边放界面的 web/ 目录。
//
// 跟桌面版的区别：
// - 端口固定（默认 7731，--port 改）：界面的来源是 http://127.0.0.1:<端口>，工作区存在这个来源的本地存储里，端口一变就像换了个浏览器。
//   端口被占用时不换端口：多半是已经开着一个，向它要一个新的登录链接再打开（照 Jupyter 的运行文件：开着的实例把 token 写在数据目录的
//   web-<端口>.json 里，只有本用户读得到；关掉浏览器会话 cookie 就没了，再运行一次程序就能重新登记）。
// - token 经一次性登录链接 + 会话 cookie 交给页面（site.ts）；启动时自动打开浏览器，链接也打印出来。
// - 没有系统钥匙串（Electron 的 safeStorage 只在桌面外壳里有）：保险箱不可用，交易所密钥存不了，不退回明文。行情、回放、交易日志照常。
// 数据源与桌面版相同（production.ts），数据目录默认在用户目录下（--data-dir 改）。

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import packageJson from '../package.json' with { type: 'json' }
import { generateToken } from './access.ts'
import { createProductionSources } from './production.ts'
import { createVaultFromInit } from './secrets/vault.ts'
import { createService } from './server.ts'
import { createSite, LAUNCH_PATH } from './site.ts'

export const DEFAULT_WEB_PORT = 7731
const APP_DIR = 'katana-console'

export type WebOptions = { port: number; dataDir: string; webRoot: string; open: boolean }

/** 默认的数据目录：Windows 的 LOCALAPPDATA、macOS 的 Application Support、其余照 XDG。 */
export function defaultDataDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  if (platform === 'win32') return join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), APP_DIR)
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', APP_DIR)
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), APP_DIR)
}

export function parseWebArguments(argv: readonly string[], defaults: { webRoot: string }): WebOptions {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      port: { type: 'string' },
      'data-dir': { type: 'string' },
      'web-root': { type: 'string' },
      'no-open': { type: 'boolean' },
    },
    strict: true,
  })
  const port = values.port === undefined ? DEFAULT_WEB_PORT : Number(values.port)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`端口不对：${values.port}`)
  return {
    port,
    dataDir: values['data-dir'] ?? defaultDataDir(),
    webRoot: values['web-root'] ?? defaults.webRoot,
    open: !values['no-open'],
  }
}

/** 用系统默认浏览器打开；打不开就算了（链接已经打印出来）。 */
export function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]]
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
  } catch {
    // 没有浏览器（服务器上跑）：用户照打印的链接开。
  }
}

/** 端口能不能用：先试着占一下再放开。要在打开数据目录之前问（交易库是独占的，已经开着的那一个占着它）。 */
export function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', (error: NodeJS.ErrnoException) =>
      error.code === 'EADDRINUSE' ? resolve(false) : reject(error),
    )
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)))
  })
}

const runtimeFile = (dataDir: string, port: number) => join(dataDir, `web-${port}.json`)

/** 向已经开着的实例要一个新的登录链接：凭它写在运行文件里的 token。要不到（不是我们的实例、文件没了）回 null。 */
export async function requestLaunchUrl(dataDir: string, port: number, fetchImpl: typeof fetch = fetch) {
  try {
    const { token } = JSON.parse(readFileSync(runtimeFile(dataDir, port), 'utf8')) as { token: string }
    const origin = `http://127.0.0.1:${port}`
    const response = await fetchImpl(`${origin}${LAUNCH_PATH}`, {
      method: 'POST',
      headers: { origin, authorization: `Bearer ${token}` },
    })
    if (!response.ok) return null
    const { url } = (await response.json()) as { url: string }
    return url
  } catch {
    return null
  }
}

export async function runWeb(options: WebOptions): Promise<void> {
  const origin = `http://127.0.0.1:${options.port}`
  if (!(await portIsFree(options.port))) {
    const relaunch = await requestLaunchUrl(options.dataDir, options.port)
    if (relaunch) {
      console.log(`KATANA Console 已经开着。在浏览器里打开（链接只能用一次，10 分钟内有效）：${relaunch}`)
      if (options.open) openBrowser(relaunch)
      return
    }
    console.log(`端口 ${options.port} 已被占用，多半是已经开着一个 KATANA Console：在浏览器里打开 ${origin}/`)
    console.log('（要同时再开一个，用 --port 换端口；换了端口，浏览器里存的工作区不跟过去。）')
    if (options.open) openBrowser(`${origin}/`)
    return
  }
  mkdirSync(options.dataDir, { recursive: true })
  const token = generateToken()
  const log = (text: string, error?: unknown) =>
    console.error(error instanceof Error ? `${text}：${error.message}` : text)
  const {
    sources,
    historyControl,
    credentials,
    connections,
    connectionList,
    dataSources,
    network,
    chat,
    inbox,
    tasks,
    monitor,
    closeMonitor,
    flushDerivatives,
  } = createProductionSources({
    // 没有外壳交来的主密钥：保险箱不可用（原因写的是「只有桌面版能保存密钥」）。
    vault: createVaultFromInit(undefined),
    dataDir: options.dataDir,
    log,
  })
  const site = createSite({ root: options.webRoot, token })
  const service = createService({
    token,
    allowedOrigins: [origin],
    version: packageJson.version,
    hub: sources.hub,
    credentials,
    ...(connections ? { connections } : {}),
    connectionList,
    dataSources,
    network,
    chat,
    inbox,
    tasks,
    monitor,
    historyCache: historyControl,
    site,
  })
  try {
    await service.listen(options.port)
  } catch (error) {
    sources.close()
    throw error
  }
  const runtime = runtimeFile(options.dataDir, options.port)
  writeFileSync(runtime, JSON.stringify({ port: options.port, token, pid: process.pid }), { mode: 0o600 })
  const launch = site.launchUrl(options.port)
  console.log(`KATANA Console ${packageJson.version} 已启动。`)
  console.log(`在浏览器里打开（链接只能用一次，10 分钟内有效）：${launch}`)
  console.log(`数据目录：${options.dataDir}`)
  console.log('关掉这个窗口（或按 Ctrl+C）就退出。')
  if (options.open) openBrowser(launch)

  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    void service
      .close()
      .finally(async () => {
        rmSync(runtime, { force: true })
        sources.close()
        await flushDerivatives()
        network.close()
        tasks.close()
        closeMonitor()
      })
      .finally(() => process.exit(0))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
