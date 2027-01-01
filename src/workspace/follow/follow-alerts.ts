// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertWatch, PriceAlert } from '@katanaview/alerts'
import { subscribeStudyModules } from '@katanaview/chart'
import type { AlertMirror } from '../../connections/service/alerts-mirror'
import type { PanelInstance } from '../../panels/kit/types'
import type { ConsoleController } from '../store'

// 图上的指标改了参数、画线挪了位置，看着它们的提醒跟着用新的（#1991）。TradingView 的提醒是建的那一刻的快照，改了要重建
// （support/solutions/43000763312，2026-12-27 读）；这里跟着图走，并在提醒里写明原来是什么。
// 松手马上先发「正在换」（服务暂时不判），手停下来再发新的。
// 只看本窗口拥有的图：别的窗口的图由它自己跟。同一张图没变过就不重发，两个浏览器存着不一样的图时不会来回改。

/** 拖画线、连着调参数时等手停下来再发，毫秒。 */
const SETTLE_MS = 600

type FollowWatch = typeof import('../../panels/chart/alerts/watch-lines').followWatch

let cachedFollowWatch: FollowWatch | null = null
let loadingFollowWatch: Promise<FollowWatch> | null = null

function loadFollowWatch(): Promise<FollowWatch> {
  if (!loadingFollowWatch) {
    loadingFollowWatch = import('../../panels/chart/alerts/watch-lines')
      .then((mod) => {
        cachedFollowWatch = mod.followWatch
        return mod.followWatch
      })
      .catch((error: unknown) => {
        loadingFollowWatch = null
        throw error
      })
  }
  return loadingFollowWatch
}

type Deps = {
  controller: Pick<ConsoleController, 'alertAction' | 'ownWidget'> & {
    store: { subscribe: (listener: () => void) => { unsubscribe: () => void } }
  }
  mirror: Pick<AlertMirror, 'get'> & { store: { subscribe: (listener: () => void) => { unsubscribe: () => void } } }
  settleMs?: number
  subscribeModules?: (listener: () => void) => () => void
}

const changeOf = (alert: PriceAlert, widget: PanelInstance) =>
  cachedFollowWatch
    ? cachedFollowWatch(
        alert as PriceAlert & { watch: AlertWatch },
        widget,
        widget.config.settings.priceScale === 'log',
      )
    : null

export function followAlerts({
  controller,
  mirror,
  settleMs = SETTLE_MS,
  subscribeModules = subscribeStudyModules,
}: Deps): () => void {
  const sent = new Map<string, PanelInstance>()
  const told = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const compare = () => {
    timer = null
    const { book, link } = mirror.get()
    if (link !== 'online' || !cachedFollowWatch) return
    for (const alert of book.alerts) {
      if (!alert.watch) continue
      const widget = controller.ownWidget(alert.watch.panel)
      if (!widget || sent.get(alert.id) === widget) continue
      // 改了又改回去：说过「正在换」的要收回。
      const follow =
        changeOf(alert, widget) ??
        (told.has(alert.id) && alert.watch.changing !== null ? { orphan: alert.watch.orphan } : null)
      if (!follow) continue
      told.delete(alert.id)
      sent.set(alert.id, widget)
      void controller.alertAction({ type: 'follow', id: alert.id, ...follow }).then((result) => {
        // 没连上服务、服务没收：下次再比一遍。
        if (result.ok) return
        sent.delete(alert.id)
        looked = []
      })
    }
  }
  /** 松手就先说一声「正在换」，等新的送到之前服务不拿旧的判。 */
  const announce = () => {
    const { book, link } = mirror.get()
    if (link !== 'online' || !cachedFollowWatch) return
    for (const alert of book.alerts) {
      const widget = alert.watch && controller.ownWidget(alert.watch.panel)
      if (!alert.watch || !widget || sent.get(alert.id) === widget || told.has(alert.id)) continue
      if (!changeOf(alert, widget)?.watch) continue
      told.add(alert.id)
      if (alert.watch.changing === null) void controller.alertAction({ type: 'changing', id: alert.id })
    }
  }
  /** 上次看到的几张图与告警簿：跟提醒无关的变动（存储时时在变）不推迟比对，不然一直轮不到。 */
  let looked: readonly unknown[] = []
  const later = () => {
    const { book, link } = mirror.get()
    const watched = book.alerts.flatMap((alert) =>
      alert.watch ? [alert, controller.ownWidget(alert.watch.panel)] : [],
    )
    if (watched.length > 0 && !cachedFollowWatch) {
      void loadFollowWatch().then(
        () => {
          if (!stopped) later()
        },
        () => {},
      )
      return
    }
    const now = [link, ...watched]
    if (now.length === looked.length && now.every((item, index) => item === looked[index])) return
    looked = now
    announce()
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(compare, settleMs)
  }
  const onModules = () => {
    looked = []
    later()
  }
  const subscriptions = [
    controller.store.subscribe(later),
    mirror.store.subscribe(later),
    { unsubscribe: subscribeModules(onModules) },
  ]
  later()
  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    for (const subscription of subscriptions) subscription.unsubscribe()
  }
}
