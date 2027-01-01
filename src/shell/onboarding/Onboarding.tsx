// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogContent, DialogTitle } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { companyMark } from '@xartlab/company-marks'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { openSourceIds, providerName } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import { readCapabilities } from '../../connections/connect/connection-capabilities'
import type { ConnectionSummary } from '../../connections/connect/connection-summary'
import { localService } from '../../connections/service/local-service'
import type { ShellDialog } from '../../panels/kit/types'
import { applyAppearance, type Appearance } from '../../styles/appearance'
import { schemeChoice, schemeColors, schemeOf, SCHEME_IDS, type SchemeId } from '../../styles/trade-colors'
import { AssetIcon } from '../../ui/AssetIcon'
import { Button } from '../../ui/Button'
import { scheduleAnimationFrame } from '../../time/ui-clock'
import type { ConsoleController } from '../../workspace/store'
import { useLocalService } from '../connections/LocalServiceStatus'
import { PAPER as PAPER_PROVIDER, ProviderMark } from '../connections/ProviderMark'
import { usePaperAccounts } from '../connections/use-paper-accounts'
import { textOf } from '../../i18n/text'
import { at, guideLine, lastCandle, type GuideLine } from './guide-line'
import { ensurePaperAccounts, PAPER_CASH } from './paper-start'
import { Candles } from './Candles'
import { Equity } from './Equity'
import { leaveGhost } from './leave-ghost'
import { CustomColorRow } from '../settings/CustomColorRow'
import { SCHEME_NAMES } from '../settings/scheme-names'
import { Intro } from './Intro'
import { firstChart, MARKET_SYMBOL, providersFor, type Market } from './onboarding-model'
import { endPreview, switchPreview } from './preview-switch'
import { enterStage, focusChart, openStage } from './stage'
import '../../styles/connections.css'
import './onboarding.css'

// 第一次打开的初始化界面：真工作台缩在右边，左边一次只问一句话；答完放大进去。
// 账户这一问只选用哪家，不填密钥；选了还没连的，进工作台后打开连接窗，随时能关。

/** 两只 A 股的徽标按行业画（company-marks，原创图形，不用公司商标）。 */
const BADGES = { '600519': { venue: 'XSHG', motif: 'bottle' }, '300750': { venue: 'XSHE', motif: 'battery' } } as const
const mark = (code: keyof typeof BADGES) => (
  <img alt="" src={`data:image/svg+xml,${encodeURIComponent(companyMark({ code, ...BADGES[code] }))}`} />
)

const MARKETS: readonly { id: Market; name: ReturnType<typeof msg>; logos: ReactNode }[] = [
  {
    id: 'crypto',
    name: msg`数字货币`,
    logos: (
      <>
        <AssetIcon base="BTC" size={24} />
        <AssetIcon base="ETH" size={24} />
      </>
    ),
  },
  { id: 'forex', name: msg`外汇黄金`, logos: <span className="kc-asset-mark kc-onb-gold">XAU</span> },
  {
    id: 'cn',
    name: msg`A 股`,
    logos: (
      <>
        {mark('600519')}
        {mark('300750')}
      </>
    ),
  },
]

const QUESTIONS = [msg`你做什么市场？`, msg`用哪个账户？`, msg`涨跌用什么颜色？`]
const LAST = QUESTIONS.length - 1
const LEAVE_MS = 520
/** 服务起得慢不算出错：过这么久还没连上才说。 */
const GRACE_MS = 4000
const DWELL_MS = 140
const SETTLE_MS = 460
const LAND_AFTER_MS = 160
const PAPER = 'paper'
const TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]'

const previewChart = () => document.querySelector<HTMLCanvasElement>('.kc-app .kv-chart canvas')

/** 换色走外观唯一的那一处（applyAppearance），只画不存。 */
function paint(appearance: Appearance) {
  applyAppearance(document.documentElement, appearance, false)
}

export function Onboarding({
  controller,
  summary,
  openDialog,
  onClose,
  onApply,
  onPaper,
}: {
  controller: ConsoleController
  summary: ConnectionSummary
  openDialog: (dialog: ShellDialog) => void
  onClose: () => void
  onApply: (markets: ReadonlySet<Market>) => void
  /** 选了模拟账户、刚给新人开好：带他下第一笔。 */
  onPaper: (account: string) => void
}) {
  const { t, i18n } = useLingui()
  const [intro, setIntro] = useState(true)
  const [thread, setThread] = useState(true)
  const [step, setStep] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const [markets, setMarkets] = useState<ReadonlySet<Market>>(() => new Set<Market>(['crypto']))
  const [peek, setPeek] = useState<Market | null>(null)
  /** 正在等哪个市场的行情。 */
  const [waiting, setWaiting] = useState<Market | null>(null)
  const [account, setAccount] = useState(PAPER)
  const [late, setLate] = useState(false)
  /** 接通过的市场：那一行写着行情来自哪里。 */
  const [live, setLive] = useState<ReadonlySet<Market>>(() => new Set<Market>(['crypto']))
  const column = useRef<HTMLDivElement>(null)

  const appearance = useSelector(controller.store, (state) => state.prefs.appearance)
  const service = useLocalService()
  const paper = usePaperAccounts(controller)

  useLayoutEffect(openStage, [])

  // 右边图表跟着看一眼：悬停的市场优先，其次最后选定的那个。
  const shown = peek ?? [...markets].at(-1) ?? null
  // 旧画面保持不动，等新品种的图表、盘口、下单都到手才一起换（preview-switch.ts）；没有数据源就不换。
  const connections = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections).join())
  const sources = useServiceSources()
  const chartNow = useEffectEvent(() => {
    const id = firstChart(controller)
    const widgets = controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    return { id, symbol: widgets.find((widget) => widget.id === id)?.symbol ?? null }
  })
  /** 从这个市场的图标牵一根线到图上，数据在路上时光一直往前送。 */
  const wire = useEffectEvent((market: Market): GuideLine | null => {
    const dialog = column.current?.closest<HTMLElement>('.kc-onb')
    const row = () => column.current?.querySelector(`[data-market='${market}']`) ?? null
    return dialog && step === 0 && !intro ? guideLine(dialog, at(row, 1), at(previewChart, 0.86)) : null
  })
  useEffect(() => {
    const symbol = shown && MARKET_SYMBOL[shown]
    const reachable = !symbol || sourceFor(symbol, connections ? connections.split(',') : []) !== null
    // 鼠标划过不算，停住才换；换页那一下等新一页进完场再换回来。
    let cancel = () => {}
    let landing: ReturnType<typeof setTimeout> | undefined
    const timer = setTimeout(
      () => {
        if (!reachable) {
          // 上一次换图可能正停在半路：揭开盖子，别把旧画面和等待标记留在那儿。
          endPreview()
          return setWaiting(null)
        }
        setWaiting(shown)
        const line = shown && wire(shown)
        const stop = switchPreview(chartNow(), symbol, (arrived) => {
          setWaiting(null)
          if (!arrived || !shown) return line?.stop()
          setLive((old) => (old.has(shown) ? old : new Set(old).add(shown)))
          // 先让新画面揭开，再去读最后一根 K 线在哪。
          landing = setTimeout(() => line?.land(lastCandle(previewChart)), LAND_AFTER_MS)
        })
        cancel = () => {
          stop()
          clearTimeout(landing)
          line?.stop()
        }
      },
      peek ? DWELL_MS : SETTLE_MS,
    )
    return () => {
      clearTimeout(timer)
      cancel()
    }
  }, [shown, connections, sources, peek])
  const sourceName = (market: Market) => {
    const source = sourceFor(MARKET_SYMBOL[market], connections ? connections.split(',') : [])
    // 「OKX（本机服务）」只留前面的名字，怎么接的不用告诉新人。
    return source ? textOf(source.name).replace(/（.*$/u, '') : null
  }
  // 收尾、跳过、Esc 都从这里还原：预览的品种与悬停的颜色都不落盘。
  const restore = useEffectEvent(() => {
    endPreview()
    applyAppearance(document.documentElement, controller.store.state.prefs.appearance, false)
  })
  useEffect(() => () => restore(), [])

  useEffect(() => {
    const timer = setTimeout(() => setLate(true), GRACE_MS)
    return () => clearTimeout(timer)
  }, [])

  const rows = () => [
    ...(column.current?.querySelectorAll<HTMLElement>('.kc-onb-page:not([data-ghost]) [data-row]') ?? []),
  ]
  // 进到一步，焦点落在亮着的那行上：回车就是下一步。
  useEffect(() => {
    if (intro) return
    const list = rows()
    ;(list.find((row) => row.getAttribute('aria-pressed') === 'true') ?? list[0])?.focus()
  }, [intro, step])

  const done = useRef(false)
  const finish = () => {
    // 离场这半秒里按钮还有焦点，按住回车会一直进来。
    if (done.current) return
    done.current = true
    setLeaving(true)
    onApply(markets)
    endPreview()
    enterStage()
    setTimeout(() => {
      onClose()
      if (account !== PAPER && !linked(account))
        openDialog({ type: 'connections', page: 'connections', add: { provider: account } })
      else scheduleAnimationFrame(focusChart)
      // 等放大走完再开：两件事挤在一起会掉帧。
      if (account === PAPER)
        void ensurePaperAccounts(controller, markets).then(({ failed, guide }) => {
          if (guide) onPaper(guide)
          // 没开成就把连接页打开，在那里接着开，不装作开好了。
          else if (failed) openDialog({ type: 'connections', page: 'connections' })
        })
    }, LEAVE_MS)
  }
  const change = (to: number) => {
    if (column.current) leaveGhost(column.current)
    setStep(to)
  }
  const next = () => {
    setPeek(null)
    if (step === LAST) finish()
    else change(step + 1)
  }
  const back = (to = step - 1) => {
    setPeek(null)
    if (to < 0) onClose()
    else change(to)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as Element
    if (intro || leaving || event.defaultPrevented || target.closest(TEXT_FIELD)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const list = rows()
      const at = list.indexOf(target as HTMLElement)
      list[(at + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus()
    } else if (event.key === 'Enter' && (target.closest('[data-row]') || !target.closest('button'))) next()
    else return
    event.preventDefault()
  }

  const toggle = (id: Market) => {
    const chosen = new Set(markets)
    if (!chosen.delete(id)) chosen.add(id)
    else setPeek(null)
    setMarkets(chosen)
  }
  const linked = (provider: string) =>
    readCapabilities(controller).some((item) => item.provider === provider && item.account.state === 'connected')
  const hoverScheme = (id: SchemeId | null) =>
    paint(id ? { ...appearance, ...schemeChoice(id) } : controller.store.state.prefs.appearance)

  // 只有出错才说话。
  const trouble =
    late && service.status !== 'connected'
      ? { text: t`本机服务没连上`, retry: () => localService.refresh() }
      : late && summary.counts.connected + summary.counts.marketOnly === 0 && summary.counts.error > 0
        ? { text: t`行情没连上`, retry: () => openDialog({ type: 'connections' }) }
        : null

  const row = (index: number, selected: boolean, props: Record<string, unknown>, children: ReactNode) => (
    <Button
      variant="ghost"
      className="kc-onb-row"
      data-row=""
      aria-pressed={selected}
      style={{ '--order': index } as CSSProperties}
      {...props}
    >
      {children}
    </Button>
  )

  return (
    <Dialog open>
      <DialogContent
        bare
        className="kc-onb"
        overlayClassName="kc-onb-scrim"
        aria-describedby={undefined}
        data-intro={intro || undefined}
        data-leaving={leaving || undefined}
        onKeyDown={onKeyDown}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          if (!intro && !leaving) back()
        }}
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {thread && <Intro onAsk={() => setIntro(false)} onDone={() => setThread(false)} />}

        <div className="kc-onb-column" ref={column}>
          {!intro && (
            <div className="kc-onb-page" key={step}>
              <DialogTitle bare className="kc-onb-question" aria-label={i18n._(QUESTIONS[step]!)}>
                {Array.from(i18n._(QUESTIONS[step]!)).map((letter, index) => (
                  <span key={index} aria-hidden="true" style={{ '--order': index } as CSSProperties}>
                    {letter}
                  </span>
                ))}
              </DialogTitle>

              <div className="kc-onb-rows">
                {step === 0 &&
                  MARKETS.map(({ id, name, logos }, index) => (
                    <div key={id}>
                      {row(
                        index,
                        markets.has(id),
                        {
                          onClick: () => toggle(id),
                          'data-market': id,
                          'data-waiting': waiting === id || undefined,
                          onPointerEnter: () => setPeek(id),
                          onFocus: () => setPeek(id),
                        },
                        <>
                          <span className="kc-onb-logos">{logos}</span>
                          <span>{i18n._(name)}</span>
                          {waiting === id ? (
                            <small key="wait">{t`正在接通行情`}</small>
                          ) : (
                            live.has(id) &&
                            markets.has(id) &&
                            sourceName(id) && <small key="live">{t`${sourceName(id)} 已接通`}</small>
                          )}
                        </>,
                      )}
                    </div>
                  ))}

                {step === 1 &&
                  [...providersFor(markets), PAPER].map((provider, index) => (
                    <div key={provider}>
                      {row(
                        index,
                        account === provider,
                        { onClick: () => setAccount(provider) },
                        <>
                          <span className="kc-onb-logos">
                            {provider === PAPER ? (
                              <ProviderMark provider={PAPER_PROVIDER} size={24} />
                            ) : (
                              <ProviderMark provider={provider} size={24} />
                            )}
                          </span>
                          <span>{provider === PAPER ? t`先用模拟账户` : providerName(provider)}</span>
                          {provider === PAPER
                            ? account === PAPER && (
                                <Equity amount={Number(paper[0]?.paper?.initialCash ?? PAPER_CASH)} />
                              )
                            : (linked(provider) || account === provider) && (
                                <small>{linked(provider) ? t`已连接` : t`进去后绑定`}</small>
                              )}
                        </>,
                      )}
                    </div>
                  ))}

                {step === 2 &&
                  SCHEME_IDS.map((id, index) => (
                    <div key={id}>
                      {row(
                        index,
                        schemeOf(appearance) === id,
                        {
                          onClick: () => controller.setAppearance(schemeChoice(id)),
                          onPointerEnter: () => hoverScheme(id),
                          onPointerLeave: () => hoverScheme(null),
                        },
                        <>
                          <span>{i18n._(SCHEME_NAMES[id])}</span>
                          <Candles {...schemeColors(id, appearance.customColors)} />
                        </>,
                      )}
                      {id === 'custom' && schemeOf(appearance) === 'custom' && (
                        <div className="kc-onb-form">
                          <CustomColorRow
                            pair
                            value={appearance.customColors}
                            onValue={(customColors) => controller.setAppearance({ customColors })}
                          />
                        </div>
                      )}
                    </div>
                  ))}
              </div>

              <Button variant="primary" className="kc-onb-next" onClick={next}>
                {step === LAST ? t`进入工作台` : t`下一步`}
              </Button>
            </div>
          )}

          {!intro && (
            <div className="kc-onb-low">
              {trouble && (
                <p role="status">
                  {trouble.text} ·{' '}
                  <Button variant="link" onClick={trouble.retry}>
                    {t`重试`}
                  </Button>
                </p>
              )}
              <div className="kc-onb-dashes">
                {QUESTIONS.map((question, index) => (
                  <Button
                    variant="ghost"
                    key={question.id}
                    aria-label={i18n._(question)}
                    aria-current={index === step ? 'step' : undefined}
                    disabled={index > step}
                    onClick={() => back(index)}
                  />
                ))}
              </div>
              <Button variant="link" className="kc-onb-skip" onClick={onClose}>
                {t`跳过`}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
