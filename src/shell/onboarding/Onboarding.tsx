// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogContent, DialogTitle } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Bitcoin, Check, ChartCandlestick, CircleDollarSign, FlaskConical } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { localService } from '../../connections/service/local-service'
import { providerName } from '../../connections/connect/connection'
import { readCapabilities } from '../../connections/connect/connection-capabilities'
import type { ConnectionSummary } from '../../connections/connect/connection-summary'
import type { ShellDialog } from '../../panels/kit/types'
import { schemeChoice, schemeColors, schemeOf, SCHEME_IDS } from '../../styles/trade-colors'
import { Button } from '../../ui/Button'
import type { ConsoleController } from '../../workspace/store'
import { useLocalService } from '../connections/LocalServiceStatus'
import { ProviderMark } from '../connections/ProviderMark'
import { usePaperAccounts } from '../connections/use-paper-accounts'
import { CustomColorRow } from '../settings/CustomColorRow'
import { SCHEME_NAMES } from '../settings/scheme-names'
import { providersFor, type Market } from './onboarding-model'
import './onboarding.css'

// 第一次打开的初始化界面：全屏五步，一步一件事。步骤照 TSP（MIT）frontend/src/pages/Onboarding.tsx，文案与界面是我们自己的。
// 连账户、开模拟账户都走现有的连接对话框（盖在这一层上面）；这里不碰密钥。

const KoiPond = lazy(() => import('../../ui/koi-pond/KoiPond').then((m) => ({ default: m.KoiPond })))

const MARKETS = [
  { id: 'crypto', name: msg`数字货币`, Icon: Bitcoin },
  { id: 'forex', name: msg`外汇黄金`, Icon: CircleDollarSign },
  { id: 'cn', name: msg`A 股`, Icon: ChartCandlestick },
] as const

const TITLES = [null, msg`你做什么市场`, msg`连上账户`, msg`选配色`, msg`检查一下`]
const LAST = TITLES.length - 1
/** 方向键在这些里面是它们自己的（移光标、改值）。 */
const TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]'

export function Onboarding({
  controller,
  summary,
  openDialog,
  onSkip,
  onDone,
}: {
  controller: ConsoleController
  summary: ConnectionSummary
  openDialog: (dialog: ShellDialog) => void
  onSkip: () => void
  onDone: (markets: ReadonlySet<Market>) => void
}) {
  const { t, i18n } = useLingui()
  const [step, setStep] = useState(0)
  const [back, setBack] = useState(false)
  const [markets, setMarkets] = useState<ReadonlySet<Market>>(new Set())
  const primary = useRef<HTMLButtonElement>(null)

  const appearance = useSelector(controller.store, (state) => state.prefs.appearance)
  const service = useLocalService()
  const paper = usePaperAccounts(controller)

  const go = (delta: 1 | -1) => {
    const next = step + delta
    if (next > LAST) return onDone(markets)
    if (next < 0) return
    setBack(delta < 0)
    setStep(next)
  }
  // 换步后焦点落在主按钮上：回车就是下一步。
  useEffect(() => primary.current?.focus(), [step])
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || (event.target as Element).closest(TEXT_FIELD)) return
    if (event.key === 'ArrowRight') go(1)
    else if (event.key === 'ArrowLeft') go(-1)
    else if (event.key === 'Enter' && !(event.target as Element).closest('button')) go(1)
    else return
    event.preventDefault()
  }

  const toggle = (id: Market) => {
    const next = new Set(markets)
    if (!next.delete(id)) next.add(id)
    setMarkets(next)
  }
  // 账户通道连上了才算（公开行情连接没有账户）。用的是顶栏发布的同一份连接能力。
  const linked = (provider: string) =>
    readCapabilities(controller).some((item) => item.provider === provider && item.account.state === 'connected')
  const openPaper = () =>
    openDialog({
      type: 'connections',
      add: { paperMarket: markets.size === 1 && markets.has('cn') ? 'ashare' : 'crypto' },
    })

  // 三项都读真实状态：行情看有没有连着的源，账户看模拟账户或连着账户通道的连接，服务看握手。
  const hasQuotes = summary.counts.connected + summary.counts.marketOnly > 0
  const hasAccount = paper.length > 0 || providersFor(new Set()).some(linked)
  // 通了的项在右边写出是谁：行情源名、账户名、本机服务的往返毫秒。
  const source = summary.rows.find((row) => row.bucket === 'connected' || row.bucket === 'marketOnly')?.name
  const linkedProvider = providersFor(new Set()).find(linked)
  const account = paper[0]?.name ?? (linkedProvider && providerName(linkedProvider))
  const latency =
    'latencyMs' in service && service.latencyMs != null ? `${Math.round(service.latencyMs)} ms` : undefined
  const checks = [
    {
      name: t`行情`,
      ok: hasQuotes,
      result: source,
      action: t`连接行情`,
      run: () => openDialog({ type: 'connections' }),
    },
    { name: t`账户`, ok: hasAccount, result: account, action: t`开模拟账户`, run: openPaper },
    {
      name: t`本机服务`,
      ok: service.status === 'connected',
      result: latency,
      action: t`重试`,
      run: () => localService.refresh(),
    },
  ]

  const title = TITLES[step]
  const next = step === 0 ? t`开始` : step === LAST ? t`进入工作台` : t`下一步`
  return (
    <Dialog open>
      <DialogContent
        bare
        className="kc-onb"
        overlayClassName="kc-onb-scrim"
        aria-describedby={undefined}
        data-step={step}
        onKeyDown={onKeyDown}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          onSkip()
        }}
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          primary.current?.focus()
        }}
      >
        <span className="kc-onb-progress" aria-hidden="true">
          <i style={{ transform: `scaleX(${(step + 1) / (LAST + 1)})` }} />
        </span>
        {/* 锦鲤从开场一直游到最后一步：换步只改亮度，不重启 */}
        <Suspense fallback={null}>
          <KoiPond className="kc-onb-pond" mood="connected" anchor=".kc-onb-page" />
        </Suspense>
        <Button variant="link" className="kc-onb-skip" onClick={onSkip}>
          {t`跳过`}
        </Button>

        <div className="kc-onb-page" key={step} data-back={back || undefined} data-koi-avoid>
          <DialogTitle bare className={step === 0 ? 'kc-gate-mark kc-onb-mark' : 'kc-onb-title'}>
            {title ? i18n._(title) : 'KATANA'}
          </DialogTitle>

          {step === 1 && (
            <div className="kc-onb-markets">
              {MARKETS.map(({ id, name, Icon }, index) => (
                <Button
                  variant="ghost"
                  key={id}
                  style={{ '--order': index } as CSSProperties}
                  className="kc-onb-tile"
                  data-market={id}
                  aria-pressed={markets.has(id)}
                  onClick={() => toggle(id)}
                >
                  <Icon size={88} strokeWidth={1.25} aria-hidden="true" />
                  <span>{i18n._(name)}</span>
                </Button>
              ))}
            </div>
          )}

          {step === 2 && (
            <div className="kc-onb-accounts">
              {providersFor(markets).map((provider, index) => (
                <Button
                  variant="ghost"
                  key={provider}
                  style={{ '--order': index } as CSSProperties}
                  className="kc-onb-tile"
                  aria-pressed={linked(provider)}
                  onClick={() => openDialog({ type: 'connections', add: { provider } })}
                >
                  <ProviderMark provider={provider} size={72} />
                  <span>{providerName(provider)}</span>
                  {linked(provider) && <Check className="kc-onb-linked" role="img" aria-label={t`已连接`} />}
                </Button>
              ))}
              <Button
                variant="ghost"
                className="kc-onb-tile is-paper"
                style={{ '--order': providersFor(markets).length } as CSSProperties}
                aria-pressed={paper.length > 0}
                onClick={openPaper}
              >
                <FlaskConical size={72} strokeWidth={1.25} aria-hidden="true" />
                <span>{t`先用模拟账户`}</span>
                {paper.length > 0 && <Check className="kc-onb-linked" role="img" aria-label={t`已开好`} />}
              </Button>
            </div>
          )}

          {step === 3 && (
            <div className="kc-onb-colors">
              <Preview />
              <div className="kc-onb-schemes">
                {SCHEME_IDS.map((id, index) => {
                  const colors = schemeColors(id, appearance.customColors)
                  return (
                    <Button
                      variant="ghost"
                      key={id}
                      style={{ '--order': index } as CSSProperties}
                      className="kc-onb-scheme"
                      aria-pressed={schemeOf(appearance) === id}
                      onClick={() => controller.setAppearance(schemeChoice(id))}
                    >
                      <span>{i18n._(SCHEME_NAMES[id])}</span>
                      <i style={{ '--chip': colors.up } as CSSProperties} />
                      <i style={{ '--chip': colors.down } as CSSProperties} />
                    </Button>
                  )
                })}
                {schemeOf(appearance) === 'custom' && (
                  <CustomColorRow
                    value={appearance.customColors}
                    onValue={(customColors) => controller.setAppearance({ customColors })}
                  />
                )}
              </div>
            </div>
          )}

          {step === LAST && (
            <ul className="kc-onb-checks">
              {checks.map((check, index) => (
                <li key={check.name} data-ok={check.ok || undefined} style={{ '--order': index } as CSSProperties}>
                  <span className="kc-onb-dot">
                    {check.ok && <Check size={20} strokeWidth={3} aria-hidden="true" />}
                  </span>
                  <span>{check.name}</span>
                  <span className="kc-visually-hidden">{check.ok ? t`正常` : t`没通`}</span>
                  {check.ok ? (
                    <span className="kc-onb-result">{check.result}</span>
                  ) : (
                    <Button size="sm" onClick={check.run}>
                      {check.action}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="kc-onb-foot">
          {step > 0 && (
            <Button variant="ghost" onClick={() => go(-1)}>
              {t`上一步`}
            </Button>
          )}
          <Button ref={primary} variant="primary" className="kc-onb-next" onClick={() => go(1)}>
            {next}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const CANDLES = [
  [12, 30, 24, 52, 1],
  [40, 24, 30, 58, 1],
  [68, 18, 34, 50, 0],
  [96, 26, 44, 74, 0],
  [124, 44, 52, 84, 1],
  [152, 30, 36, 70, 1],
  [180, 14, 22, 48, 1],
  [208, 20, 26, 46, 0],
  [236, 10, 18, 40, 1],
] as const

/** 实时小预览：K 线、盘口几档、开多开空，全读令牌，选了配色跟着变。 */
function Preview() {
  const { t } = useLingui()
  return (
    <div className="kc-onb-preview" aria-hidden="true">
      <svg viewBox="0 0 264 96">
        {CANDLES.map(([x, high, top, low, up]) => (
          <g key={x} className={up ? 'is-up' : 'is-down'}>
            <line x1={x + 8} x2={x + 8} y1={high - 6} y2={low + 6} />
            <rect x={x} y={top} width="16" height={low - top} />
          </g>
        ))}
      </svg>
      <div className="kc-onb-book">
        {[38, 62, 84].map((width) => (
          <i key={`b${width}`} className="is-buy" style={{ transform: `scaleX(${width / 100})` }} />
        ))}
        {[74, 52, 30].map((width) => (
          <i key={`s${width}`} className="is-sell" style={{ transform: `scaleX(${width / 100})` }} />
        ))}
      </div>
      <div className="kc-onb-sides">
        <span className="is-buy">{t`开多`}</span>
        <span className="is-sell">{t`开空`}</span>
      </div>
    </div>
  )
}
