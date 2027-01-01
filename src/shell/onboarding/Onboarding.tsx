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
import { providerChoices } from '../../connections/connect/connection-list'
import type { ConnectionSummary } from '../../connections/connect/connection-summary'
import { localService } from '../../connections/service/local-service'
import type { ShellDialog } from '../../panels/kit/types'
import { applyAppearance, type Appearance } from '../../styles/appearance'
import { schemeChoice, schemeColors, schemeOf, SCHEME_IDS, type SchemeId } from '../../styles/trade-colors'
import { AssetIcon } from '../../ui/AssetIcon'
import { Button } from '../../ui/Button'
import { scheduleAnimationFrame } from '../../time/ui-clock'
import type { ConsoleController } from '../../workspace/store'
import { ConnectionForm } from '../connections/ConnectionForm'
import { useLocalService } from '../connections/LocalServiceStatus'
import { PAPER as PAPER_PROVIDER, ProviderMark } from '../connections/ProviderMark'
import { useConnectionRows } from '../connections/use-connection-rows'
import { usePaperAccounts } from '../connections/use-paper-accounts'
import { CustomColorRow } from '../settings/CustomColorRow'
import { SCHEME_NAMES } from '../settings/scheme-names'
import { Intro } from './Intro'
import { firstChart, MARKET_SYMBOL, providersFor, type Market } from './onboarding-model'
import { endPreview, switchPreview } from './preview-switch'
import { enterStage, focusChart, openStage } from './stage'
import '../../styles/connections.css'
import './onboarding.css'

// 第一次打开的初始化界面：真工作台缩在右边，左边一次只问一句话；答完放大进去。
// 连账户用现有的连接表单，原地展开；这里不碰密钥。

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
const PAPER = 'paper'
const TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]'

/** 换色走外观唯一的那一处（applyAppearance），只画不存；工作台淡入 200ms 把这一下接住。 */
function paint(appearance: Appearance) {
  applyAppearance(document.documentElement, appearance, false)
  document.querySelector('.kc-app > .kc-stage-row')?.animate([{ opacity: 0.4 }, { opacity: 1 }], 200)
}

export function Onboarding({
  controller,
  summary,
  openDialog,
  onClose,
  onApply,
}: {
  controller: ConsoleController
  summary: ConnectionSummary
  openDialog: (dialog: ShellDialog) => void
  onClose: () => void
  onApply: (markets: ReadonlySet<Market>) => void
}) {
  const { t, i18n } = useLingui()
  const [intro, setIntro] = useState(true)
  const [thread, setThread] = useState(true)
  const [step, setStep] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const [markets, setMarkets] = useState<ReadonlySet<Market>>(() => new Set<Market>(['crypto']))
  const [peek, setPeek] = useState<Market | null>(null)
  const [account, setAccount] = useState(PAPER)
  const [late, setLate] = useState(false)
  const column = useRef<HTMLDivElement>(null)

  const appearance = useSelector(controller.store, (state) => state.prefs.appearance)
  const service = useLocalService()
  const server = useConnectionRows()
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
  useEffect(() => {
    const symbol = shown && MARKET_SYMBOL[shown]
    if (symbol && !sourceFor(symbol, connections ? connections.split(',') : [])) return
    return switchPreview(chartNow(), symbol)
  }, [shown, connections, sources])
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

  const finish = () => {
    setLeaving(true)
    onApply(markets)
    endPreview()
    enterStage()
    setTimeout(() => {
      onClose()
      scheduleAnimationFrame(focusChart)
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
              <DialogTitle bare className="kc-onb-question">
                {i18n._(QUESTIONS[step]!)}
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
                          onPointerEnter: () => setPeek(id),
                          onPointerLeave: () => setPeek(null),
                          onFocus: () => setPeek(id),
                        },
                        <>
                          <span className="kc-onb-logos">{logos}</span>
                          <span>{i18n._(name)}</span>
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
                            ? account === PAPER && <Equity amount={Number(paper[0]?.paper?.initialCash ?? 0)} />
                            : linked(provider) && <small>{t`已连接`}</small>}
                        </>,
                      )}
                      {provider !== PAPER && account === provider && !linked(provider) && (
                        <div className="kc-onb-form">
                          <ConnectionForm
                            mode={{ kind: 'add', provider }}
                            providers={providerChoices([])}
                            vault={server.rows?.vault ?? null}
                            rows={server.rows?.rows ?? []}
                            controller={controller}
                            onPaper={() => setAccount(PAPER)}
                            onDone={() => void server.refresh()}
                          />
                        </div>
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

/** 旧一页原样留个影子向上淡出；新页照常进场，不用等它，连着按也不排队。 */
function leaveGhost(column: HTMLElement) {
  const page = column.querySelector<HTMLElement>('.kc-onb-page:not([data-ghost])')
  if (!page) return
  const ghost = page.cloneNode(true) as HTMLElement
  ghost.dataset.ghost = ''
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  for (const node of ghost.querySelectorAll('[id]')) node.removeAttribute('id')
  ghost.style.top = `${page.offsetTop - column.scrollTop}px`
  column.append(ghost)
  const fade = ghost.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-8px)' }], {
    duration: 260,
    easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
  })
  fade.onfinish = () => ghost.remove()
}

/** 模拟账户的起始权益，从 0 滚上去。 */
function Equity({ amount }: { amount: number }) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    let cancel = () => {}
    let start = 0
    const tick = (now: number) => {
      start ||= now
      const t = Math.min((now - start) / 700, 1)
      setValue(Math.round(amount * (1 - (1 - t) ** 3)))
      if (t < 1) cancel = scheduleAnimationFrame(tick)
    }
    cancel = scheduleAnimationFrame(tick)
    return () => cancel()
  }, [amount])
  return <small className="kc-onb-equity">{value.toLocaleString('en-US')} USDT</small>
}

const CANDLES = [
  [2, 7, 16, true],
  [10, 5, 12, true],
  [18, 6, 14, false],
  [26, 9, 18, false],
  [34, 3, 13, true],
] as const

function Candles({ up, down }: { up: string; down: string }) {
  return (
    <svg className="kc-onb-candles" viewBox="0 0 40 22" aria-hidden="true">
      {CANDLES.map(([x, top, bottom, rises]) => (
        <g key={x} style={{ fill: rises ? up : down }}>
          <rect x={x + 2} y={top - 3} width="1" height={bottom - top + 6} />
          <rect x={x} y={top} width="5" height={bottom - top} />
        </g>
      ))}
    </svg>
  )
}
