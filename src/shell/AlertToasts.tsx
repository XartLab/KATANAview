// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { iconButtonClass } from '../ui/IconButton'
import { useSelector } from '@tanstack/react-store'
import { StatusIcon, type StatusIconStatus } from '@katanaview/ui'
import { BellRing, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState, type FocusEvent } from 'react'
import { createPortal } from 'react-dom'
import { alertText, alertTitle } from './alert-notify'
import { onConnected } from './connected-notice'
import type { ConsoleController } from '../workspace/store'
import { resumeAfterPause, toastsToClose, type QueuedToast } from './toast-queue'
import { useOkxAccount } from './use-okx-account'

// 告警触发时的弹出提示（#40：界面弹出提示、播放声音）。照 TradingView 的告警弹窗：品种、条件、触发价，几秒后自己收起，
// 也能点 × 关掉。条目表、进出的过渡都在本文件里自管（原来用 Base UI 的 Toast，换 Radix 后不再依赖它；Radix Toast 的定时与滑动手势我们用不上）。看触发记录长出来的新条目，所以别的标签页判断出来的（存储同步过来的）这里也弹；打开页面时记录里已有的不弹。
// 提示音由判断的那个标签页响（main.tsx），这里不响，免得开着几个标签页响几遍。
// 「设置 › 告警」关了自动收起时告警的提示一直留着（照 TradingView 的 Automatically hide toasts）；两条以上时有「全部关掉」（照 ATAS 8.0.12 的一键清除）。
// 照 ATAS 桌面通知的 Duration、Max. Count、Position（Common Settings；8.0.12 加左右两侧，#747）：显示几秒、同时最多几条、在哪个角，
// 也在「设置 › 告警」。去留由 toast-queue.ts 的纯函数算（超出条数的最旧一条先收）；
// 指针停在提示上、焦点在提示里或窗口不在前台时不按时长收（沿用 Base UI 原来的暂停行为），暂停结束后按剩下的时间接着算。

/** 多久看一次有没有到时的提示。 */
const SWEEP_MS = 250

/** status：提示条图标的状态；不给就是告警的铃。 */
type ToastContent = { title: string; description: string; status?: StatusIconStatus }
type Show = (options: ToastContent, sticky: boolean) => void

export function AlertToasts({ controller }: { controller: ConsoleController }) {
  return <ToastHost controller={controller} />
}

type ToastItem = ToastContent & { id: string; entered: boolean; closing: boolean }

/** 退场过渡的时长：对应 shell.css 里 .kc-toast 的 transform 过渡（var(--dur-snappy)），晚一点摘掉节点，留够它播完。 */
const EXIT_MS = 250

/** 提示的条目表：新的进来先带 data-starting-style 画一帧再去掉，让 shell.css 的过渡有起点；收起时先带 data-ending-style，过渡播完才摘。 */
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
    after(EXIT_MS, () => setToasts((list) => list.filter((toast) => !toast.closing)))
  }
  return { toasts, add, close }
}

/** 记下每条提示什么时候弹的，定时按设置收起到时的与超出条数的；暂停时只按条数收。 */
function ToastHost({ controller }: { controller: ConsoleController }) {
  const { t } = useLingui()
  const prefs = useSelector(controller.store, (state) => state.prefs.alertPrefs)
  const manager = useToastList()
  const queue = useRef<QueuedToast[]>([])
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
    sweep()
  }
  useEffect(() => {
    const timer = setInterval(sweep, SWEEP_MS)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      <AlertFeed controller={controller} show={show} sticky={!prefs.autoHide} />
      <ExternalOrderFeed show={show} />
      <ConnectedFeed show={show} />
      {createPortal(
        <div
          role="region"
          aria-label={t`提示`}
          // 常驻的 live region，新插入的条目由它播报（动态插入的 role=status 读屏器常漏播）。assertive 对应 main 上 Base UI 的 priority: 'high'。
          aria-live="assertive"
          aria-atomic="false"
          aria-relevant="additions"
          className="kc-toasts"
          data-position={prefs.toastPosition}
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
        </div>,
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
    show({ title: alertTitle(item), description: alertText(item, note) }, sticky)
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
function ExternalOrderFeed({ show }: { show: Show }) {
  const { t } = useLingui()
  const alerts = useOkxAccount().state?.alerts
  const seen = useRef<Set<string> | null>(null)
  const announce = useEffectEvent((message: string) => {
    show({ title: t`外部下单`, description: message, status: 'warning' }, false)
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

// 从空态入口连上交易所以后连接窗自己关了，用这条提示说一声（#1671）；ConnectionList 经 connected-notice.ts 发。
function ConnectedFeed({ show }: { show: Show }) {
  const announce = useEffectEvent((text: string) => show({ title: text, description: '', status: 'success' }, false))
  useEffect(() => onConnected(announce), [])
  return null
}

function ToastList({ toasts, close }: { toasts: readonly ToastItem[]; close: (id?: string) => void }) {
  const { t } = useLingui()
  const items = toasts.map((toast) => (
    <div
      key={toast.id}
      className="kc-toast"
      {...(toast.entered ? {} : { 'data-starting-style': '' })}
      {...(toast.closing ? { 'data-ending-style': '' } : {})}
    >
      <div className="kc-toast-content">
        {toast.status ? (
          // 标题已经写明了是什么，图标是装饰（label 传空串），不重复播报。
          <span className="kc-toast-icon">
            <StatusIcon status={toast.status} label="" />
          </span>
        ) : (
          <BellRing className="kc-toast-icon" aria-hidden="true" />
        )}
        <div className="kc-toast-text">
          <p className="kc-toast-title">{toast.title}</p>
          {toast.description && <p className="kc-toast-description">{toast.description}</p>}
        </div>
        <button
          type="button"
          className={iconButtonClass('kc-toast-close')}
          aria-label={t`关掉这条提示`}
          onClick={() => close(toast.id)}
        >
          <X />
        </button>
      </div>
    </div>
  ))
  // 新的在前、贴着窗口的边：在下面时视口从下往上叠（column-reverse），在上面时从上往下叠（shell.css 按 data-position）。
  // 按钮放在最后，就在离窗口边最远的一头。
  return toasts.length > 1 ? (
    <>
      {items}
      <button type="button" className="kc-toasts-clear" onClick={() => close()}>
        {t`全部关掉（${toasts.length}）`}
      </button>
    </>
  ) : (
    items
  )
}
