// SPDX-License-Identifier: AGPL-3.0-only
import { Toast } from '@base-ui/react/toast'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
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

/** 多久看一次有没有到时的提示，顺便看模态窗口关了没有。 */
const SWEEP_MS = 250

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
  const { t } = useLingui()
  const prefs = useSelector(controller.store, (state) => state.prefs.alertPrefs)
  const manager = Toast.useToastManager()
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
    sweep()
  }
  useEffect(() => {
    const timer = setInterval(sweep, SWEEP_MS)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      <AlertFeed controller={controller} show={show} sticky={!prefs.autoHide} />
      <ExternalOrderFeed show={show} onOpen={onOpenConnections} />
      <NoticeFeed show={show} />
      <Toast.Portal>
        <Toast.Viewport
          className="kc-toasts"
          data-position={prefs.toastPosition}
          aria-label={t`提示`}
          onPointerEnter={() => set('hovered', true)}
          onPointerLeave={() => set('hovered', false)}
          onFocus={() => set('focused', true)}
          onBlur={onBlur}
        >
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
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
    show({
      title: t`外部下单`,
      description: message,
      tone: 'warn',
      sticky: true,
      ...(onOpen && { action: { label: t`查看`, run: onOpen } }),
    })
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

// 别处经 notice.ts 发的提示：连接窗自己关了以后的「已连上」（#1671）、连接同步没改成（连接同步在 workspace 层，main.tsx 接线）、
// 待确认到达（PendingQueue）、连接恢复（IncidentBar）。
function NoticeFeed({ show }: { show: Show }) {
  const announce = useEffectEvent((notice: Notice) => show(notice))
  useEffect(() => onNotice(announce), [])
  return null
}

function ToastList() {
  const { t } = useLingui()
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
