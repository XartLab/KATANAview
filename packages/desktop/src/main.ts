// SPDX-License-Identifier: AGPL-3.0-only
// KATANA Console 的 Electron 主进程（决策记录 0020）：单实例；拉起并监管本机服务（跑在 utilityProcess 里）；
// 服务就绪后开窗口，用自定义协议 katana://app 载入打包好的界面；退出时先请服务收尾。
// 整体结构照 OpenChart 的 platform/desktop（main.ts、backend-process.ts，longsurf-ai/openchart，2026-10-16 读，
// 只照思路自己写）：主进程不跑业务，只管服务的生死与窗口。
//
// 开发时可以让窗口载入开发服务器：KATANA_DESKTOP_DEV_URL=http://127.0.0.1:5173（只在没打包时认，只认回环地址的 http）；
// 这时本机服务允许的来源就是开发服务器的来源。

import { stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell, utilityProcess } from 'electron'
import { generateToken } from '@katanaview/service/access'
import { APP_ORIGIN, APP_SCHEME, APP_URL, isAppPage, resolveAppFile } from './app-protocol.ts'
import { IPC_SERVICE, IPC_SERVICE_CHANGED } from './ipc.ts'
import { startService, type ServiceChild, type ServiceHandle } from './service-supervisor.ts'
import { allowNavigation, decideWindowOpen } from './window-policy.ts'

// 打包后 main、preload、service 三个文件和 web 目录都在同一个目录里（scripts/build.mjs 生成）。
const bundleDirectory = __dirname
// service.cjs 在 electron-builder.yml 里 asarUnpack 了：子进程要从真实路径（app.asar.unpacked）启动，不走 asar 的虚拟路径。
const SERVICE_ENTRY = join(bundleDirectory, 'service.cjs').replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)
const PRELOAD_ENTRY = join(bundleDirectory, 'preload.cjs')
const WEB_ROOT = join(bundleDirectory, 'web')

function developmentUrl(): URL | null {
  const raw = process.env.KATANA_DESKTOP_DEV_URL
  if (!raw || app.isPackaged) return null
  const url = new URL(raw)
  if (url.protocol !== 'http:' || (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost'))
    throw new Error('KATANA_DESKTOP_DEV_URL 只认回环地址的 http 网址')
  return url
}

const development = developmentUrl()
/** 界面的来源：本机服务只允许这一个，IPC 也只信从它来的页面。 */
const appOrigin = development ? development.origin : APP_ORIGIN
const startUrl = development ? development.href : APP_URL

// 自定义协议要在 ready 之前登记特权：标准协议（有来源）、安全上下文（IndexedDB、Worker、fetch 到 http://127.0.0.1 都要）。
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
])

let service: ServiceHandle | undefined
/** 本次启动的服务地址与 token，只在内存里；服务没在跑是 null。 */
let endpoint: { url: string; token: string } | null = null
let quitting = false

const webPreferences = {
  preload: PRELOAD_ENTRY,
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
} as const

function notifyWindows() {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(IPC_SERVICE_CHANGED)
}

async function launchService(): Promise<void> {
  const token = generateToken()
  const handle = startService({
    fork: () =>
      utilityProcess.fork(SERVICE_ENTRY, [], {
        serviceName: 'KATANA 本机服务',
        stdio: 'inherit',
      }) as unknown as ServiceChild,
    // token 只经子进程的私有消息通道交过去，不进命令行参数。
    init: { type: 'init', token, allowedOrigins: [appOrigin], version: app.getVersion() },
    onExit: (code) => void serviceExited(code),
  })
  const port = await handle.ready
  service = handle
  endpoint = { url: `http://127.0.0.1:${port}`, token }
  notifyWindows()
  console.log(`KATANA 本机服务已就绪：127.0.0.1:${port}`)
}

/** 服务意外退出：界面会因为健康检查失败显示断开；这里提示重启，重启失败了再问，直到起来或者用户选退出。 */
async function serviceExited(code: number): Promise<void> {
  service = undefined
  endpoint = null
  if (quitting) return
  notifyWindows()
  let problem = `KATANA 本机服务意外退出了（退出码 ${code}）。`
  for (;;) {
    const options = {
      type: 'error' as const,
      title: 'KATANA 本机服务已停止',
      message: problem,
      detail: '行情与连接暂时不可用，界面里的工作区没有丢。可以重启本机服务，或者退出。',
      buttons: ['重启本机服务', '退出'],
      defaultId: 0,
      cancelId: 1,
    }
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
    if (response !== 0 || quitting) {
      app.quit()
      return
    }
    try {
      await launchService()
      return
    } catch (error) {
      problem = `本机服务没能重启：${error instanceof Error ? error.message : String(error)}`
    }
  }
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#0b0b0c',
    title: 'KATANA Console',
    webPreferences,
  })
  window.once('ready-to-show', () => window.show())
  void window.loadURL(startUrl)
  return window
}

/** 每个页面（含 window.open 出来的）都套同样的导航与新窗口策略。 */
function hardenWebContents(contents: Electron.WebContents) {
  contents.on('will-navigate', (event, url) => {
    if (!allowNavigation(url, appOrigin)) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    const decision = decideWindowOpen(url, appOrigin)
    if (decision === 'external') void shell.openExternal(url)
    if (decision !== 'allow') return { action: 'deny' }
    return { action: 'allow', overrideBrowserWindowOptions: { width: 1280, height: 800, webPreferences } }
  })
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppFile(WEB_ROOT, request.url)
    if (!file) return new Response('Not Found', { status: 404 })
    try {
      if (!(await stat(file)).isFile()) return new Response('Not Found', { status: 404 })
      return await net.fetch(pathToFileURL(file).toString())
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  })
}

async function boot() {
  registerAppProtocol()
  // 界面用不到的权限一律拒绝；写剪贴板（复制数据）与全屏放行。
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(allowed.has(permission)),
  )
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission))
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents))

  // 只把地址与 token 给界面本身的主页面：别的页面、别的 frame 问都得 null。
  ipcMain.handle(IPC_SERVICE, (event) => {
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame || !isAppPage(frame.url, appOrigin)) return null
    return endpoint
  })

  await launchService()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && endpoint) createWindow()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0]
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  // 退出：先请服务收尾（限时没走就强杀），再真的退出。
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    const running = service
    if (!running) return
    event.preventDefault()
    void running.stop().finally(() => app.quit())
  })
  void app
    .whenReady()
    .then(boot)
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      console.error(message)
      dialog.showErrorBox('KATANA Console 没能启动', message)
      quitting = true
      app.exit(1)
    })
}
