// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { openSourceIds } from '../../connections/connect/connection'
import { useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { Toggle } from '../../ui/Toggle'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import type { TradingState } from '../kit/order/use-trading'
import { FormMessage } from '../ledger-tables/FormMessage'
import { FormRow } from '../ledger-tables/FormRow'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { useDirectory } from '../../connections/sources/data-sources'
import { currentReplay } from '../../connections/sources/replay'
import { estimateTitle } from '../kit/EstimateBadge'
import { accountInput, commissionPercentOf } from './replay-form'
import { useReplayZone } from './replay-zone'

// 开回放账户的表单：开始回放前先设初始资金、币种、佣金（TradingView 帮助中心 Replay Trading，2026-10-11 读）。
// 值存在面板设置里（下次打开还是这几个数）；点「开始回放交易」才经 Gateway 开账户，之后这个账户的成交都记进台账（来源：回放）。

/** 数字框比默认的宽：初始资金常是七八位数，默认宽度里的数字区只剩四五个字符，会被截。 */
const SETUP_NUMBER_WIDTH = 200

export function SetupForm({ ctx, trading }: { ctx: PanelContext; trading: TradingState }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [message, setMessage] = useState<string | null>(null)
  const instrument = trading.instrument
  const zone = useReplayZone(instrument)
  // 品种规格从品种目录来：目录到了要重画（不然一直说不认得品种）
  useDirectory(useSelector(host.store, (state) => openSourceIds(state.prefs.connections)))
  const spec = instrument ? host.execution.specOf(instrument) : null
  const set = (key: string, value: number | boolean) => ctx.dispatch({ type: 'set', key, value })
  const num = (key: string, fallback: number) =>
    typeof ctx.settings[key] === 'number' ? (ctx.settings[key] as number) : fallback
  const currency = spec?.quote ?? ''
  // 这一段这个品种有没有逐笔：没有就按 K 线估算，开始前先说清楚（#394）
  const estimate = instrument && spec ? host.execution.replayFidelity(instrument) === 'bar' : false
  const open = () => {
    const replay = currentReplay()
    if (!instrument || !spec || !replay) return setMessage(t`没有可交易的品种：发起回放的那张图要有品种`)
    void host.execution
      .openReplayAccount(
        accountInput(ctx.settings, { instrument, currency: spec.quote, kind: spec.kind, start: replay.start, zone }),
      )
      .then((result) => setMessage(result.ok ? null : result.message))
  }
  return (
    <section className="kc-rt-setup" aria-label={t`开始回放交易`}>
      <h3>{t`开始回放交易`}</h3>
      <p className="kc-lt-hint">{t`先设好账户，再在图表上播放。设置只在开始时生效，开了以后账户就固定了。`}</p>
      <div className="kc-lt-form">
        <FormRow label={t`品种`} hint={t({ message: '发起回放的那张图的品种', context: 'tooltip' })}>
          <span className="kc-lt-file">{instrument ? instrumentCode(instrument) : '—'}</span>
        </FormRow>
        <FormRow label={t`币种`} hint={t({ message: '品种的计价币；没有汇率换算', context: 'tooltip' })}>
          <span className="kc-lt-file">{currency || '—'}</span>
        </FormRow>
        <FormRow label={t`初始资金`} hint={t({ message: '0 是不设：报告里就没有权益和收益率', context: 'tooltip' })}>
          <NumberInput
            width={SETUP_NUMBER_WIDTH}
            label={t`初始资金`}
            value={num('cash', 100_000)}
            min={0}
            step={1000}
            unit={currency}
            onValue={(value) => set('cash', value)}
          />
        </FormRow>
        <FormRow
          label={t`佣金（按成交额）`}
          hint={
            spec?.kind === 'stock'
              ? t({ message: '默认按 A 股佣金；0.04 是万四', context: 'tooltip' })
              : t({ message: '默认按 OKX 普通用户费率（吃单）；0.04 是万四', context: 'tooltip' })
          }
        >
          <NumberInput
            width={SETUP_NUMBER_WIDTH}
            label={t`佣金比例`}
            value={spec ? commissionPercentOf(ctx.settings, spec.kind) : 0}
            min={0}
            max={100}
            step={0.01}
            unit="%"
            onValue={(value) => set('commissionPercent', value)}
          />
        </FormRow>
        <FormRow label={t`佣金（每单位）`} hint={t({ message: '和上一项相加', context: 'tooltip' })}>
          <NumberInput
            width={SETUP_NUMBER_WIDTH}
            label={t`每单位佣金`}
            value={num('commissionPerUnit', 0)}
            min={0}
            step={0.01}
            unit={currency}
            onValue={(value) => set('commissionPerUnit', value)}
          />
        </FormRow>
        <FormRow label={t`滑点`} hint={t({ message: '市价单比成交价多走几个最小价位', context: 'tooltip' })}>
          <NumberInput
            width={SETUP_NUMBER_WIDTH}
            label={t`滑点`}
            value={num('slippageTicks', 0)}
            min={0}
            max={100}
            step={1}
            unit={t`跳`}
            onValue={(value) => set('slippageTicks', Math.round(value))}
          />
        </FormRow>
        <FormRow
          label={t`限价单触价就成交`}
          hint={t({ message: '关：价格穿过限价才成交（保守）', context: 'tooltip' })}
        >
          <Toggle
            label={t`限价单触价就成交`}
            checked={ctx.settings.limitTouchFills === true}
            onChange={(checked) => set('limitTouchFills', checked)}
          />
        </FormRow>
      </div>
      {estimate && (
        <p className="kc-rt-note is-warn" role="note" title={estimateTitle()}>
          {t`这一段回放没有能用来撮合的逐笔，成交会按 K 线估算，和真实成交会有出入；账户和成交都会标「按 K 线估算」。`}
        </p>
      )}
      <div className="kc-rt-setup-actions">
        <Button variant="primary" disabled={!instrument || !spec} onClick={open}>
          {t`开始回放交易`}
        </Button>
        <FormMessage text={message ?? (instrument && !spec ? t`不认得品种 ${instrument}，不能回放交易` : null)} bad />
      </div>
    </section>
  )
}
