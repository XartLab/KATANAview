// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { RouterProvider } from '@tanstack/react-router'
import { LogoSources } from './ui/LogoSources'
import { createRoot } from 'react-dom/client'
import { installAgentBridge } from './agent/bridge'
import { attachWorkerLogging, installGlobalLogging } from './logging/global'
import { installTruncationTitles } from './ui/truncation-title'
import { installWorkspaceScroll } from './styles/workspace-scroll'
import { localService } from './connections/service/local-service'
import { clockMessage } from './connections/clock'
import { currentReplay, subscribeReplay, type ReplayMessage } from './connections/sources/replay'
import { attachFeedTraffic } from './connections/sources/feed-traffic'
import { startServiceFeeds } from './connections/sources/service-feeds'
import { createBrowserLedger } from './ledger/browser'
import { idbBriefPort } from './analysis/brief/idb-port'
import { createLinkBridge, openLinkChannel } from './panels/kit/link-bridge'
import { createFlowClient, FlowContext } from './panels/kit/paint/flow-client'
import type { DisplayMessage } from './panels/kit/paint/display'
import { createPaintClient, PaintContext } from './panels/kit/paint/paint-client'
import { currentRendering, subscribeAppearance } from './styles/appearance'
import { createConsoleRouter } from './router'
import { markBoot, startOnboarding } from './shell/onboarding/onboarding-model'
import { displayZone, subscribeDisplayZone, type ZoneMessage } from './time/current'
import { WORKSPACE_STORAGE_KEY, type StoragePort } from './workspace/model'
import { playAlert } from './panels/kit/alerts/sound-events'
import { alertMirror } from './connections/service/alerts-mirror'
import { followAlertLog } from './workspace/monitors/alert-log'
import { watchLiquidations } from './execution/liquidations'
import { followLotReminders } from './workspace/monitors/lot-reminders'
import { notifyDesktop } from './shell/alerts/alert-notify'
import { notifyLiquidation } from './shell/alerts/liquidation-notice'
import { followAlerts } from './workspace/follow/follow-alerts'
import { followAppearance } from './workspace/follow/follow-appearance'
import { followUpdownToService } from './workspace/follow/follow-updown-to-service'
import { followDisplayZone } from './workspace/follow/follow-display-zone'
import { followHotkeys } from './workspace/follow/follow-hotkeys'
import { followPacks } from './workspace/follow/follow-packs'
import { followSoundSettings } from './workspace/follow/follow-sound'
import { followOrderSounds, followRefusedSounds } from './workspace/monitors/order-sounds'
import { holdsSoundWindow, runInSoundWindow } from './workspace/monitors/sound-window'
import { followVoice } from './workspace/follow/follow-voice'
import { announceConnected } from './shell/connections/connected-notice'
import { followConnections } from './workspace/monitors/connection-sync'
import { followConnectionSounds } from './workspace/monitors/connection-sounds'
import { followFeedHealthLog } from './workspace/monitors/feed-health-log'
import { followTabAttention } from './workspace/follow/follow-tab-attention'
import { i18n } from './i18n/i18n'
import { userLocales } from './i18n/user-locales-app'
import { followLanguage } from './workspace/follow/follow-language'
import { createWindowLocks } from './workspace/window-locks'
import { createConsoleController, PREFS_STORAGE_KEY, TEMPLATE_STORAGE_KEY } from './workspace/store'
import { SCRIPT_STORAGE_KEY } from './workspace/script-storage'
// 字体照 OpenMarket：界面与数字用 Inter，等宽用 JetBrains Mono（均为 OFL，随应用打包）；中文落到系统字体。
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@katana-ui/tokens/tokens.css'
import './styles/base.css'
import './styles/layers.css'
import './ui/ui.css'
import './styles/shell.css'
import './styles/panel.css'
import './styles/symbol.css'
import './styles/connections.css'
import './styles/top-menu.css'
import './styles/chat.css'
import './styles/trace.css'
import './styles/graphite.css'
// @katana-ui/react 的 Tailwind 类不分层，要压得过上面没分层的旧样式，所以排在最后（@katana-ui/react 的 src/ui.css 开头写了为什么）。
import '@katana-ui/react/ui.css'
import './styles/trade-colors.css'
import './shell/onboarding/onboarding-boot.css'

const root = document.getElementById('root')
if (!root) throw new Error('Console root missing')

let storage: StoragePort
try {
  storage = window.localStorage
  storage.getItem(WORKSPACE_STORAGE_KEY)
} catch {
  const memory = new Map<string, string>()
  storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value)
    },
  }
}

// 交易台账（决策记录 0014）：存在 IndexedDB 里，多标签页互相通知。
const { ledger, dispose: disposeLedger } = createBrowserLedger()
// 多窗口（决策记录 0028）：同一工作区只在一个窗口打开（Web Locks），联动组跨窗口（BroadcastChannel）。
// A 股看板的稿件（#1802）：也存在 IndexedDB 里（另一个库）。
// 要在控制器写存档之前判：存过东西的就是老用户。
startOnboarding(storage, { workspace: WORKSPACE_STORAGE_KEY, prefs: PREFS_STORAGE_KEY })
markBoot(document.documentElement)
const controller = createConsoleController(storage, ledger, undefined, {
  locks: createWindowLocks(),
  bridge: createLinkBridge(openLinkChannel()),
  briefs: idbBriefPort(),
})
import.meta.hot?.dispose(disposeLedger)
import.meta.hot?.dispose(controller.dispose)
import.meta.hot?.dispose(() => controller.execution.dispose())
// 多窗口：另一个窗口改了存档，这里跟着更新。
const syncWindow = (event: StorageEvent) => {
  if (event.key === WORKSPACE_STORAGE_KEY) {
    if (event.newValue?.startsWith('{"scriptCommit":')) controller.receivePrefs()
    controller.receiveArchive(event.newValue)
  }
  if (event.key === TEMPLATE_STORAGE_KEY) controller.receiveTemplates()
  if (event.key === PREFS_STORAGE_KEY || event.key === SCRIPT_STORAGE_KEY) controller.receivePrefs()
}
window.addEventListener('storage', syncWindow)
import.meta.hot?.dispose(() => window.removeEventListener('storage', syncWindow))

// 没人接住的异常（error、unhandledrejection）记进日志面板。
const stopGlobalLogging = installGlobalLogging()
import.meta.hot?.dispose(stopGlobalLogging)
const stopTruncationTitles = installTruncationTitles()
import.meta.hot?.dispose(stopTruncationTitles)
const stopWorkspaceScroll = installWorkspaceScroll(document)
import.meta.hot?.dispose(stopWorkspaceScroll)
installAgentBridge(controller)
// 外观（主题、减少透明度）在第一次渲染之前套到根节点，之后跟着个人偏好走。
const stopAppearance = followAppearance(controller)
import.meta.hot?.dispose(stopAppearance)
// 涨跌约定同步给本机服务：服务推的邮件按它给涨跌上色（#3089）。
const stopUpdownSync = followUpdownToService(controller)
import.meta.hot?.dispose(stopUpdownSync)
// 提示音的总音量与静音跟着个人偏好走（别的标签页改了也跟上）。
const stopSound = followSoundSettings(controller)
import.meta.hot?.dispose(stopSound)
// 界面语言（#382）：跟着个人偏好（或系统语言）切，不重载页面；第一次的语言目录加载完再渲染，免得先闪一下中文。
// 用户新建的语言先登记进目录，固定了这种语言的偏好才认得它。
await userLocales.restore()
const language = followLanguage(controller)
import.meta.hot?.dispose(language.stop)
// 显示时区同理：偏好变了，这个线程里的镜像（src/time/current.ts）跟着改；画图 Worker 另有一份，下面发给它。
const stopZone = followDisplayZone(controller)
import.meta.hot?.dispose(stopZone)
// 改过的快捷键同理：按键匹配和菜单上标的键读 src/hotkeys/bindings.ts 的镜像。
const stopHotkeys = followHotkeys(controller)
import.meta.hot?.dispose(stopHotkeys)
// 扩展包登记的语言包、配色、帮助并进现有的目录（#2058）；分析工具与看板模板用到时才取，同一份清单。
const stopPacks = followPacks()
import.meta.hot?.dispose(stopPacks)
// 价格告警只在本机服务里判断（决策记录 0041，页面关着也触发）；页面读一份镜像，触发了在日志里记一条、弹提示（AlertToasts）。
// 提示音与系统通知几个标签页只发一遍：Web Locks 选一个（那一个关了下一个接上），在后台也发；没有 Web Locks 的浏览器每个标签页各发各的。
const stopAlertMirror = alertMirror.start()
import.meta.hot?.dispose(stopAlertMirror)
const stopAlertLog = followAlertLog(alertMirror)
import.meta.hot?.dispose(stopAlertLog)
// 图上的指标改了参数、画线挪了，看着它们的提醒跟着用新的（#1991）。
const stopAlertFollow = followAlerts({ controller, mirror: alertMirror })
import.meta.hot?.dispose(stopAlertFollow)
// 持仓提醒（#3067）跟着台账停：批次卖完了，它的提醒停下并写明原因。
const stopLotReminders = followLotReminders({
  ledger: controller.ledger,
  execution: controller.execution,
  mirror: alertMirror,
  act: controller.alertAction,
})
import.meta.hot?.dispose(stopLotReminders)
// 语音播报（#3048）也挂在这里：价格告警的新触发跟提示音一起交给它，A 股异动由它自己拉收件箱；几个标签页只念一遍。
const announceAlerts = () => {
  const voice = followVoice(controller)
  const stopFired = alertMirror.onFired((fired) => {
    // 几条一起触发时冷却只让第一条响。
    for (const item of fired) playAlert(item.sound)
    notifyDesktop(controller, fired)
    // 持仓提醒记下的事（除权除息、行情停了）不是价格碰到了，不按「现价」念。
    voice.fired(fired.filter((item) => !item.notice))
  })
  // 强平的提示音跟订单的一起出（order-sounds.ts）；这里只发系统通知，同样只在这一个窗口发。
  const stopLiquidations = watchLiquidations(controller.ledger, controller.execution, (notice) =>
    notifyLiquidation(controller, controller.ledger, notice),
  )
  // 订单的提示音也只在这一个标签页响（连接的提示音认同一个，见下面的 audible）。
  const stopOrders = followOrderSounds(controller)
  return () => {
    stopLiquidations()
    stopFired()
    stopOrders()
    voice.stop()
  }
}
const stopAlertVoice = runInSoundWindow(announceAlerts)
import.meta.hot?.dispose(stopAlertVoice)
// 下单被挡回的那一声在发起下单的窗口响，每个窗口都听自己的。
const stopRefusedSounds = followRefusedSounds(controller)
import.meta.hot?.dispose(stopRefusedSounds)
// 画图 Worker：DOM、磁带这类面板在它里面收行情、画画布（图表包决策记录 0006）。
const paintWorker = new Worker(new URL('./paint-worker.ts', import.meta.url), { type: 'module' })
// Worker 里没人接住的异常记进日志（#748）。
attachWorkerLogging(paintWorker, 'paint')
// 两个 Worker 里各自数的行情订阅与最近数据，每秒报回来（日志面板顶上的「行情源」摘要用，#1666）。
attachFeedTraffic(paintWorker, 'paint')
// Worker 里的画家（成交带、热力图的时间……）也按显示时区写时间：先发一次现在的，之后每次变了再发。
const sendZone = () => paintWorker.postMessage({ type: 'zone', zone: displayZone() } satisfies ZoneMessage)
sendZone()
const stopZoneToWorker = subscribeDisplayZone(sendZone)
import.meta.hot?.dispose(stopZoneToWorker)
// 本机服务的行情链路（#324）：主线程自己连服务、watch 数据源清单，并把地址和清单发给两个 Worker，它们各连各的。
// 行情都经服务：连接窗里的「（本机服务）」数据源不开，就没有任何面板取数。
const serviceFeeds = startServiceFeeds(localService)
// 连接、断线的提示音（#744）：数据源与本机服务从已连接变成断开时响断开音，恢复时响连接音，10 秒内的抖动只响一次。
// 看不见的页签有事时点灯（#2291）：告警、成交、断线命中的面板在它的页签上点灯，切过去清掉；断线用的是提示音这条去抖后的结果。
const tabAttention = followTabAttention(controller)
import.meta.hot?.dispose(tabAttention.stop)
const stopConnectionSounds = followConnectionSounds(controller, {
  onAnnounce: tabAttention.connections,
  audible: holdsSoundWindow,
})
import.meta.hot?.dispose(stopConnectionSounds)
// 行情源的连上、断开、重连、没在更新写进日志（#1666）：日志面板里按来源看哪个源、哪一步出了问题。
const stopFeedHealthLog = followFeedHealthLog(controller)
import.meta.hot?.dispose(stopFeedHealthLog)
// 要密钥的模拟盘连接：连接列表的「连接」「断开」告诉本机服务真的连上、断开账户通道（#1484）。
const stopConnections = followConnections(controller, { notify: announceConnected })
import.meta.hot?.dispose(stopConnections)
// Worker 的「现在」跟页面一致（#979）：先于地址与清单发，数据源一建好取数的窗口就对。
paintWorker.postMessage(clockMessage())
// 帧率上限与文字对齐（设置 › 渲染）：先发一次现在的，外观变了再发。
const sendDisplay = () => {
  const { frameCap, snapText } = currentRendering()
  paintWorker.postMessage({ type: 'display', frameCap, snapText } satisfies DisplayMessage)
}
sendDisplay()
const stopDisplayToWorker = subscribeAppearance(sendDisplay)
import.meta.hot?.dispose(stopDisplayToWorker)
serviceFeeds.attach(paintWorker)
import.meta.hot?.dispose(serviceFeeds.stop)
const paint = createPaintClient(paintWorker)
// 开发用：在浏览器里量「标脏到画完」的延迟（docs/contributing/testing.md）。正式构建里没有。
if (import.meta.env.DEV) Object.assign(window, { katanaPaint: paint })
// 订单流 Worker：非时间柱在它里面取逐笔、建柱（#101、#102）；第一次用到时才建。
let flowWorker: Worker | null = null
const flow = createFlowClient(() => {
  flowWorker = new Worker(new URL('./flow-worker.ts', import.meta.url), { type: 'module' })
  attachWorkerLogging(flowWorker, 'flow')
  attachFeedTraffic(flowWorker, 'flow')
  flowWorker.postMessage(clockMessage())
  serviceFeeds.attach(flowWorker)
  flowWorker.postMessage({ type: 'replay', replay: currentReplay() } satisfies ReplayMessage)
  return flowWorker
})
// 市场回放（#132）：回放变了，告诉两个 Worker，它们里面的回放数据源按同一组参数走。
const stopReplay = subscribeReplay(() => {
  const message: ReplayMessage = { type: 'replay', replay: currentReplay() }
  paintWorker.postMessage(message)
  flowWorker?.postMessage(message)
})
import.meta.hot?.dispose(stopReplay)
await language.ready
createRoot(root).render(
  <I18nProvider i18n={i18n}>
    <PaintContext value={paint}>
      <FlowContext value={flow}>
        <LogoSources>
          <RouterProvider router={createConsoleRouter(controller)} />
        </LogoSources>
      </FlowContext>
    </PaintContext>
  </I18nProvider>,
)
