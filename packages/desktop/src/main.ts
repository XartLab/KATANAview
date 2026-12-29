// SPDX-License-Identifier: AGPL-3.0-only
// KATANA Console 的 Electron 主进程（决策记录 0020）：单实例；拉起并监管本机服务（跑在 utilityProcess 里）；
// 服务就绪后开窗口，用自定义协议 katana://app 载入打包好的界面；退出时先请服务收尾。
// 整体结构照 OpenChart 的 platform/desktop（main.ts、backend-process.ts，longsurf-ai/openchart，2026-10-16 读，
// 只照思路自己写）：主进程不跑业务，只管服务的生死与窗口。
//
// 开发时可以让窗口载入开发服务器：KATANA_DESKTOP_DEV_URL=http://127.0.0.1:5173（只在没打包时认，只认回环地址的 http）；
// 这时本机服务允许的来源就是开发服务器的来源。

import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  utilityProcess,
} from 'electron'
import { generateToken } from '@katanaview/service/access'
import { APP_ORIGIN, APP_SCHEME, APP_URL, isAppPage, resolveAppFile } from './app-protocol.ts'
import { IPC_APPEARANCE, IPC_SERVICE, IPC_SERVICE_CHANGED } from './ipc.ts'
import { DEFAULT_WINDOW_BACKGROUND, parseWindowAppearance } from './window-appearance.ts'
import { loadVaultInit } from './master-key.ts'
import { shellLanguage, shellText } from './shell-text.ts'
import { SYSTEM_PROXY_PROBE_URL, watchSystemProxy, type SystemProxyWatcher } from './system-proxy.ts'
import { startService, type ServiceChild, type ServiceHandle } from './service-supervisor.ts'
import { allowNavigation, decideWindowOpen } from './window-policy.ts'
import {
  decodeWindowState,
  restoreBounds,
  serializeWindowState,
  windowUrl,
  workspaceIdFromUrl,
  type DisplayInfo,
  type Rect,
  type SavedWindow,
  type WindowStateFile,
} from './window-state.ts'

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
/** 面板起的引擎在跑：关最后一个窗口、退出应用前先问。 */
let engineRunning = false
/** 系统代理的监视（#1609）：服务启动时取一次交给 init，之后定时、窗口聚焦时再问，变了经 handle 发给服务；服务重启后沿用。 */
let systemProxy: SystemProxyWatcher | undefined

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
  // 先问系统用哪个代理再起服务，init 里带着，服务一启动就知道（不会先直连一轮）。
  systemProxy ??= watchSystemProxy({
    resolve: () => session.defaultSession.resolveProxy(SYSTEM_PROXY_PROBE_URL),
    onChange: (proxy) => service?.setSystemProxy(proxy),
  })
  const proxy = await systemProxy.refresh()
  const handle = startService({
    fork: () =>
      utilityProcess.fork(SERVICE_ENTRY, [], {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 进程名只出现在日志与系统进程列表里，不是界面文字
        serviceName: 'KATANA 本机服务',
        stdio: 'inherit',
        // 安装包里带了引擎时（resources/engine），服务用它起引擎，用户不用填 k-atana 文件夹。
        env: {
          ...process.env,
          ...(app.isPackaged ? { KATANA_ENGINE_BUNDLE: join(process.resourcesPath, 'engine') } : {}),
        },
      }) as unknown as ServiceChild,
    // token 与密钥保险箱的主密钥（#405）只经子进程的私有消息通道交过去，不进命令行参数。
    init: {
      type: 'init',
      token,
      allowedOrigins: [appOrigin],
      version: app.getVersion(),
      systemProxy: proxy,
      // 交易模块的库放在用户数据目录下（决策记录 0029 第 7 节）
      dataDir: join(app.getPath('userData'), 'trading'),
      vault: loadVaultInit({
        directory: join(app.getPath('userData'), 'secrets'),
        safeStorage,
        platform: process.platform,
      }),
    },
    onExit: (code) => void serviceExited(code),
    onEngine: (running) => {
      engineRunning = running
    },
  })
  const port = await handle.ready
  service = handle
  // 启动的这段时间里系统代理变了的，补发一次（onChange 那时 service 还没赋值）。
  if (systemProxy.last !== undefined && systemProxy.last !== proxy) handle.setSystemProxy(systemProxy.last)
  endpoint = { url: `http://127.0.0.1:${port}`, token }
  notifyWindows()
  console.log(`KATANA 本机服务已就绪：127.0.0.1:${port}`)
}

/** 服务意外退出：界面会因为健康检查失败显示断开；这里提示重启，重启失败了再问，直到起来或者用户选退出。 */
async function serviceExited(code: number): Promise<void> {
  service = undefined
  endpoint = null
  engineRunning = false
  if (quitting) return
  notifyWindows()
  const language = shellLanguage(app.getLocale())
  let problem = shellText(
    /*i18n*/ {
      id: 'desktop.service.crashed.exited',
      message: 'KATANA 本机服务意外退出了（退出码 {code}）。',
      values: { code },
    },
    language,
  )
  for (;;) {
    const options = {
      type: 'error' as const,
      title: shellText(/*i18n*/ { id: 'desktop.service.crashed.title', message: 'KATANA 本机服务已停止' }, language),
      message: problem,
      detail: shellText(
        /*i18n*/ {
          id: 'desktop.service.crashed.detail',
          message: '行情与连接暂时不可用，界面里的工作区没有丢。可以重启本机服务，或者退出。',
        },
        language,
      ),
      buttons: [
        shellText(/*i18n*/ { id: 'desktop.service.crashed.restart', message: '重启本机服务' }, language),
        shellText(/*i18n*/ { id: 'desktop.service.crashed.quit', message: '退出' }, language),
      ],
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
      problem = shellText(
        /*i18n*/ {
          id: 'desktop.service.crashed.restartFailed',
          message: '本机服务没能重启：{reason}',
          values: { reason: error instanceof Error ? error.message : String(error) },
        },
        language,
      )
    }
  }
}

// 多窗口（决策记录 0028）：一个窗口看一个工作区，主进程记下开着的每个窗口，重开应用时按记录恢复。
// 记录在这个应用自己的数据目录里（userData/windows.json），不在界面的 localStorage 存档里：位置、屏幕是窗口的事，不是工作区的事。
// 记录的格式与「记录 + 现在的屏幕 → 放哪」是 window-state.ts 的纯函数，这里只读屏幕、读写文件、开窗口。
const windowStateFile = () => join(app.getPath('userData'), 'windows.json')

const displayInfo = (display: Electron.Display): DisplayInfo => ({
  id: display.id,
  bounds: display.bounds,
  workArea: display.workArea,
})

const trackedWindows = new Map<BrowserWindow, { workspaceId: string | null }>()
/** 最近聚焦过的窗口：再开一个实例时聚焦它，而不是第一个。 */
let lastFocused: BrowserWindow | null = null
/** 退出时（或最后一个窗口关掉时）定格：之后关窗口不再改记录，下次启动恢复的就是关之前的那一组。 */
let recordFrozen = false
let saveTimer: NodeJS.Timeout | undefined

function windowSnapshot(): WindowStateFile {
  const windows: SavedWindow[] = []
  for (const [window, info] of trackedWindows) {
    if (window.isDestroyed()) continue
    // 正常状态下的位置与大小（最大化、最小化、全屏时也是之前的），最大化另记一个标记。
    const bounds = window.getNormalBounds()
    windows.push({
      workspaceId: info.workspaceId,
      bounds,
      display: displayInfo(screen.getDisplayMatching(bounds)),
      maximized: window.isMaximized(),
    })
  }
  return { version: 1, windows }
}

function saveWindowState() {
  clearTimeout(saveTimer)
  if (recordFrozen) return
  try {
    const target = windowStateFile()
    // 先写临时文件再改名：写到一半被杀也不会留下半份记录。
    writeFileSync(`${target}.tmp`, serializeWindowState(windowSnapshot()))
    renameSync(`${target}.tmp`, target)
  } catch (error) {
    console.error(`窗口记录没存上：${error instanceof Error ? error.message : String(error)}`)
  }
}

function scheduleSaveWindowState() {
  if (recordFrozen) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveWindowState, 500)
}

function freezeWindowState() {
  if (recordFrozen) return
  saveWindowState()
  recordFrozen = true
}

function readWindowState(): SavedWindow[] {
  try {
    return decodeWindowState(readFileSync(windowStateFile(), 'utf8'))?.windows ?? []
  } catch {
    return []
  }
}

/**
 * 记下这个窗口：看的工作区从网址的哈希取（路由换了工作区、刷新都会变），挪动、改大小、最大化都存一份。
 * 关一个窗口只关它：还有别的窗口开着，这个窗口就不再恢复；它是最后一个（或者整个应用在退出）就定格，
 * 下次启动按关之前那一组恢复。
 */
function trackWindow(window: BrowserWindow) {
  const info = { workspaceId: workspaceIdFromUrl(window.webContents.getURL()) }
  trackedWindows.set(window, info)
  const update = () => {
    info.workspaceId = workspaceIdFromUrl(window.webContents.getURL())
    scheduleSaveWindowState()
  }
  window.webContents.on('did-navigate-in-page', update)
  window.webContents.on('did-finish-load', update)
  window.on('move', scheduleSaveWindowState)
  window.on('resize', scheduleSaveWindowState)
  window.on('maximize', scheduleSaveWindowState)
  window.on('unmaximize', scheduleSaveWindowState)
  window.on('restore', scheduleSaveWindowState)
  window.on('focus', () => {
    lastFocused = window
  })
  window.on('close', (event) => {
    // macOS 关光窗口应用还在、引擎照跑；别的系统关最后一个窗口就是退出。
    const last = BrowserWindow.getAllWindows().length === 1
    if (!quitting && last && process.platform !== 'darwin' && !confirmStoppingEngine()) {
      event.preventDefault()
      return
    }
    if (!quitting && BrowserWindow.getAllWindows().length > 1) {
      trackedWindows.delete(window)
      scheduleSaveWindowState()
    } else freezeWindowState()
  })
  window.on('closed', () => {
    trackedWindows.delete(window)
    if (lastFocused === window) lastFocused = null
  })
  scheduleSaveWindowState()
}

/** 新开窗口的底色：界面最近一次告诉的地面色（换到浅色主题后再开窗口不闪一下黑）。 */
let windowBackground = DEFAULT_WINDOW_BACKGROUND

type WindowPlacement = { workspaceId: string | null; bounds: Rect | null; maximized: boolean }

/** 关面板前提示交易风险。点了关就不再问第二次。 */
function confirmStoppingEngine(): boolean {
  if (!engineRunning) return true
  const language = shellLanguage(app.getLocale())
  const choice = dialog.showMessageBoxSync({
    type: 'warning',
    message: shellText(/*i18n*/ { id: 'desktop.quit.engine.title', message: '策略引擎可能还在跑' }, language),
    detail: shellText(
      /*i18n*/ {
        id: 'desktop.quit.engine.detail',
        message: '关闭 KATANA 会请求引擎退出。策略可能仍在交易，请核对引擎和仓位。已经挂在交易所的止损单还在。',
      },
      language,
    ),
    buttons: [
      shellText(/*i18n*/ { id: 'desktop.quit.engine.keep', message: '继续运行' }, language),
      shellText(/*i18n*/ { id: 'desktop.quit.engine.close', message: '仍然关闭' }, language),
    ],
    defaultId: 0,
    cancelId: 0,
  })
  if (choice !== 1) return false
  engineRunning = false
  return true
}

function createWindow(
  { workspaceId, bounds, maximized }: WindowPlacement = { workspaceId: null, bounds: null, maximized: false },
) {
  const window = new BrowserWindow({
    ...(bounds ?? { width: 1440, height: 900 }),
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: windowBackground,
    title: 'KATANA Console',
    webPreferences,
  })
  window.once('ready-to-show', () => {
    if (maximized) window.maximize()
    window.show()
  })
  void window.loadURL(windowUrl(startUrl, workspaceId))
  return window
}

/** 启动（或 macOS 上点图标、所有窗口都关了以后再开）：按记录恢复窗口，没有记录就开一个默认的。 */
function restoreWindows() {
  recordFrozen = false
  const saved = readWindowState()
  if (saved.length === 0) {
    createWindow()
    return
  }
  const displays = screen.getAllDisplays().map(displayInfo)
  const primary = displayInfo(screen.getPrimaryDisplay())
  for (const entry of saved) {
    // 记录里的屏幕不在了就落到主屏、大小限制在主屏的工作区内（window-state.ts）。
    const { bounds } = restoreBounds(entry, displays, primary)
    createWindow({ workspaceId: entry.workspaceId, bounds, maximized: entry.maximized })
  }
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
    // outlivesOpener：关掉打开它的那个窗口不连带关掉它（实测：默认会，哪怕页面里 window.open 带了 noopener）；多窗口里每个窗口各管各的。
    return {
      action: 'allow',
      outlivesOpener: true,
      overrideBrowserWindowOptions: { width: 1280, height: 800, webPreferences },
    }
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
  app.on('browser-window-created', (_event, window) => trackWindow(window))
  // 用户多半是切了 Clash 的系统代理再回到窗口：聚焦时问一次系统，不等定时器。
  app.on('browser-window-focus', () => void systemProxy?.refresh())

  // 只把地址与 token 给界面本身的主页面：别的页面、别的 frame 问都得 null。
  ipcMain.handle(IPC_SERVICE, (event) => {
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame || !isAppPage(frame.url, appOrigin)) return null
    return endpoint
  })
  // 界面换了主题（#2734）：系统标题栏、窗口边框跟着深浅走，所有窗口的底色换成地面色。只收界面主页面发来的、校验过的值。
  ipcMain.on(IPC_APPEARANCE, (event, value: unknown) => {
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame || !isAppPage(frame.url, appOrigin)) return
    const appearance = parseWindowAppearance(value)
    if (!appearance) return
    nativeTheme.themeSource = appearance.scheme
    windowBackground = appearance.background
    for (const window of BrowserWindow.getAllWindows()) window.setBackgroundColor(appearance.background)
  })

  await launchService()
  restoreWindows()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && endpoint) restoreWindows()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // 再开一个实例：聚焦最近用过的窗口（不是第一个）；没有窗口（macOS 关光了窗口但应用还在）就按记录恢复。
  app.on('second-instance', () => {
    const recent = lastFocused && !lastFocused.isDestroyed() ? lastFocused : undefined
    const window = recent ?? BrowserWindow.getAllWindows()[0]
    if (!window) {
      if (endpoint) restoreWindows()
      return
    }
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  // 退出：先请服务收尾（限时没走就强杀），再真的退出。
  app.on('before-quit', (event) => {
    if (quitting) return
    if (!confirmStoppingEngine()) return event.preventDefault()
    freezeWindowState()
    quitting = true
    systemProxy?.stop()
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
      dialog.showErrorBox(
        shellText(
          /*i18n*/ { id: 'desktop.boot.failed', message: 'KATANA Console 没能启动' },
          shellLanguage(app.getLocale()),
        ),
        message,
      )
      quitting = true
      app.exit(1)
    })
}
