// SPDX-License-Identifier: AGPL-3.0-only
import { Input } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useId, useState } from 'react'
import { dec, formatMoneyAmount, OKX_REGULAR_FEES, type Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import type { ConsoleController } from '../../workspace/store'
import { boundsOf, FEE_FIELDS, fieldsOf, rateForm, ratesFrom, type FormField, type RateForm } from './paper-rates-form'

// 「连接」窗里的「模拟盘」（#1108）：用实时行情练手的账户，A 股或加密，初始资金自己填，不用真钱。
// 开账户、改费率与重置都经执行客户端发给服务里的网关（唯一入口）；结果写在这一块里，被拒的原因照服务给的写。
// 费率（#3044，TSP P02）：开户时可以填（空着用默认，默认值与出处在执行包 paper-defaults.ts），开好以后在那一行的「费率」里改；
// 上下限照 TSP（台账包 PAPER_RATE_BOUNDS）。改了只影响之后的成交，已经记下的成交与费用不重算，表单上写明。
// 这一块在设置类的对话框里：不用下拉（KatanaUI #542：对话框里的下拉一选就关窗），市场用分段、费率用数字框。

const MARKETS = ['ashare', 'crypto'] as const
type Market = (typeof MARKETS)[number]

export function PaperAccountsPane({
  controller,
  initialMarket,
  onOpened,
}: {
  controller: ConsoleController
  initialMarket?: Market
  onOpened?: () => void
}) {
  const { t } = useLingui()
  const { ledger, execution } = controller
  useSelector(ledger.store, (state) => state.version)
  const connected = useSelector(execution.store, (state) => state.connected)
  const accounts = (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (item) => item.source === 'paper' && item.archivedAt === null,
  )
  const [name, setName] = useState(initialMarket ? t`练习` : '')
  const [market, setMarket] = useState<Market>(initialMarket ?? 'ashare')
  const [cash, setCash] = useState('1000000')
  const [openRates, setOpenRates] = useState<Partial<RateForm> | null>(null)
  const [openBad, setOpenBad] = useState<FormField | null>(null)
  const [editing, setEditing] = useState<{ id: string; form: RateForm; bad: FormField | null } | null>(null)
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const marketName = (value: Market | undefined) => (value === 'crypto' ? t`加密` : t`A 股`)
  const run = (task: Promise<{ ok: boolean; message?: string; id?: string }>, done?: (id?: string) => void) => {
    setBusy(true)
    void task
      .then((result) => {
        setNote(result.ok ? null : { text: result.message ?? t`没成功`, bad: true })
        if (result.ok) done?.(result.id)
      })
      .finally(() => setBusy(false))
  }
  const openAccount = () => {
    const rates = ratesFrom(openRates ?? {})
    if (!rates.ok) return setOpenBad(rates.field)
    setOpenBad(null)
    run(
      execution.openPaperAccount({
        name: name.trim(),
        market,
        initialCash: cash.trim(),
        currency: market === 'ashare' ? 'CNY' : 'USDT',
        ...rates.rates,
      }),
      (id) => {
        setOpenRates(null)
        setName('')
        if (onOpened && id) {
          controller.setTradeAccount(id)
          onOpened()
        }
      },
    )
  }
  const save = (account: Account) => {
    if (!editing || !account.paper) return
    const rates = ratesFrom(editing.form, rateForm(account.paper))
    if (!rates.ok) return setEditing({ ...editing, bad: rates.field })
    if (Object.keys(rates.rates).length === 0) return setEditing(null)
    run(execution.updatePaperSettings(account.id, rates.rates), () => {
      setEditing(null)
      setNote({ text: t`「${account.name}」的费率已改：之后的成交按新费率记`, bad: false })
    })
  }
  return (
    <section className="kc-custom kc-paper" aria-label={t`模拟盘`}>
      <h4>{t`模拟盘`}</h4>
      <p className="k-help">{t`用实时行情练手的账户，不用真钱。下单走同一套下单面板与图上交易；A 股按 T+1、涨跌停、最小 100 股，能下次日开盘单、今日收盘单。`}</p>
      {accounts.length === 0 && <p className="k-help">{t`还没有模拟盘账户。`}</p>}
      {accounts.map((account) => {
        const expanded = editing?.id === account.id
        return (
          <div className="kc-paper-item" key={account.id}>
            <div className="kc-paper-row">
              <span className="kc-paper-who">
                <span className="kc-paper-title">
                  <b>{account.name}</b>
                  <small className="kc-dt-tag kc-acc-badge is-paper">{t({ message: '模拟', context: 'paper' })}</small>
                  <span>{marketName(account.paper?.market)}</span>
                  <span className="kc-paper-cash">
                    {account.paper
                      ? `${formatMoneyAmount(account.paper.initialCash, account.currency)} ${account.currency}`
                      : ''}
                  </span>
                </span>
                {account.paper && <RateSummary rates={rateForm(account.paper)} currency={account.currency} />}
              </span>
              <span className="kc-paper-actions">
                <Button
                  size="sm"
                  disabled={busy || !connected || !account.paper}
                  aria-expanded={expanded}
                  title={t({ message: '佣金、每笔最低、印花税、过户费、比例滑点', context: 'tooltip' })}
                  onClick={() =>
                    setEditing(
                      expanded || !account.paper ? null : { id: account.id, form: rateForm(account.paper), bad: null },
                    )
                  }
                >
                  {t`费率`}
                </Button>
                <Button
                  size="sm"
                  disabled={busy || !connected}
                  title={t({ message: '撤掉挂单，清空持仓与成交，资金回到初始', context: 'tooltip' })}
                  onClick={() => run(execution.resetPaperAccount(account.id))}
                >
                  {t`重置`}
                </Button>
              </span>
            </div>
            {expanded && editing && (
              <form
                className="kc-paper-rates"
                aria-label={t`「${account.name}」的费率`}
                onSubmit={(event) => {
                  event.preventDefault()
                  save(account)
                }}
              >
                <RateFields
                  market={account.paper?.market ?? 'ashare'}
                  form={editing.form}
                  currency={account.currency}
                  bad={editing.bad}
                  onForm={(form) => setEditing({ ...editing, form, bad: null })}
                />
                <p className="kc-paper-rates-note">{t`改了只影响之后的成交：已经记下的成交、费用与净值不重算。`}</p>
                <div className="kc-paper-rates-actions">
                  <Button size="sm" type="button" onClick={() => setEditing(null)}>
                    {t`取消`}
                  </Button>
                  <Button size="sm" variant="primary" type="submit" disabled={busy || !connected}>
                    {t`保存费率`}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )
      })}
      <div className="kc-paper-form">
        <TextInput
          aria-label={t`模拟盘账户名`}
          placeholder={t`账户名`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Segmented
          size="sm"
          value={market}
          label={t`模拟盘市场`}
          options={MARKETS.map((value) => [value, marketName(value)] as const)}
          onValue={(next) => {
            setMarket(next === 'crypto' ? 'crypto' : 'ashare')
            // 两个市场要填的项不一样，换了就从空的开始
            setOpenRates((old) => old && {})
            setOpenBad(null)
          }}
        />
        <TextInput
          aria-label={t`初始资金`}
          inputMode="decimal"
          value={cash}
          onChange={(event) => setCash(event.target.value)}
        />
      </div>
      {openRates === null && (
        <p className="kc-paper-rates-note">
          {market === 'crypto'
            ? t`手续费按 OKX 普通用户费率（挂单 / 吃单）：现货 0.08% / 0.10%，永续 0.02% / 0.05%，可在「填费率」里改。`
            : t`手续费按 A 股默认（佣金万 2.5、最低 5 元、卖出印花税），可在「填费率」里改。`}
        </p>
      )}
      {openRates !== null && (
        <div className="kc-paper-rates" role="group" aria-label={t`开户费率`}>
          <RateFields
            market={market}
            form={openRates}
            currency={market === 'ashare' ? 'CNY' : 'USDT'}
            bad={openBad}
            placeholder={t`默认`}
            onForm={(form) => {
              setOpenRates(form)
              setOpenBad(null)
            }}
          />
          <p className="kc-paper-rates-note">{t`空着的项用默认（开好以后在账户那一行的「费率」里看得到、能改）。`}</p>
        </div>
      )}
      <div className="kc-paper-rates-actions">
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={openRates !== null}
          onClick={() => {
            setOpenRates(openRates === null ? {} : null)
            setOpenBad(null)
          }}
        >
          {openRates === null ? t`填费率…` : t`收起，用默认费率`}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !connected || name.trim() === '' || !(Number(cash) > 0)}
          title={connected ? undefined : t({ message: '没有连上本机服务', context: 'tooltip' })}
          onClick={openAccount}
        >
          {t`开模拟盘账户`}
        </Button>
      </div>
      {note && (
        <p className={note.bad ? 'k-help is-error' : 'k-help'} role="status">
          {note.text}
        </p>
      )}
    </section>
  )
}

/** 一行里的费率摘要：佣金万 2.5 · 最低 5 · 印花税万 5 · 滑点 5bp（读数等宽）。 */
function RateSummary({ rates, currency }: { rates: RateForm; currency: string }) {
  const { t } = useLingui()
  return (
    <span className="kc-paper-ratesum">
      {rates.perpTaker === undefined
        ? t`佣金万 ${rates.commissionRate} · 最低 ${rates.commissionMin} ${currency} · 印花税万 ${rates.stampRate} · 滑点 ${rates.slippageBps} bp`
        : t`挂单 / 吃单：现货万 ${rates.spotMaker} / 万 ${rates.spotTaker}，永续万 ${rates.perpMaker} / 万 ${rates.perpTaker} · 滑点 ${rates.slippageBps} bp`}
    </span>
  )
}

/** 开户时四档空着用的数（OKX 普通用户），写成表单的单位。 */
const DEFAULT_TIERS: Partial<Record<FormField, string>> = Object.fromEntries(
  FEE_FIELDS.map((field) => {
    const kind = field.startsWith('spot') ? 'spot' : 'perp'
    const role = field.endsWith('Maker') ? 'maker' : 'taker'
    return [field, dec(OKX_REGULAR_FEES[kind][role]).times(10000).toFixed()]
  }),
)

/** 一排数字框：A 股五个，加密是四档佣金加其余四个。框内左边是名字、右边是单位，框下写上限；越界的那一项标红并写原因。 */
function RateFields({
  market,
  form,
  currency,
  bad,
  placeholder,
  onForm,
}: {
  market: Market
  form: Partial<RateForm>
  currency: string
  bad: FormField | null
  placeholder?: string
  onForm: (form: Partial<RateForm> & RateForm) => void
}) {
  const { t } = useLingui()
  const id = useId()
  const names: Record<FormField, { label: string; unit: string }> = {
    spotMaker: { label: t`现货挂单`, unit: t`万分之` },
    spotTaker: { label: t`现货吃单`, unit: t`万分之` },
    perpMaker: { label: t`永续挂单`, unit: t`万分之` },
    perpTaker: { label: t`永续吃单`, unit: t`万分之` },
    commissionRate: { label: t`佣金率`, unit: t`万分之` },
    commissionMin: { label: t`每笔最低佣金`, unit: currency },
    stampRate: { label: t`印花税（卖出）`, unit: t`万分之` },
    transferRate: { label: t`过户费`, unit: t`万分之` },
    slippageBps: { label: t`比例滑点`, unit: 'bp' },
  }
  return (
    <div className="kc-paper-rate-grid">
      {fieldsOf(market).map((field) => {
        const { min, max } = boundsOf(field)
        const wrong = bad === field
        return (
          <div className="kc-paper-rate" key={field}>
            <Input
              id={`${id}-${field}`}
              caption={names[field].label}
              unit={names[field].unit}
              align="end"
              inputMode="decimal"
              autoComplete="off"
              placeholder={
                placeholder && (DEFAULT_TIERS[field] ? `${placeholder} ${DEFAULT_TIERS[field]}` : placeholder)
              }
              aria-invalid={wrong || undefined}
              aria-describedby={`${id}-${field}-hint`}
              value={form[field] ?? ''}
              onChange={(event) => onForm({ ...(form as RateForm), [field]: event.target.value })}
              wrapperClassName="kc-paper-rate-box"
            />
            <small id={`${id}-${field}-hint`} className={wrong ? 'is-error' : undefined}>
              {wrong ? t`要在 ${min} 到 ${max} 之间` : t`${min}–${max}`}
            </small>
          </div>
        )
      })}
    </div>
  )
}
