// SPDX-License-Identifier: AGPL-3.0-only
import {
  StatusIcon,
  TOAST_EXIT_MS,
  Toast,
  ToastClear,
  ToastClose,
  ToastContent,
  ToastDescription,
  ToastIcon,
  ToastText,
  ToastTitle,
  ToastViewport,
  type StatusIconStatus,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
<<<<<<< HEAD
import { BellRing, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, type FocusEvent } from 'react'
import { TOAST_MAX } from '../panels/kit/alert-prefs'
import { alertText, alertTitle } from './alert-notify'
import { onNotice, type Notice, type NoticeTone } from './notice'
import type { ConsoleController } from '../workspace/store'
import { resumeAfterPause, toastsToClose, type QueuedToast } from './toast-queue'
import { useOkxAccount } from './use-okx-account'

// 页内弹出提示，整个应用一处（App 末尾挂一次）。告警触发时的那条照 TradingView 的告警弹窗（#40）：品种、条件、触发价，几秒后自己收起，
// 也能点 × 关掉。看触发记录长出来的新条目，所以别的标签页判断出来的（存储同步过来的）这里也弹；打开页面时记录里已有的不弹。
// 提示音由判断的那个标签页响（main.tsx），这里不响，免得开着几个标签页响几遍。
// 「设置 › 告警」关了自动收起时告警的提示一直留着（照 TradingView 的 Automatically hide toasts）；两条以上时有「全部关掉」（照 ATAS 8.0.12 的一键清除）。
// 照 ATAS 桌面通知的 Duration、Max. Count、Position（Common Settings；8.0.12 加左右两侧，#747）：显示几秒、同时最多几条、在哪个角，
// 也在「设置 › 告警」。去留由 toast-queue.ts 的纯函数算（超出条数的最旧一条先收），Base UI 自己的定时器不用；
// 指针停在提示上、焦点在提示里或窗口不在前台时不按时长收（Base UI 原来的暂停），暂停结束后按剩下的时间接着算。
//
// 播报与时机（#1803，照 modern-web-guidance 的 persistent-toast-notifications 与 accessibility 第 8 节，2026-11-12 读）：
// - 一律 low 优先级（礼貌播报，不打断）：assertive 只给「不处理就不能安全继续」的事，那类走顶栏下的横幅（IncidentBar），不弹提示。
// - 模态窗口开着时先压住，关了再弹（指南：「suppress the notification until the modal dialog is dismissed」）。Base UI 的模态窗口把窗外
//   标 aria-hidden 时特意留着 aria-live 的区域（FloatingFocusManager 的 markOthers，1.9.0），读屏听得到；压住是因为焦点圈在窗里，
//   提示上的「查看」「×」键盘够不着，人的注意力也在窗里。工作区（.kc-app）被标成 aria-hidden 就算有模态窗口开着。提示音照响，不压。
// - 视口的名字给中文（Base UI 默认是英文 "Notifications"）。
=======
import { useEffect, useEffectEvent, useRef, useState, type FocusEvent } from 'react'
import { createPortal } from 'react-dom'
import { panelName } from '../panels/registry'
import type { ActionResult } from '../panels/kit/types'
import { Button } from '../ui/Button'
import type { ConsoleController } from '../workspace/store'
import { alertText, alertTitle } from './alert-notify'
import { onConnected } from './connected-notice'
import { onPaneFull, openInNewPane, openInNewWorkspace, type PaneFullOffer } from './pane-full-notice'
import { resumeAfterPause, toastsToClose, type QueuedToast } from './toast-queue'
import { useOkxAccount } from './use-okx-account'

// 告警触发时的弹出提示（#40：界面弹出提示、播放声音）。照 TradingView 的告警弹窗：品种、条件、触发价，几秒后自己收起，
// 也能点 × 关掉。条目表、进出的过渡都在本文件里自管（原来用 Base UI 的 Toast，换 Radix 后不再依赖它；Radix Toast 的定时与滑动手势我们用不上）。看触发记录长出来的新条目，所以别的标签页判断出来的（存储同步过来的）这里也弹；打开页面时记录里已有的不弹。
// 提示音由判断的那个标签页响（main.tsx），这里不响，免得开着几个标签页响几遍。
// 「设置 › 告警」关了自动收起时告警的提示一直留着（照 TradingView 的 Automatically hide toasts）；两条以上时有「全部关掉」（照 ATAS 8.0.12 的一键清除）。
// 照 ATAS 桌面通知的 Duration、Max. Count、Position（Common Settings；8.0.12 加左右两侧，#747）：显示几秒、同时最多几条、在哪个角，
// 也在「设置 › 告警」。去留由 toast-queue.ts 的纯函数算（超出条数的最旧一条先收）；
// 指针停在提示上、焦点在提示里或窗口不在前台时不按时长收（沿用 Base UI 原来的暂停行为），暂停结束后按剩下的时间接着算。
>>>>>>> origin/main

/** 多久看一次有没有到时的提示，顺便看模态窗口关了没有。 */
const SWEEP_MS = 250

<<<<<<< HEAD
type Show = (notice: Notice) => void

const ICONS: Record<NoticeTone, typeof BellRing> = {
  alert: BellRing,
  success: CircleCheck,
  info: Info,
  warn: TriangleAlert,
}

export function AlertToasts({
  controller,
  onOpenConnections,
}: {
  controller: ConsoleController
  /** 「外部下单」提示里的「查看」：打开连接窗（账户概览里列着外部下单）。不给就不出按钮。 */
  onOpenConnections?: () => void
}) {
  return (
    <Toast.Provider timeout={0} limit={TOAST_MAX.max}>
      <ToastHost controller={controller} onOpenConnections={onOpenConnections} />
    </Toast.Provider>
  )
}

/** 记下每条提示什么时候弹的，定时按设置收起到时的与超出条数的；暂停时只按条数收。 */
function ToastHost({
  controller,
  onOpenConnections,
}: {
  controller: ConsoleController
  onOpenConnections?: () => void
}) {
=======
/** status：提示条图标的状态；不给就是告警的铃。actions：提示下面的动作按钮（点了做一件事，提示随即收起）。 */
type ToastContent = {
  title: string
  description: string
  status?: StatusIconStatus
  actions?: readonly { label: string; run: () => void }[]
}
type Show = (options: ToastContent, sticky: boolean) => void

export function AlertToasts({ controller }: { controller: ConsoleController }) {
  return <ToastHost controller={controller} />
}

type ToastItem = ToastContent & { id: string; entered: boolean; closing: boolean }

/** 提示的条目表：新的进来先是 entering 画一帧再改成 open，让包里 Toast 的过渡有起点；收起时先是 closing，过渡播完（TOAST_EXIT_MS）才摘。 */
function useToastList() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const next = useRef(0)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const live = timers.current
    return () => live.forEach(clearTimeout)
  }, [])
  const after = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      run()
    }, ms)
    timers.current.add(timer)
  }
  const add = (options: ToastContent) => {
    const id = `toast-${next.current++}`
    setToasts((list) => [{ id, ...options, entered: false, closing: false }, ...list])
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        setToasts((list) => list.map((toast) => (toast.id === id ? { ...toast, entered: true } : toast))),
      ),
    )
    return id
  }
  const close = (id?: string) => {
    setToasts((list) =>
      list.map((toast) => (id === undefined || toast.id === id ? { ...toast, closing: true } : toast)),
    )
    after(TOAST_EXIT_MS, () => setToasts((list) => list.filter((toast) => !toast.closing)))
  }
  return { toasts, add, close }
}

/** 记下每条提示什么时候弹的，定时按设置收起到时的与超出条数的；暂停时只按条数收。 */
function ToastHost({ controller }: { controller: ConsoleController }) {
>>>>>>> origin/main
  const { t } = useLingui()
  const prefs = useSelector(controller.store, (state) => state.prefs.alertPrefs)
  const manager = useToastList()
  const queue = useRef<QueuedToast[]>([])
  // 模态窗口开着时压住的提示，关了按先后弹。
  const held = useRef<Notice[]>([])
  // 指针停在提示上、焦点在提示里、窗口不在前台，三样分开记：任一样还在就不按时长收（照 Base UI 的 ToastViewport；
  // Codex 审查 #1303）。都没了再续上剩下的时间，不是一离开就把到时的一起收掉。
  const pause = useRef({ hovered: false, focused: false, blurred: false })
  const pausedAt = useRef<number | null>(null)
  const set = (source: keyof typeof pause.current, on: boolean) => {
    pause.current[source] = on
    const now = Date.now()
    const paused = Object.values(pause.current).some(Boolean)
    if (paused && pausedAt.current === null) pausedAt.current = now
    if (!paused && pausedAt.current !== null) {
      queue.current = resumeAfterPause(queue.current, pausedAt.current, now)
      pausedAt.current = null
    }
  }
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    // 焦点在提示之间挪动不算离开。
    set('focused', event.currentTarget.contains(event.relatedTarget as Node | null))
  }
  const onWindow = useEffectEvent((focused: boolean) => set('blurred', !focused))
  useEffect(() => {
    // 不用捕获：窗口上不冒泡的 blur / focus 只有窗口自己的（Base UI 用捕获再比对目标，同一回事）。
    const blur = () => onWindow(false)
    const focus = () => onWindow(true)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', focus)
    return () => {
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', focus)
    }
  }, [])
<<<<<<< HEAD
  /** 有模态窗口开着：工作区被它标成了 aria-hidden（提示区自己不会被标，见上）。 */
  const modalOpen = () => document.querySelector('.kc-app')?.closest('[aria-hidden="true"]') != null
  const add = (notice: Notice) => {
    const id = manager.add({
      title: notice.title,
      description: notice.description ?? '',
      type: notice.tone,
      priority: 'low',
      ...(notice.action && { actionProps: { children: notice.action.label, onClick: notice.action.run } }),
      onClose: () => {
        queue.current = queue.current.filter((toast) => toast.id !== id)
      },
    })
    queue.current = [...queue.current, { id, shownAt: Date.now(), sticky: notice.sticky === true }]
  }
  const sweep = useEffectEvent(() => {
    if (held.current.length > 0 && !modalOpen()) {
      const waiting = held.current
      held.current = []
      for (const notice of waiting) add(notice)
    }
    const durationMs = pausedAt.current === null ? prefs.toastSeconds * 1000 : Infinity
    // 收起时 onClose 会把它从队列里拿掉。
    for (const id of toastsToClose(queue.current, Date.now(), { max: prefs.toastMax, durationMs })) manager.close(id)
  })
  const show: Show = (notice) => {
    if (modalOpen()) held.current = [...held.current, notice]
    else add(notice)
=======
  const sweep = useEffectEvent(() => {
    const durationMs = pausedAt.current === null ? prefs.toastSeconds * 1000 : Infinity
    // 收起的同时把它从队列里拿掉，下一轮不会再算到它。
    for (const id of toastsToClose(queue.current, Date.now(), { max: prefs.toastMax, durationMs })) {
      queue.current = queue.current.filter((toast) => toast.id !== id)
      manager.close(id)
    }
  })
  const show: Show = (options, sticky) => {
    const id = manager.add(options)
    queue.current = [...queue.current, { id, shownAt: Date.now(), sticky }]
>>>>>>> origin/main
    sweep()
  }
  useEffect(() => {
    const timer = setInterval(sweep, SWEEP_MS)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      <AlertFeed controller={controller} show={show} sticky={!prefs.autoHide} />
<<<<<<< HEAD
      <ExternalOrderFeed show={show} onOpen={onOpenConnections} />
      <NoticeFeed show={show} />
      <Toast.Portal>
        <Toast.Viewport
          className="kc-toasts"
          data-position={prefs.toastPosition}
          aria-label={t`提示`}
=======
      <ExternalOrderFeed show={show} />
      <ConnectedFeed show={show} />
      <PaneFullFeed controller={controller} show={show} />
      {createPortal(
        // 常驻的 live region（ToastViewport：assertive，新插入的条目由它播报，动态插入的 role=status 读屏器常漏播）。assertive 对应 main 上 Base UI 的 priority: 'high'。
        <ToastViewport
          aria-label={t`提示`}
          position={prefs.toastPosition}
          className="kc-toasts"
>>>>>>> origin/main
          onPointerEnter={() => set('hovered', true)}
          onPointerLeave={() => set('hovered', false)}
          onFocus={() => set('focused', true)}
          onBlur={onBlur}
        >
          <ToastList
            toasts={manager.toasts}
            close={(id) => {
              queue.current = id === undefined ? [] : queue.current.filter((toast) => toast.id !== id)
              manager.close(id)
            }}
          />
        </ToastViewport>,
        document.body,
      )}
    </>
  )
}

function AlertFeed({ controller, show, sticky }: { controller: ConsoleController; show: Show; sticky: boolean }) {
  const log = useSelector(controller.store, (state) => state.prefs.alerts.log)
  const alerts = useSelector(controller.store, (state) => state.prefs.alerts.alerts)
  const seen = useRef<Set<string> | null>(null)
  // 弹提示时读最新的告警（拿备注）；只在触发记录变了时才看有没有新的。
  const announce = useEffectEvent((item: (typeof log)[number]) => {
    const note = alerts.find((alert) => alert.id === item.alert)?.note
    show({ title: alertTitle(item), description: alertText(item, note), tone: 'alert', sticky })
  })
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(log.map((item) => item.id))
      return
    }
    const fresh = log.filter((item) => !seen.current!.has(item.id)).reverse()
    for (const item of fresh) {
      seen.current.add(item.id)
      announce(item)
    }
  }, [log])
  return null
}

// 外部下单的提示（#405）：OKX 模拟盘账户里出现不是 KATANA 下的委托（别的程序、网页端、手机端），弹一条。只提示，不拦截（也拦不住）。
// 页面打开时账户里已有的告警不弹（连接窗里列着）；断线重连后对账发现的新外部单会弹。
// 一直留着、带「查看」（#1803）：不是自己下的单可能是盗用或误操作，要人核对，不能几秒就收掉。
function ExternalOrderFeed({ show, onOpen }: { show: Show; onOpen?: () => void }) {
  const { t } = useLingui()
  const alerts = useOkxAccount().state?.alerts
  const seen = useRef<Set<string> | null>(null)
  const announce = useEffectEvent((message: string) => {
<<<<<<< HEAD
    show({
      title: t`外部下单`,
      description: message,
      tone: 'warn',
      sticky: true,
      ...(onOpen && { action: { label: t`查看`, run: onOpen } }),
    })
=======
    show({ title: t`外部下单`, description: message, status: 'warning' }, false)
>>>>>>> origin/main
  })
  useEffect(() => {
    if (!alerts) return
    if (seen.current === null) {
      seen.current = new Set(alerts.map((item) => item.id))
      return
    }
    for (const alert of alerts) {
      if (seen.current.has(alert.id)) continue
      seen.current.add(alert.id)
      announce(alert.message)
    }
  }, [alerts])
  return null
}

<<<<<<< HEAD
// 别处经 notice.ts 发的提示：连接窗自己关了以后的「已连上」（#1671）、连接同步没改成（连接同步在 workspace 层，main.tsx 接线）、
// 待确认到达（PendingQueue）、连接恢复（IncidentBar）。
function NoticeFeed({ show }: { show: Show }) {
  const announce = useEffectEvent((notice: Notice) => show(notice))
  useEffect(() => onNotice(announce), [])
=======
// 从空态入口连上交易所以后连接窗自己关了，用这条提示说一声（#1671）；ConnectionList 经 connected-notice.ts 发。
function ConnectedFeed({ show }: { show: Show }) {
  const announce = useEffectEvent((text: string) => show({ title: text, description: '', status: 'success' }, false))
  useEffect(() => onConnected(announce), [])
>>>>>>> origin/main
  return null
}

// 往放满页签的格子里开面板（#1668）：pane-full-notice.ts 算出出路，这里弹提示、按用户点的那条做；做不成再弹一条说原因。
function PaneFullFeed({ controller, show }: { controller: ConsoleController; show: Show }) {
  const { t } = useLingui()
  const announce = useEffectEvent((offer: PaneFullOffer) => {
    const name = panelName(offer.kind)
    const settle = (result: ActionResult) => {
      if (!result.ok) show({ title: result.message, description: '', status: 'warning' }, false)
    }
    const actions: NonNullable<ToastContent['actions']> = [
      ...(offer.canSplit ? [{ label: t`在新格子打开`, run: () => settle(openInNewPane(controller, offer)) }] : []),
      ...(offer.canCreateWorkspace
        ? [{ label: t`新建工作区打开`, run: () => void openInNewWorkspace(controller, offer).then(settle) }]
        : []),
    ]
    const reason = offer.canSplit
      ? t`「${name}」没加进去：这一格的页签满了。`
      : offer.canCreateWorkspace
        ? t`「${name}」没加进去：这一格的页签满了，工作区的格子也满了。`
        : t`「${name}」没加进去：这一格、这个工作区和工作区的个数都满了，先关掉一些再开。`
    show({ title: t`这一格放不下了`, description: reason, status: 'warning', actions }, false)
  })
  useEffect(() => onPaneFull(announce), [])
  return null
}

function ToastList({ toasts, close }: { toasts: readonly ToastItem[]; close: (id?: string) => void }) {
  const { t } = useLingui()
<<<<<<< HEAD
  const { toasts, close } = Toast.useToastManager()
  const items = toasts.map((toast) => {
    const Icon = ICONS[(toast.type as NoticeTone | undefined) ?? 'info'] ?? Info
    return (
      <Toast.Root key={toast.id} toast={toast} className="kc-toast">
        <Toast.Content className="kc-toast-content">
          <Icon className="kc-toast-icon" aria-hidden="true" />
          <div className="kc-toast-text">
            <Toast.Title className="kc-toast-title" />
            <Toast.Description className="kc-toast-description" />
            <Toast.Action className="k-btn sm kc-toast-action" />
          </div>
          <Toast.Close className="k-icon-btn kc-toast-close" aria-label={t`关掉这条提示`}>
            <X />
          </Toast.Close>
        </Toast.Content>
      </Toast.Root>
    )
  })
  // 新的在前、贴着窗口的边：在下面时视口从下往上叠（column-reverse），在上面时从上往下叠（shell.css 按 data-position）。
=======
  const items = toasts.map((toast) => (
    <Toast key={toast.id} className="kc-toast" phase={toast.closing ? 'closing' : toast.entered ? 'open' : 'entering'}>
      <ToastContent>
        {toast.status ? (
          // 标题已经写明了是什么，图标是装饰（label 传空串），不重复播报。
          <ToastIcon>
            <StatusIcon status={toast.status} label="" />
          </ToastIcon>
        ) : (
          <ToastIcon />
        )}
        <ToastText>
          <ToastTitle className="kc-toast-title">{toast.title}</ToastTitle>
          {toast.description && <ToastDescription>{toast.description}</ToastDescription>}
          {toast.actions && toast.actions.length > 0 && (
            <div className="kc-toast-actions">
              {toast.actions.map((action) => (
                <Button
                  key={action.label}
                  size="sm"
                  onClick={() => {
                    action.run()
                    close(toast.id)
                  }}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          )}
        </ToastText>
        <ToastClose label={t`关掉这条提示`} onClick={() => close(toast.id)} />
      </ToastContent>
    </Toast>
  ))
  // 新的在前、贴着窗口的边：在下面时视口从下往上叠（column-reverse），在上面时从上往下叠（ToastViewport 按 position）。
>>>>>>> origin/main
  // 按钮放在最后，就在离窗口边最远的一头。
  return toasts.length > 1 ? (
    <>
      {items}
      <ToastClear onClick={() => close()}>{t`全部关掉（${toasts.length}）`}</ToastClear>
    </>
  ) : (
    items
  )
}
