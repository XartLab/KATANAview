// SPDX-License-Identifier: AGPL-3.0-only
import { Input } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Settings } from 'lucide-react'
import { useId, useState } from 'react'
import { dec, formatMoneyAmount, OKX_REGULAR_FEES, type Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { iconButtonClass } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import type { ConsoleController } from '../../workspace/store'
import { PAPER, ProviderMark } from './ProviderMark'
import { boundsOf, FEE_FIELDS, fieldsOf, rateForm, ratesFrom, type FormField, type RateForm } from './paper-rates-form'

// 「连接」窗里的模拟盘账户（#1108）：用实时行情练手，A 股或加密，初始资金自己填，不用真钱。
// 账户是连接表里的一行（PaperAccountRows，照 ATAS X：ATAS Sim 跟别的连接在同一张表），开户在「添加连接」里（PaperAccountForm）。
// 开账户、改费率与重置都经执行客户端发给服务里的网关（唯一入口）；被拒的原因照服务给的写。
// 费率（#3044，TSP P02）：开户时可以填（空着用默认，默认值与出处在执行包 paper-defaults.ts），开好以后在那一行的「设置」里改；
// 上下限照 TSP（台账包 PAPER_RATE_BOUNDS）。改了只影响之后的成交，已经记下的成交与费用不重算，表单上写明。
// 这一块在设置类的对话框里：不用下拉（KatanaUI #542：对话框里的下拉一选就关窗），市场用分段、费率用数字框。

const MARKETS = ['ashare', 'crypto'] as const
type Market = (typeof MARKETS)[number]
type Note = { text: string; bad: boolean }

const useMarketName = () => {
  const { t } = useLingui()
  return (value: Market | undefined) => (value === 'crypto' ? t`加密` : t`A 股`)
}

/** 发给网关的一步：忙的时候按钮按不动，被拒写原因。 */
function useGatewayTask() {
  const { t } = useLingui()
  const [note, setNote] = useState<Note | null>(null)
  const [busy, setBusy] = useState(false)
  const run = (task: Promise<{ ok: boolean; message?: string; id?: string }>, done?: (id?: string) => void) => {
    setBusy(true)
    void task
      .then((result) => {
        setNote(result.ok ? null : { text: result.message ?? t`没成功`, bad: true })
        if (result.ok) done?.(result.id)
      })
      .finally(() => setBusy(false))
  }
  return { note, setNote, busy, run }
}

/** 现有的模拟盘账户（归档的不算）。 */
export function usePaperAccounts(controller: ConsoleController): Account[] {
  const { ledger } = controller
  useSelector(ledger.store, (state) => state.version)
  return (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (item) => item.source === 'paper' && item.archivedAt === null,
  )
}

/** 开一个模拟盘账户：市场、名字、本金都有默认值，点一下就能开。 */
export function PaperAccountForm({
  controller,
  initialMarket,
  onOpened,
  onCancel,
}: {
  controller: ConsoleController
  initialMarket?: Market | undefined
  onOpened: (id: string | undefined, name: string) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const { execution } = controller
  const marketName = useMarketName()
  const connected = useSelector(execution.store, (state) => state.connected)
  const id = useId()
  const [name, setName] = useState(t`练习`)
  const [market, setMarket] = useState<Market>(initialMarket ?? 'ashare')
  const [cash, setCash] = useState('1000000')
  const [rates, setRates] = useState<Partial<RateForm> | null>(null)
  const [bad, setBad] = useState<FormField | null>(null)
  const { note, busy, run } = useGatewayTask()
  const currency = market === 'ashare' ? 'CNY' : 'USDT'
  const open = () => {
    const filled = ratesFrom(rates ?? {})
    if (!filled.ok) return setBad(filled.field)
    setBad(null)
    const title = name.trim()
    run(
      execution.openPaperAccount({ name: title, market, initialCash: cash.trim(), currency, ...filled.rates }),
      (opened) => onOpened(opened, title),
    )
  }
  return (
    <section className="kc-conn-form is-page" aria-label={t`模拟盘`}>
      <span>{t`市场`}</span>
      <Segmented
        size="sm"
        value={market}
        label={t`模拟盘市场`}
        options={MARKETS.map((value) => [value, marketName(value)] as const)}
        onValue={(next) => {
          setMarket(next === 'crypto' ? 'crypto' : 'ashare')
          // 两个市场要填的项不一样，换了就从空的开始
          setRates((old) => old && {})
          setBad(null)
        }}
      />
      <label htmlFor={`${id}-name`}>{t`账户名`}</label>
      <TextInput
        id={`${id}-name`}
        aria-label={t`模拟盘账户名`}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <label htmlFor={`${id}-cash`}>{t`初始资金（${currency}）`}</label>
      <TextInput
        id={`${id}-cash`}
        aria-label={t`初始资金`}
        inputMode="decimal"
        value={cash}
        onChange={(event) => setCash(event.target.value)}
      />
      <span>{t`费率`}</span>
      <span className="kc-paper-fee">
        {rates === null &&
          (market === 'crypto'
            ? t`现货 0.08% / 0.10%，永续 0.02% / 0.05%（OKX 普通用户，挂单 / 吃单）`
            : t`佣金万 2.5、最低 5 元，卖出收印花税`)}
        <Button
          size="sm"
          variant="link"
          aria-expanded={rates !== null}
          onClick={() => {
            setRates(rates === null ? {} : null)
            setBad(null)
          }}
        >
          {rates === null ? t`填费率…` : t`收起，用默认费率`}
        </Button>
      </span>
      {rates !== null && (
        <div className="kc-paper-rates kc-conn-form-wide" role="group" aria-label={t`开户费率`}>
          <RateFields
            market={market}
            form={rates}
            currency={currency}
            bad={bad}
            placeholder={t`默认`}
            onForm={(form) => {
              setRates(form)
              setBad(null)
            }}
          />
        </div>
      )}
      {note && (
        <p className="kc-okx-note is-error kc-conn-form-wide" role="alert">
          {note.text}
        </p>
      )}
      {!connected && (
        <p className="kc-okx-note is-warn kc-conn-form-wide" role="status">
          {t`没有连上本机服务，开不了账户：请用桌面版打开 KATANA。`}
        </p>
      )}
      <div className="kc-okx-actions kc-conn-form-wide">
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !connected || name.trim() === '' || !(Number(cash) > 0)}
          onClick={open}
        >
          {t`开模拟盘账户`}
        </Button>
        <Button size="sm" disabled={busy} onClick={onCancel}>
          {t`取消`}
        </Button>
      </div>
    </section>
  )
}

/** 连接表里的模拟盘账户，一个账户一行；「设置」展开费率与重置。 */
export function PaperAccountRows({
  controller,
  accounts,
}: {
  controller: ConsoleController
  accounts: readonly Account[]
}) {
  const { t } = useLingui()
  const { execution } = controller
  const marketName = useMarketName()
  const connected = useSelector(execution.store, (state) => state.connected)
  const [editing, setEditing] = useState<{ id: string; form: RateForm; bad: FormField | null } | null>(null)
  const { note, setNote, busy, run } = useGatewayTask()
  const save = (account: Account) => {
    if (!editing || !account.paper) return
    const rates = ratesFrom(editing.form, rateForm(account.paper))
    if (!rates.ok) return setEditing({ ...editing, bad: rates.field })
    if (Object.keys(rates.rates).length === 0) return setEditing(null)
    run(execution.updatePaperSettings(account.id, rates.rates), () => {
      setNote({ text: t`费率已改：之后的成交按新费率记`, bad: false })
    })
  }
  return accounts.map((account) => {
    const expanded = editing?.id === account.id
    const cash = account.paper
      ? `${formatMoneyAmount(account.paper.initialCash, account.currency)} ${account.currency}`
      : ''
    return (
      <li className="kc-conn-row" key={account.id} aria-label={account.name} data-on={connected ? '' : undefined}>
        <div className="kc-conn-cells">
          <span className="kc-conn-name">
            <ProviderMark provider={PAPER} />
            <b title={account.name}>{account.name}</b>
            <small>
              {marketName(account.paper?.market)} · {cash}
            </small>
          </span>
          <span className="kc-conn-env" data-env="sim">
            {t`模拟盘`}
          </span>
          <span className="kc-conn-lamps" role="group" aria-label={t`状态`}>
            <span className="kc-conn-lamp" data-tone={connected ? 'ok' : 'off'}>
              <Led state={connected ? 'ok' : 'off'} label={connected ? t`可以下单` : t`本机服务没连上`} />
              <span aria-hidden="true">{connected ? t`可以下单` : t`本机服务没连上`}</span>
            </span>
          </span>
          <span className="kc-conn-auto" />
          <span className="kc-conn-tools">
            <button
              type="button"
              className={iconButtonClass()}
              aria-label={t`设置 ${account.name}`}
              title={t`费率与重置`}
              aria-expanded={expanded}
              disabled={busy || !connected || !account.paper}
              onClick={() => {
                setNote(null)
                setEditing(
                  expanded || !account.paper ? null : { id: account.id, form: rateForm(account.paper), bad: null },
                )
              }}
            >
              <Settings />
            </button>
          </span>
          <span className="kc-conn-switch" />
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
            {account.paper && <RateSummary rates={rateForm(account.paper)} currency={account.currency} />}
            <RateFields
              market={account.paper?.market ?? 'ashare'}
              form={editing.form}
              currency={account.currency}
              bad={editing.bad}
              onForm={(form) => setEditing({ ...editing, form, bad: null })}
            />
            <p className="kc-paper-rates-note">{t`改了只影响之后的成交：已经记下的成交、费用与净值不重算。`}</p>
            {note && (
              <p className={`kc-okx-note ${note.bad ? 'is-error' : 'is-ok'}`} role="status">
                {note.text}
              </p>
            )}
            <div className="kc-paper-rates-actions">
              <Button
                size="sm"
                type="button"
                className="kc-paper-reset"
                disabled={busy || !connected}
                title={t({ message: '撤掉挂单，清空持仓与成交，资金回到初始', context: 'tooltip' })}
                onClick={() =>
                  run(execution.resetPaperAccount(account.id), () =>
                    setNote({ text: t`已重置：资金回到 ${cash}`, bad: false }),
                  )
                }
              >
                {t`重置`}
              </Button>
              <Button size="sm" type="button" onClick={() => setEditing(null)}>
                {t`取消`}
              </Button>
              <Button size="sm" variant="primary" type="submit" disabled={busy || !connected}>
                {t`保存费率`}
              </Button>
            </div>
          </form>
        )}
      </li>
    )
  })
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
