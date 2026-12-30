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
import { Volume2 } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef, useState, type FocusEvent } from 'react'
import { createPortal } from 'react-dom'
import type { AlertTrigger } from '@katanaview/alerts'
import type { Ledger, Order } from '@katanaview/ledger'
import { alertMirror } from '../../connections/service/alerts-mirror'
import type { ExecutionClient } from '../../execution/client'
import {
  watchLostStops,
  watchStuckStops,
  watchUnsentStops,
  type LostStop,
  type UnsentStop,
} from '../../execution/lost-stops'
import { watchLiquidations, type LiquidationNotice } from '../../execution/liquidations'
import { watchOrderFailures } from '../../execution/order-failures'
import { instrumentCode } from '../../panels/ledger-tables/ledger-view'
import { panelName } from '../../panels/registry'
import type { ActionResult } from '../../panels/kit/types'
import { Button } from '../../ui/Button'
import { Tooltip } from '../../ui/Tooltip'
import type { ConsoleController } from '../../workspace/store'
import { alertNotices } from './alert-notify'
import { liquidationText } from './liquidation-notice'
import { onConnected } from '../connections/connected-notice'
import { foldMerge, onVoiceNotice, type MergeToast, type VoiceNotice } from '../../workspace/monitors/voice-notice'
import { onPaneFull, openInNewPane, openInNewWorkspace, type PaneFullOffer } from '../workspace/pane-full-notice'
import { resumeAfterPause, toastsToClose, type QueuedToast } from '../toast-queue'
import { useOkxAccount } from '../connections/use-okx-account'
import { externalOrderText } from './external-order-text'

// 告警触发时的弹出提示（#40：界面弹出提示、播放声音）。照 TradingView 的告警弹窗：品种、条件、触发价，几秒后自己收起，
// 也能点 × 关掉。条目表、进出的过渡都在本文件里自管（原来用 Base UI 的 Toast，换 Radix 后不再依赖它；Radix Toast 的定时与滑动手势我们用不上）。弹的是本机服务的告警簿里新长出来的触发记录（告警镜像，按记录 id 去重），每个标签页都弹；打开页面时记录里已有的不弹。
// 提示音由 Web Locks 选出的那一个标签页响（main.tsx），这里不响，免得开着几个标签页响几遍。
// 「设置 › 告警」关了自动收起时告警的提示一直留着（照 TradingView 的 Automatically hide toasts）；两条以上时有「全部关掉」（照 ATAS 8.0.12 的一键清除）。
// 照 ATAS 桌面通知的 Duration、Max. Count、Position（Common Settings；8.0.12 加左右两侧，#747）：显示几秒、同时最多几条、在哪个角，
// 也在「设置 › 告警」。去留由 toast-queue.ts 的纯函数算（超出条数的最旧一条先收）；
// 指针停在提示上、焦点在提示里或窗口不在前台时不按时长收（沿用 Base UI 原来的暂停行为），暂停结束后按剩下的时间接着算。

/** 多久看一次有没有到时的提示。 */
const SWEEP_MS = 250

/** status：提示条图标的状态；不给就是告警的铃。actions：提示下面的动作按钮（点了做一件事，提示随即收起）。 */
type ToastContent = {
  title: string
  description: string
  status?: StatusIconStatus
  actions?: readonly { label: string; run: () => void }[]
  /** 这条提示说的是哪件事（价格告警是触发记录的 id）：语音播报按它给提示加「合并念」标记。 */
  key?: string
  /** 「合并念」标记的悬停说明：有就在提示里画喇叭加「合并念」（#3048）。 */
  voice?: string
}
/** 弹一条，返回它的 id。 */
type Show = (options: ToastContent, sticky: boolean) => string
/** 语音播报对已有提示的几件事：按 key 加标记、问一条是不是还开着、改一条还开着的提示。 */
type Retouch = {
  mark: (key: string, voice: string) => void
  isOpen: (id: string) => boolean
  update: (id: string, options: ToastContent) => void
}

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
  /** 改一条还在的提示（不重新进场）。 */
  const update = (match: (toast: ToastItem) => boolean, patch: Partial<ToastContent>) =>
    setToasts((list) => list.map((toast) => (match(toast) ? { ...toast, ...patch } : toast)))
  const close = (id?: string) => {
    setToasts((list) =>
      list.map((toast) => (id === undefined || toast.id === id ? { ...toast, closing: true } : toast)),
    )
    after(TOAST_EXIT_MS, () => setToasts((list) => list.filter((toast) => !toast.closing)))
  }
  return { toasts, add, update, close }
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
    // 关掉的那条带着焦点一起没了，浏览器不报失焦：看焦点实际还在不在提示里。
    if (pause.current.focused && !document.activeElement?.closest('.kc-toasts')) set('focused', false)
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
    return id
  }
  const close = (id: string) => {
    queue.current = queue.current.filter((toast) => toast.id !== id)
    manager.close(id)
  }
  const retouch: Retouch = {
    mark: (key, voice) => manager.update((toast) => toast.key === key && !toast.closing, { voice }),
    // 队列里没有了就是已经收起（到时、超条数、被关掉）。
    isOpen: (id) => queue.current.some((toast) => toast.id === id),
    update: (id, options) => {
      manager.update((toast) => toast.id === id && !toast.closing, options)
      // 内容换了从头计时，不让刚更新的那条马上到时收起。
      queue.current = queue.current.map((toast) => (toast.id === id ? { ...toast, shownAt: Date.now() } : toast))
    },
  }
  useEffect(() => {
    const timer = setInterval(sweep, SWEEP_MS)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      <AlertFeed controller={controller} show={show} sticky={!prefs.autoHide} />
      {EXCHANGE_SOURCES.map((source) => (
        <ExternalOrderFeed key={source} source={source} show={show} />
      ))}
      <ConnectedFeed show={show} />
      <OrderFailureFeed show={show} ledger={controller.ledger} />
      <LiquidationFeed show={show} execution={controller.execution} ledger={controller.ledger} />
      <LostStopFeed show={show} ledger={controller.ledger} />
      <UnsentStopFeed show={show} close={close} execution={controller.execution} />
      <VoiceFeed show={show} retouch={retouch} sticky={!prefs.autoHide} />
      <PaneFullFeed controller={controller} show={show} />
      <DrawingSyncFeed controller={controller} show={show} />
      {createPortal(
        // 常驻的 live region（ToastViewport：assertive，新插入的条目由它播报，动态插入的 role=status 读屏器常漏播）。assertive 对应 main 上 Base UI 的 priority: 'high'。
        <ToastViewport
          aria-label={t`提示`}
          position={prefs.toastPosition}
          className="kc-toasts"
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
  const { t } = useLingui()
  // 弹提示时读最新的告警簿（拿备注）；新触发由镜像报来（按记录 id 去重，第一次读到的旧记录不报）。
  const announce = useEffectEvent((fired: readonly AlertTrigger[]) => {
    const { alerts } = alertMirror.get().book
    for (const { title, text, item } of alertNotices(fired)) {
      // 「看图」：切到这个品种的图，停在触发的那一根；没有图就开一张。放不下时说原因，不静默。
      const look = () => {
        const result = controller.showAlertOnChart(
          item.symbol,
          item.watch?.bar ?? item.at,
          alerts.find((alert) => alert.id === item.alert)?.watch?.panel,
        )
        if (!result.ok) show({ title: t`打不开图`, description: result.message, status: 'warning' }, false)
      }
      show(
        {
          title,
          description: text,
          key: item.id,
          actions: [{ label: t`看图`, run: look }],
        },
        sticky,
      )
    }
  })
  useEffect(() => {
    const stop = alertMirror.start()
    const off = alertMirror.onFired(announce)
    return () => {
      off()
      stop()
    }
  }, [])
  return null
}

// 外部下单的提示（#405）：交易所账户里出现不是 KATANA 下的委托（别的程序、网页端、手机端），弹一条。只提示，不拦截（也拦不住）。
// 页面打开时账户里已有的告警不弹（连接窗里列着）；断线重连后对账发现的新外部单会弹。
const EXCHANGE_SOURCES = ['service:okx', 'service:binance']

function ExternalOrderFeed({ source, show }: { source: string; show: Show }) {
  const { t } = useLingui()
  const alerts = useOkxAccount(undefined, source).state?.alerts
  const seen = useRef<Set<string> | null>(null)
  const announce = useEffectEvent((alert: { account?: string; message: string }) => {
    show({ title: t`外部下单`, description: externalOrderText(alert), status: 'warning' }, false)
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
      announce(alert)
    }
  }, [alerts])
  return null
}

// 市价单提交以后又被撤掉或拒掉：说清是哪张单、为什么没成交（order-failures.ts）。
function OrderFailureFeed({ show, ledger }: { show: Show; ledger: Ledger }) {
  const { t } = useLingui()
  const announce = useEffectEvent((order: Order) => {
    const side = order.side === 'buy' ? t`买` : t`卖`
    show(
      {
        title: t`这张单没有成交完`,
        description: `${instrumentCode(order.instrument)} · ${side} ${order.qty} · ${order.comment}`,
        status: 'warning',
      },
      false,
    )
  })
  useEffect(() => watchOrderFailures(ledger, announce), [ledger])
  return null
}

// 模拟盘、回放的仓位被强平：弹一条，一直留在屏上（提示音由 main.tsx 选出的那个标签页响一声）。
function LiquidationFeed({ show, execution, ledger }: { show: Show; execution: ExecutionClient; ledger: Ledger }) {
  const announce = useEffectEvent((notice: LiquidationNotice) => {
    const { title, text } = liquidationText(ledger, notice)
    show({ title, description: text, status: 'warning' }, true)
  })
  useEffect(() => watchLiquidations(ledger, execution, announce), [ledger, execution])
  return null
}

// 仓位还开着却没有止损了，或者仓位没了止损却撤不掉：一直留在屏上，不按时长收（lost-stops.ts）。
function LostStopFeed({ show, ledger }: { show: Show; ledger: Ledger }) {
  const { t } = useLingui()
  const announce = useEffectEvent(({ order, position, cause, why }: LostStop) => {
    const code = instrumentCode(position.instrument)
    const side = Number(position.qty) > 0 ? t`多` : t`空`
    const qty = position.qty.replace('-', '')
    const price = order.stopPrice ?? order.price ?? '—'
    show(
      {
        title: t`${code} 现在没有止损`,
        description:
          cause === 'restart'
            ? t`${side} ${qty} 的仓位还开着，原来 ${price} 的止损在服务重启时没能接上，已撤掉。请重新设一个。`
            : t`平仓没有成交，${side} ${qty} 的仓位还开着，原来的止盈止损没有挂回：${why}。这笔没有止损，去看一眼。`,
        status: 'warning',
      },
      true,
    )
  })
  const stuck = useEffectEvent((order: Order) => {
    const code = instrumentCode(order.instrument)
    const price = order.stopPrice ?? order.price ?? '—'
    const reason = order.cancelFailed ?? ''
    const side = order.side === 'buy' ? t`买` : t`卖`
    const qty = order.qty
    show(
      {
        title: t`${code} 仓位已平，还有挂单`,
        description: t`${side} ${qty} 还挂在交易所，到 ${price} 就触发，可能开出新的仓位：${reason}。请撤掉它。`,
        status: 'warning',
      },
      true,
    )
  })
  useEffect(() => watchLostStops(ledger, announce), [ledger])
  useEffect(() => watchStuckStops(ledger, stuck), [ledger])
  return null
}

// 入场单成交了、该发给交易所的止盈止损没发出去：一直留在屏上，网关重试发出去以后自己收起。
function UnsentStopFeed({
  show,
  close,
  execution,
}: {
  show: Show
  close: (id: string) => void
  execution: ExecutionClient
}) {
  const { t } = useLingui()
  const announce = useEffectEvent(({ instrument, leg }: UnsentStop) => {
    const code = instrumentCode(instrument)
    return show(
      {
        title: leg === 'stopLoss' ? t`${code} 止损没发出去，正在重试` : t`${code} 止盈没发出去，正在重试`,
        description: t`入场单已经成交，这张单还没到交易所。发出去以后这条提示会自己消失。`,
        status: 'warning',
      },
      true,
    )
  })
  const settled = useEffectEvent((id: string) => close(id))
  useEffect(() => watchUnsentStops(execution, announce, settled), [execution])
  return null
}

// 从空态入口连上交易所以后连接窗自己关了，用这条提示说一声（#1671）；ConnectionList 经 connected-notice.ts 发。
function ConnectedFeed({ show }: { show: Show }) {
  const announce = useEffectEvent((title: string, status: 'success' | 'warning') =>
    show({ title, description: '', status }, false),
  )
  useEffect(() => onConnected(announce), [])
  return null
}

/** 合并提示里最多列几条：再多就写「等 N 条」，提示不撑满屏（同时最多 4 条提示的默认，一条再长也不过十来行）。 */
const VOICE_LIST_MAX = 8

// 语音播报（#3048）：一句合并了几条时，不为它另叠一条提示（主会话评审 #3051：同一件事在右下角出现两遍是噪音）——
// 有自己提示的（价格告警）在那几条提示上加「合并念」标记；合并里有没有自己提示的（A 股异动）才弹一条，
// 同一时刻最多一条，后来的合并更新它、计数累加（取舍在 voice-notice.ts 的 foldMerge）。
// 还没解锁就来了要念的事，说一声怎么办。播报器在 Web Locks 选出的那个标签页里，标记与提示也只在那一页（念也只在那一页念）。
function VoiceFeed({ show, retouch, sticky }: { show: Show; retouch: Retouch; sticky: boolean }) {
  const { i18n, t } = useLingui()
  const merged = useRef<{ id: string; toast: MergeToast } | null>(null)
  const announce = useEffectEvent((notice: VoiceNotice) => {
    if (notice.kind === 'locked') {
      show(
        {
          title: t`语音播报还不能出声`,
          description: t`浏览器要页面先被点过才让出声：在页面任意处点一下或按一个键。刚才的 ${notice.count} 条没有念。`,
          status: 'warning',
        },
        false,
      )
      return
    }
    // 那一条还开着就接着它数；收起了（或还没有）从头数。
    const open = merged.current && retouch.isOpen(merged.current.id) ? merged.current : null
    const { marks, toast } = foldMerge(open?.toast ?? null, notice)
    for (const [key, { others, spoken }] of marks)
      retouch.mark(key, t`这条和另外 ${others} 条合成一句念了：「${spoken}」`)
    if (!toast) return
    const shown = toast.labels.slice(0, VOICE_LIST_MAX)
    // 中文用顿号、英文用逗号：按界面语言的列表写法。
    const joined = new Intl.ListFormat(i18n.locale, { style: 'narrow', type: 'conjunction' }).format(shown)
    const list = toast.labels.length > shown.length ? t`${joined} 等 ${toast.labels.length} 条` : joined
    const content: ToastContent = {
      title: t`语音合并念了 ${toast.count} 条`,
      description: t`最近一句是「${toast.spoken}」。没有单独提示的：${list}`,
      status: 'info',
    }
    if (open) {
      retouch.update(open.id, content)
      merged.current = { id: open.id, toast }
    } else merged.current = { id: show(content, sticky), toast }
  })
  useEffect(() => onVoiceNotice(announce), [])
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

// 撤销、导入带回来的画线合不下时，那里的绘图同步会被关掉（alignSyncedDrawings），弹一条让人知道。
function DrawingSyncFeed({ controller, show }: { controller: ConsoleController; show: Show }) {
  const { t } = useLingui()
  const announce = useEffectEvent(() => {
    show({ title: t`画线太多，合不到一起，已关掉这里的绘图同步`, description: '', status: 'warning' }, true)
  })
  useEffect(() => controller.onDrawingSyncDropped(announce), [controller])
  return null
}

function ToastList({ toasts, close }: { toasts: readonly ToastItem[]; close: (id?: string) => void }) {
  const { t } = useLingui()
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
          {toast.voice && (
            // 「合并念」标记：喇叭加次要字色的短字，悬停（或键盘聚焦）出说明，出在左边（提示贴着窗口右边，出在上面会盖住上一条提示）；读屏直接读说明。
            <Tooltip label={toast.voice} side="left">
              <span className="kc-toast-voice" tabIndex={0} role="note" aria-label={toast.voice}>
                <Volume2 aria-hidden="true" />
                {t`合并念`}
              </span>
            </Tooltip>
          )}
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
