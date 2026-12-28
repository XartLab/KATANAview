// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { MessageDescriptor } from '@lingui/core'
import { openSourceIds } from '../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { lookupInstrument, useDirectory } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import {
  type InstrumentInput,
  type TradeInput,
  canon,
  D,
  normalize,
  INSTRUMENT_KINDS,
  type Account,
  type InstrumentKind,
  type InstrumentSpec,
} from '@katanaview/ledger'
import { useDisplayZone } from '../../time/use-display-zone'
import { zoneLabel } from '../../time/zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelContext, PanelDialogProps } from '../kit/types'
import { FormMessage } from './FormMessage'
import { FormRow } from './FormRow'
import { asExecutionPrefill, guessPair, kindFromProduct, parseZonedInput, zonedInput } from './execution-form'
import { readAccounts, readSpecs } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// 补录成交：字段照 ATAS X 8.0.15 Journal › Executions 的 New execution（账户、品种、时间、方向、价、量），再加上手续费，2026-10-11 实测（#232）。
// 账户可以在这里新建；台账里还没有的品种要补一份规格（连着数据源时从品种目录预填）。写入只经 host.ledgerAction（决策记录 0014）。

const NEW_ACCOUNT = '__new'
// 品种类型的名字是模块级的静态表（msg 描述符），渲染处用 i18n._ 翻。
const KIND_NAMES: Record<InstrumentKind, MessageDescriptor> = {
  spot: msg`现货`,
  linear: msg`正向合约（计价币结算）`,
  inverse: msg`反向合约（币本位）`,
  stock: msg`股票`,
  future: msg`期货`,
}

type SpecDraft = {
  kind?: InstrumentKind
  base?: string
  quote?: string
  tickSize?: string
  contractSize?: string
  qtyStep?: string
}
type Draft = {
  account: string | null
  newName: string
  newCurrency: string | null
  instrument: string
  time: string
  side: 'buy' | 'sell'
  price: string
  qty: string
  fee: string
  feeCurrency: string | null
  spec: SpecDraft
}

export function ExecutionDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`补录成交`}
      description={t({
        message: '把一笔已经发生的成交记进台账：账户、品种、时间、方向、价、量和手续费。',
        context: 'tooltip',
      })}
      width={520}
      className="kc-lt-dialog"
    >
      <ExecutionForm ctx={ctx} onClose={onClose} prefill={asExecutionPrefill(params)} />
    </ConsoleDialog>
  )
}

function ExecutionForm({
  ctx,
  onClose,
  prefill,
}: {
  ctx: PanelContext
  onClose: () => void
  prefill: ReturnType<typeof asExecutionPrefill>
}) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  // 时间框按全局显示时区写与读（菜单 › 设置 › 时区）；偏移按对话框打开那一刻算。
  const zone = useDisplayZone()
  const [openedAt] = useState(() => Date.now())
  const accounts = useLedgerRead(readAccounts).filter(
    (account: Account) => (account.source === 'manual' || account.source === 'import') && account.archivedAt === null,
  )
  const specs = useLedgerRead(readSpecs)
  const [draft, setDraft] = useState<Draft>(() => ({
    account: prefill?.accountId ?? null,
    newName: '',
    newCurrency: null,
    instrument: prefill?.instrument ?? ctx.instance.symbol ?? '',
    // 对话框打开那一刻的时间；挂载时算一次，不随渲染变。
    time: zonedInput(openedAt, zone),
    side: prefill?.side ?? 'buy',
    price: '',
    qty: prefill?.qty ?? '',
    fee: '',
    feeCurrency: null,
    spec: {},
  }))
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const patch = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }))
  // 时间存成「年-月-日T时:分:秒」（parseZonedInput 认的写法），日期时间输入里日期、时刻分两段改。
  const [draftDate = '', draftTime = ''] = draft.time.split('T')
  const patchSpec = (next: SpecDraft) => setDraft((current) => ({ ...current, spec: { ...current.spec, ...next } }))

  const instrument = draft.instrument.trim()
  const known: InstrumentSpec | undefined = specs.get(instrument)
  const source = instrument ? sourceFor(instrument, connections) : null
  const directory = useDirectory(source ? connections : [])
  const listed = source && directory ? lookupInstrument(directory, instrument, source.id) : null
  const fromDirectory = listed && listed !== 'missing' ? listed : null
  const guess = guessPair(instrument)
  // 规格的建议值：连着数据源时来自品种目录，否则从代码猜；用户改过的优先。
  const suggested = {
    kind: fromDirectory ? kindFromProduct(fromDirectory.product) : ('linear' as InstrumentKind),
    base: fromDirectory?.base ?? guess.base,
    quote: fromDirectory?.quote ?? guess.quote,
    tickSize: fromDirectory ? canon(new D(fromDirectory.tickSize)) : '',
    contractSize: '1',
    qtyStep: fromDirectory?.qtyStep ? canon(new D(fromDirectory.qtyStep)) : '',
  }
  const spec = { ...suggested, ...draft.spec }

  const accountId = draft.account ?? accounts[0]?.id ?? NEW_ACCOUNT
  const creating = accountId === NEW_ACCOUNT
  const chosen = accounts.find((account) => account.id === accountId)
  const currency = creating
    ? (draft.newCurrency ?? (known?.quote || spec.quote || 'USDT'))
    : (chosen?.currency ?? 'USDT')
  const feeCurrency = draft.feeCurrency ?? (known?.quote || spec.quote || currency)

  const kindOptions = INSTRUMENT_KINDS.map((kind) => [kind, i18n._(KIND_NAMES[kind])] as const)

  const submit = (again: boolean) => {
    setMessage(null)
    if (!instrument) return setMessage({ text: t`品种要写成「代码.场所」，例：BTCUSDT-PERP.BINANCE`, bad: true })
    const time = parseZonedInput(draft.time, zone)
    if (time === null) return setMessage({ text: t`时间不对：写 年-月-日 时:分:秒`, bad: true })
    const price = normalize(draft.price.trim())
    const qty = normalize(draft.qty.trim())
    if (price === null || qty === null) return setMessage({ text: t`价格和数量要写成十进制数，例：3262.8`, bad: true })
    const feeText = draft.fee.trim()
    const feeAmount = feeText === '' ? null : normalize(feeText)
    if (feeText !== '' && feeAmount === null)
      return setMessage({ text: t`手续费要写成十进制数；没有就留空`, bad: true })
    if (creating && draft.newName.trim() === '') return setMessage({ text: t`新账户要有名字`, bad: true })

    setBusy(true)
    let createdAccount: string | null = null
    const fail = (text: string) => {
      // 账户是这一次刚建的而成交没写进去：把空账户去掉，不留下半截
      if (createdAccount) host.ledgerAction({ type: 'account.delete', account: createdAccount })
      setMessage({ text, bad: true })
      setBusy(false)
    }
    let target = accountId
    if (creating) {
      const made = host.ledgerAction({ type: 'account.create', name: draft.newName.trim(), currency, source: 'manual' })
      if (!made.ok || !('id' in made) || made.id === undefined) return fail(made.message ?? t`建不了账户`)
      createdAccount = made.id
      target = made.id
    }
    if (!known) {
      const input: InstrumentInput = {
        ref: instrument,
        kind: spec.kind,
        base: spec.base,
        quote: spec.quote,
        tickSize: spec.tickSize === '' ? '0' : spec.tickSize,
        contractSize: spec.contractSize === '' ? '1' : spec.contractSize,
        qtyStep: spec.qtyStep === '' ? '0' : spec.qtyStep,
      }
      const saved = host.ledgerAction({ type: 'instrument.upsert', spec: input })
      if (!saved.ok) return fail(saved.message)
    }
    const trade: TradeInput = {
      instrument,
      side: draft.side,
      qty,
      price,
      time,
      fees: feeAmount === null ? [] : [{ kind: 'commission', amount: feeAmount, currency: feeCurrency }],
    }
    const added = host.ledgerAction({ type: 'trade.add', account: target, trades: [trade] })
    if (!added.ok) return fail(added.message)
    setBusy(false)
    if (again) {
      // 连着补录：账户、品种、方向留着，清掉价和量，时间不动（同一天的成交往往时间相近）
      setDraft((current) => ({ ...current, account: target, price: '', qty: '', fee: '' }))
      setMessage({ text: added.message ? t`已记一笔：${added.message}` : t`已记一笔`, bad: false })
    } else onClose()
  }

  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        {prefill && <p className="kc-lt-hint">{prefill.why}</p>}
        <FormRow
          label={t`账户`}
          hint={
            creating
              ? t({ message: '新账户记在这台电脑里', context: 'tooltip' })
              : chosen
                ? t({ message: `${chosen.currency} · 手工记账`, context: 'tooltip' })
                : undefined
          }
        >
          <Select
            label={t`账户`}
            width={220}
            value={accountId}
            options={[
              ...accounts.map((account) => [account.id, account.name] as const),
              [NEW_ACCOUNT, t`新建账户…`] as const,
            ]}
            onValue={(value) => patch({ account: value })}
          />
        </FormRow>
        {creating && (
          <>
            <FormRow label={t`账户名`}>
              <TextInput
                aria-label={t`账户名`}
                placeholder={t`例：币安主账户`}
                maxLength={64}
                value={draft.newName}
                onChange={(event) => patch({ newName: event.target.value })}
              />
            </FormRow>
            <FormRow label={t`账户币种`} hint={t({ message: '盈亏和余额按它算', context: 'tooltip' })}>
              <TextInput
                aria-label={t`账户币种`}
                maxLength={16}
                value={currency}
                onChange={(event) => patch({ newCurrency: event.target.value.toUpperCase() })}
              />
            </FormRow>
          </>
        )}
        <FormRow label={t`品种`} hint={t({ message: '代码.场所', context: 'tooltip' })}>
          <TextInput
            aria-label={t`品种`}
            list="kc-lt-instruments"
            placeholder={t`例：BTCUSDT-PERP.BINANCE`}
            value={draft.instrument}
            onChange={(event) => patch({ instrument: event.target.value, spec: {}, feeCurrency: null })}
          />
          <datalist id="kc-lt-instruments">
            {[...specs.keys()].map((ref) => (
              <option key={ref} value={ref} />
            ))}
          </datalist>
        </FormRow>
        <FormRow label={t`时间`} hint={t({ message: `按 ${zoneLabel(zone, openedAt)}`, context: 'tooltip' })}>
          <DateTimeInput
            label={t`成交时间`}
            seconds
            date={draftDate}
            onDate={(date) => patch({ time: `${date}T${draftTime}` })}
            time={draftTime}
            onTime={(time) => patch({ time: `${draftDate}T${time}` })}
          />
        </FormRow>
        <FormRow label={t`方向`}>
          <Segmented
            size="sm"
            label={t`方向`}
            value={draft.side}
            options={[
              ['buy', t`买入`],
              ['sell', t`卖出`],
            ]}
            onValue={(value) => patch({ side: value as 'buy' | 'sell' })}
          />
        </FormRow>
        <FormRow label={t`价格`}>
          <TextInput
            aria-label={t`价格`}
            inputMode="decimal"
            placeholder={t`成交价`}
            value={draft.price}
            onChange={(event) => patch({ price: event.target.value })}
          />
        </FormRow>
        <FormRow label={t`数量`}>
          <TextInput
            aria-label={t`数量`}
            inputMode="decimal"
            placeholder={t`成交量`}
            value={draft.qty}
            onChange={(event) => patch({ qty: event.target.value })}
          />
        </FormRow>
        <FormRow label={t`手续费`} hint={t({ message: '没有就留空', context: 'tooltip' })}>
          <TextInput
            aria-label={t`手续费`}
            inputMode="decimal"
            value={draft.fee}
            onChange={(event) => patch({ fee: event.target.value })}
          />
          <TextInput
            aria-label={t`手续费币种`}
            size="sm"
            className="kc-lt-short"
            maxLength={16}
            value={feeCurrency}
            onChange={(event) => patch({ feeCurrency: event.target.value.toUpperCase() })}
          />
        </FormRow>
        {instrument !== '' && (
          <fieldset className="kc-lt-spec">
            <legend>{t`品种规格`}</legend>
            {known ? (
              <p className="kc-lt-hint">
                {known.tickSize !== '0'
                  ? t({
                      message: `台账里已有这个品种：${i18n._(KIND_NAMES[known.kind])}，${known.base}/${known.quote}，最小价位 ${known.tickSize}。`,
                      context: 'tooltip',
                    })
                  : t({
                      message: `台账里已有这个品种：${i18n._(KIND_NAMES[known.kind])}，${known.base}/${known.quote}。`,
                      context: 'tooltip',
                    })}
              </p>
            ) : (
              <>
                <p className="kc-lt-hint">
                  {fromDirectory
                    ? t({ message: '台账里还没有这个品种，规格从品种目录预填，核对一下。', context: 'tooltip' })
                    : t({
                        message: '台账里还没有这个品种：补一份规格，盈亏才算得对（合约乘数、最小价位）。',
                        context: 'tooltip',
                      })}
                </p>
                <FormRow label={t`类型`}>
                  <Select
                    label={t`品种类型`}
                    width={220}
                    value={spec.kind}
                    options={kindOptions}
                    onValue={(value) => patchSpec({ kind: value as InstrumentKind })}
                  />
                </FormRow>
                <FormRow label={t`基础币 / 计价币`}>
                  <TextInput
                    aria-label={t`基础币`}
                    size="sm"
                    value={spec.base}
                    onChange={(event) => patchSpec({ base: event.target.value.toUpperCase() })}
                  />
                  <TextInput
                    aria-label={t`计价币`}
                    size="sm"
                    value={spec.quote}
                    onChange={(event) => patchSpec({ quote: event.target.value.toUpperCase() })}
                  />
                </FormRow>
                <FormRow
                  label={t`最小价位`}
                  hint={t({ message: '不知道留空，就不校验价位也不算跳数', context: 'tooltip' })}
                >
                  <TextInput
                    aria-label={t`最小价位`}
                    inputMode="decimal"
                    value={spec.tickSize}
                    onChange={(event) => patchSpec({ tickSize: event.target.value })}
                  />
                </FormRow>
                <FormRow
                  label={t`合约乘数`}
                  hint={t({ message: '每一个数量单位对应多少标的；币安 U 本位是 1', context: 'tooltip' })}
                >
                  <TextInput
                    aria-label={t`合约乘数`}
                    inputMode="decimal"
                    value={spec.contractSize}
                    onChange={(event) => patchSpec({ contractSize: event.target.value })}
                  />
                </FormRow>
                <FormRow label={t`数量步长`} hint={t({ message: '不知道留空，就不校验', context: 'tooltip' })}>
                  <TextInput
                    aria-label={t`数量步长`}
                    inputMode="decimal"
                    value={spec.qtyStep}
                    onChange={(event) => patchSpec({ qtyStep: event.target.value })}
                  />
                </FormRow>
              </>
            )}
          </fieldset>
        )}
        <FormMessage text={message?.text ?? null} bad={message?.bad} />
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <span className="k-spacer" />
        <Button disabled={busy} onClick={() => submit(true)}>
          {t`补录并继续`}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => submit(false)}>
          {t`补录`}
        </Button>
      </footer>
    </>
  )
}
