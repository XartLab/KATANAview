// SPDX-License-Identifier: AGPL-3.0-only
import { Input, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useId, useState } from 'react'
import { canon, dec, formatMoneyAmount, formatPrice, type Dec, type PaperMeta, type Side } from '@katanaview/ledger'
import type { OrderRequest } from '../../execution/client'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { noSellableNote, type Sellable } from '../ledger-tables/ashare-sellable'
import {
  auctionRequest,
  estimateAuction,
  ratesOf,
  type AuctionIssue,
  type AuctionTif,
  type SizeMode,
} from './auction-ticket'

// A 股模拟盘的次日开盘单、今日收盘单（#3044，TSP P04）：比 TSP 多写清三件事——按哪天几点的集合竞价价成交、一字板怎么顺延、
// 费用逐项多少（佣金含每笔最低、卖出印花税、过户费、比例滑点）。件用 KatanaUI 的 ToggleGroup（买卖两格，涨跌色随全局红涨绿跌）与 Input
// （框内标签与单位），跟即时页的 KatanaUI 票据一个样子；排版与颜色在 replay-trading.css 的 .kc-auction，只用 token。
// 下单仍经执行网关（onSubmit 交给 PaperOrderTicket 走预检、确认、place）；这里只估算、拦明显填错的。

type Props = {
  account: { id: string; currency: string; paper: PaperMeta }
  instrument: string
  tif: AuctionTif
  /** 参考价（最新价）；没有就不能估。 */
  last: string | null
  tickSize: string
  lot: { min: number; step: number }
  available: Dec | null
  held: Dec
  /** 成交那一刻能卖几股；一股都卖不了时「卖出」灰着写原因。null：算不出，原因在 locked 里。 */
  sellable: Pick<Sellable, 'qty' | 'blocked'> | null
  /** 这张单等的那一次集合竞价（交易日、时刻）。 */
  target: { day: string; at: number } | null
  pricePlaces: number | null
  defaultQty: string
  busy: boolean
  locked: string | null
  onSubmit: (request: OrderRequest, notional: Dec) => void
}

const ZONE = 'Asia/Shanghai'

function auctionMoment(at: number, locale: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat(locale, {
      timeZone: ZONE,
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  )
  return `${parts.month}-${parts.day} ${parts.weekday} ${parts.hour}:${parts.minute}`
}

export function AuctionTicket({
  account,
  instrument,
  tif,
  last,
  tickSize,
  lot,
  available,
  held,
  sellable,
  target,
  pricePlaces,
  defaultQty,
  busy,
  locked,
  onSubmit,
}: Props) {
  const { t, i18n } = useLingui()
  const id = useId()
  const [side, setSide] = useState<Side>('buy')
  const [mode, setMode] = useState<SizeMode>('qty')
  const [texts, setTexts] = useState<Record<SizeMode, string>>({ qty: defaultQty, amount: '' })
  const text = texts[mode]
  const currency = account.currency
  const rates = ratesOf(account.paper)
  const ref = last && Number(last) > 0 ? dec(last) : null
  const estimate = ref
    ? estimateAuction({
        side,
        mode,
        text,
        ref,
        rates,
        lot,
        tick: dec(tickSize),
        available,
        held,
        sellable: dec(sellable?.qty ?? '0'),
      })
    : null
  const money = (value: Dec) => formatMoneyAmount(value.toFixed(), currency)
  const shares = (value: Dec) => new Intl.NumberFormat(i18n.locale).format(value.toNumber())
  const per10k = (rate: string) =>
    new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 4 }).format(Number(rate) * 10_000)
  // 「12-24 周四 09:30」：交易所当地（北京时间）的日子、星期与钟点，跟交易日历对得上
  const when = target ? auctionMoment(target.at, i18n.locale) : null
  const issueText = (issue: AuctionIssue): string | null => {
    switch (issue.kind) {
      case 'empty':
        return null
      case 'number':
        return t`请填数字`
      case 'lot':
        return lot.min === lot.step
          ? t`数量要是 ${lot.min} 股的整数倍`
          : t`数量从 ${lot.min} 股起，之后按 ${lot.step} 股递增`
      case 'tooSmall':
        return t`金额不够买一手：一手约 ${money(issue.lotCost)} ${currency}`
      case 'cash':
        return t`可用资金不足：约需 ${money(issue.need)}，可用 ${money(issue.available)} ${currency}`
      case 'held':
        return t`持仓只有 ${shares(issue.held)} 股，卖不了这么多`
      case 'sellable':
        return t`这张单最多能卖 ${shares(issue.sellable)} 股`
    }
  }
  const problem = estimate?.issue ? issueText(estimate.issue) : null
  const blocked = locked ?? (ref ? null : t`等待最新价`)
  const ready = !blocked && !busy && estimate !== null && estimate.issue === null && estimate.qty !== null
  const tifName = tif === 'at_open' ? t`次日开盘` : t`今日收盘`
  const sideName = side === 'buy' ? t`买入` : t`卖出`
  const submit = () => {
    if (!ready || !estimate?.qty) return
    onSubmit(auctionRequest(account.id, instrument, side, estimate.qty, tif), estimate.notional)
  }
  return (
    <form
      className="kc-auction"
      aria-label={t`${tifName}单`}
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <ToggleGroup
        split
        fullWidth
        aria-label={t`方向`}
        value={side}
        onValueChange={(value) => value && setSide(value as Side)}
      >
        <ToggleGroupItem value="buy" tone="up">
          {t`买入`}
        </ToggleGroupItem>
        <ToggleGroupItem
          value="sell"
          tone="down"
          disabled={sellable === null || sellable.blocked !== null}
          title={sellable?.blocked ? noSellableNote(sellable.blocked) : undefined}
        >
          {t`卖出`}
        </ToggleGroupItem>
      </ToggleGroup>

      <div className="kc-auction-size">
        <Input
          id={`${id}-size`}
          caption={mode === 'qty' ? t`数量` : t`金额`}
          unit={mode === 'qty' ? t`股` : currency}
          align="end"
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          value={text}
          onChange={(event) => setTexts({ ...texts, [mode]: event.target.value })}
          wrapperClassName="kc-auction-field"
        />
        <Segmented
          size="sm"
          label={t`按数量还是按金额下`}
          value={mode}
          options={[
            ['qty', t`股`],
            ['amount', t`金额`],
          ]}
          onValue={(next) => setMode(next === 'amount' ? 'amount' : 'qty')}
        />
      </div>
      {mode === 'amount' && estimate?.qty && ref && (
        <p className="kc-auction-hint" role="status">
          {t`折 ${shares(estimate.qty)} 股：金额 ÷ 参考价 ${formatPrice(ref.toFixed(), pricePlaces)}，向下取整到 ${lot.step} 股；费用另从现金扣`}
        </p>
      )}

      <section className="kc-auction-when" aria-label={t`成交时机`}>
        <b>
          {when
            ? tif === 'at_open'
              ? t`按 ${when} 开盘集合竞价价成交`
              : t`按 ${when} 收盘集合竞价价成交`
            : tif === 'at_open'
              ? t`按下一个交易日的开盘集合竞价价成交`
              : t`按今天的收盘集合竞价价成交`}
        </b>
        <span>
          {side === 'buy'
            ? t`一字涨停买不进：顺延到下一交易日开盘，最多 3 天，仍封板就过期`
            : t`一字跌停卖不出：顺延到下一交易日开盘，最多 3 天，仍封板就过期`}
        </span>
      </section>

      <dl className="kc-auction-est" aria-label={t`估算`}>
        <div className="kc-auction-est-head">
          <dt>{t`估算`}</dt>
          <dd>
            {ref ? t`参考价 ${formatPrice(ref.toFixed(), pricePlaces)} · 滑点 ${rates.slippageBps} bp` : t`等待最新价`}
          </dd>
        </div>
        <div>
          <dt>{t`成交额（含滑点）`}</dt>
          <dd>{estimate?.qty ? money(estimate.notional) : '—'}</dd>
        </div>
        <div>
          <dt>
            {t`佣金`}
            <small>{t`万 ${per10k(rates.commissionRate)} · 最低 ${rates.commissionMin}`}</small>
          </dt>
          <dd>{estimate?.qty ? money(estimate.fees.commission) : '—'}</dd>
        </div>
        <div>
          <dt>
            {t`印花税`}
            <small>{t`卖出 万 ${per10k(rates.stampRate)}`}</small>
          </dt>
          <dd>{estimate?.qty && side === 'sell' ? money(estimate.fees.tax) : '—'}</dd>
        </div>
        <div>
          <dt>
            {t`过户费`}
            <small>{t`万 ${per10k(rates.transferRate)}`}</small>
          </dt>
          <dd>{estimate?.qty ? money(estimate.fees.exchange) : '—'}</dd>
        </div>
        <div className="kc-auction-est-total">
          <dt>{side === 'buy' ? t`合计要付` : t`到手约`}</dt>
          <dd>{estimate?.qty ? money(estimate.total) : '—'}</dd>
        </div>
        <div className="kc-auction-est-cash">
          <dt>{side === 'buy' ? t`可用资金` : t`持仓`}</dt>
          <dd>{side === 'buy' ? (available === null ? '—' : money(available)) : t`${shares(held)} 股`}</dd>
        </div>
      </dl>

      {(blocked ?? problem) && (
        <p className="kc-auction-issue" role="alert">
          {blocked ?? problem}
        </p>
      )}
      <Button
        type="submit"
        className={`kc-ot-submit is-${side}`}
        disabled={!ready}
        aria-label={estimate?.qty ? t`${sideName} ${canon(estimate.qty)} 股 · ${tifName}` : t`${sideName} · ${tifName}`}
      >
        <span className="kc-ot-submit-main">
          {estimate?.qty ? t`${sideName} ${shares(estimate.qty)} 股` : sideName}
        </span>
        <span className="kc-ot-submit-sub">{tifName}</span>
      </Button>
    </form>
  )
}
