import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import type { Account, InstrumentKind, InstrumentSpec } from '../../ledger/types'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { NEW_ACCOUNT, planExecution, runExecution, toDateTimeInput, type ExecutionForm } from './journal-view'

// 补录一笔成交（照 ATAS X 的 New execution，#232 实测与对齐表 8.29：Account、Instrument、Time、Direction、Price、Volume）。
// 独立的对话框：只靠面板的 ctx（取默认的账户与品种）和宿主的台账，哪个面板都能打开它（面板的 spec.dialogs 里登记一个名字）。
// 台账里没有的账户可以现建（名字与币种），没有的品种填规格（种类、基础币、计价币、最小价位、合约乘数、数量步长）；
// 手续费可以不填。提交走 ledgerAction：trade.add（必要时先 account.create、instrument.upsert），台账的校验（价位、步长、未来时间）
// 不过时把原因写在窗里。

const KIND_NAMES: readonly (readonly [InstrumentKind, string])[] = [
  ['spot', '现货'],
  ['linear', '正向合约（USDT 本位）'],
  ['inverse', '反向合约（币本位）'],
  ['stock', '股票'],
  ['future', '期货'],
]
const SIDES = [
  ['buy', '买入'],
  ['sell', '卖出'],
] as const

function initialForm(
  accounts: readonly Account[],
  defaults: { account: string; instrument: string },
  time: number,
): ExecutionForm {
  const account =
    accounts.find((a) => a.id === defaults.account && a.archivedAt === null) ??
    accounts.find((a) => a.archivedAt === null)
  return {
    account: account?.id ?? NEW_ACCOUNT,
    newAccountName: '',
    newAccountCurrency: 'USDT',
    instrument: defaults.instrument,
    kind: 'linear',
    base: '',
    quote: 'USDT',
    tickSize: '',
    contractSize: '',
    qtyStep: '',
    time: toDateTimeInput(time),
    side: 'buy',
    price: '',
    qty: '',
    fee: '',
    feeCurrency: account?.currency ?? 'USDT',
    note: '',
  }
}

export function ExecutionDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const host = usePanelHost()
  const version = useSelector(host.ledger.store, (state) => state.version)
  const accounts = useMemo(
    () => host.ledger.queryAll({ kind: 'accounts' }) as Account[],
    // 台账变了（version）才重新读
    // oxlint-disable-next-line react/exhaustive-deps
    [host.ledger, version],
  )
  const instruments = useMemo(
    () => host.ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[],
    // oxlint-disable-next-line react/exhaustive-deps
    [host.ledger, version],
  )
  const [form, setForm] = useState(() =>
    initialForm(
      accounts,
      { account: String(ctx.settings.account ?? ''), instrument: String(ctx.settings.instrument ?? '') },
      Date.now(),
    ),
  )
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const known = useMemo(
    () => ({
      accountIds: new Set(accounts.map((a) => a.id)),
      instruments: new Map(instruments.map((i) => [i.ref, i])),
    }),
    [accounts, instruments],
  )
  const patch = (next: Partial<ExecutionForm>) => {
    setForm((current) => ({ ...current, ...next }))
    setError(null)
    setSaved(null)
  }
  const knownInstrument = known.instruments.has(form.instrument.trim())
  const submit = (keepOpen: boolean) => {
    const planned = planExecution(form, known)
    if (!planned.ok) {
      setError(planned.message)
      return
    }
    const { result, created } = runExecution(planned.plan, (action) => host.ledgerAction(action, 'ui'))
    // 这一趟新建了账户：不管后面成没成，表单改成选它，重试不会再建一个
    if (created) setForm((current) => ({ ...current, account: created }))
    if (!result.ok) {
      setError(result.message)
      return
    }
    if (!keepOpen) {
      onClose()
      return
    }
    // 连着录：账户、品种、方向、时间留着，价格和数量清掉；新建的账户这时已经在台账里，改成选它
    setSaved(result.message ?? '已添加')
    setForm((current) => ({ ...current, price: '', qty: '', fee: '', note: '' }))
  }
  const accountOptions: (readonly [string, string])[] = [
    ...accounts.filter((a) => a.archivedAt === null).map((a) => [a.id, `${a.name}（${a.currency}）`] as const),
    [NEW_ACCOUNT, '新建账户…'],
  ]
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="补录成交"
      description="手工补录一笔已经发生的成交：账户、品种、时间、方向、价格、数量。"
      width={520}
      footer={
        <>
          {saved && (
            <span className="kc-jr-saved" role="status">
              {saved}
            </span>
          )}
          <span className="k-spacer" />
          <Button onClick={onClose}>取消</Button>
          <Button onClick={() => submit(true)}>添加并继续</Button>
          <Button variant="primary" onClick={() => submit(false)}>
            添加
          </Button>
        </>
      }
    >
      <form
        className="k-dlg-body kc-jr-form"
        onSubmit={(event) => {
          event.preventDefault()
          submit(false)
        }}
      >
        <label>
          <span>账户</span>
          <Select
            label="账户"
            value={form.account}
            options={accountOptions}
            onValue={(account) => patch({ account })}
          />
        </label>
        {form.account === NEW_ACCOUNT && (
          <div className="kc-jr-form-pair">
            <label>
              <span>账户名</span>
              <TextInput
                aria-label="新账户名"
                maxLength={64}
                value={form.newAccountName}
                onChange={(event) => patch({ newAccountName: event.target.value })}
              />
            </label>
            <label>
              <span>币种</span>
              <TextInput
                aria-label="新账户币种"
                maxLength={16}
                value={form.newAccountCurrency}
                onChange={(event) => patch({ newAccountCurrency: event.target.value, feeCurrency: event.target.value })}
              />
            </label>
          </div>
        )}
        <label>
          <span>品种</span>
          <TextInput
            aria-label="品种"
            list="kc-jr-instruments"
            placeholder="BTCUSDT.P@binance"
            value={form.instrument}
            onChange={(event) => patch({ instrument: event.target.value })}
          />
          <datalist id="kc-jr-instruments">
            {instruments.map((spec) => (
              <option key={spec.ref} value={spec.ref} />
            ))}
          </datalist>
        </label>
        {form.instrument.trim() !== '' && !knownInstrument && (
          <fieldset className="kc-jr-spec">
            <legend>台账里还没有这个品种，填它的规格</legend>
            <label>
              <span>种类</span>
              <Select
                label="品种种类"
                value={form.kind}
                options={KIND_NAMES}
                onValue={(kind) => patch({ kind: KIND_NAMES.find(([id]) => id === kind)?.[0] ?? 'linear' })}
              />
            </label>
            <div className="kc-jr-form-pair">
              <label>
                <span>基础币 / 标的</span>
                <TextInput
                  aria-label="基础币"
                  value={form.base}
                  onChange={(event) => patch({ base: event.target.value })}
                />
              </label>
              <label>
                <span>计价币</span>
                <TextInput
                  aria-label="计价币"
                  value={form.quote}
                  onChange={(event) => patch({ quote: event.target.value })}
                />
              </label>
            </div>
            <div className="kc-jr-form-triple">
              <label>
                <span>最小价位</span>
                <TextInput
                  aria-label="最小价位"
                  inputMode="decimal"
                  placeholder="0 = 不知道"
                  value={form.tickSize}
                  onChange={(event) => patch({ tickSize: event.target.value })}
                />
              </label>
              <label>
                <span>合约乘数</span>
                <TextInput
                  aria-label="合约乘数"
                  inputMode="decimal"
                  placeholder="1"
                  value={form.contractSize}
                  onChange={(event) => patch({ contractSize: event.target.value })}
                />
              </label>
              <label>
                <span>数量步长</span>
                <TextInput
                  aria-label="数量步长"
                  inputMode="decimal"
                  placeholder="0 = 不校验"
                  value={form.qtyStep}
                  onChange={(event) => patch({ qtyStep: event.target.value })}
                />
              </label>
            </div>
          </fieldset>
        )}
        <div className="kc-jr-form-pair">
          <label>
            <span>时间（本地）</span>
            <TextInput
              aria-label="时间"
              type="datetime-local"
              step={1}
              value={form.time}
              onChange={(event) => patch({ time: event.target.value })}
            />
          </label>
          <div className="kc-jr-field">
            <span>方向</span>
            <Segmented
              label="方向"
              value={form.side}
              options={SIDES}
              onValue={(side) => patch({ side: side === 'sell' ? 'sell' : 'buy' })}
            />
          </div>
        </div>
        <div className="kc-jr-form-pair">
          <label>
            <span>价格</span>
            <TextInput
              aria-label="价格"
              inputMode="decimal"
              value={form.price}
              onChange={(event) => patch({ price: event.target.value })}
            />
          </label>
          <label>
            <span>数量</span>
            <TextInput
              aria-label="数量"
              inputMode="decimal"
              value={form.qty}
              onChange={(event) => patch({ qty: event.target.value })}
            />
          </label>
        </div>
        <div className="kc-jr-form-pair">
          <label>
            <span>手续费（可不填）</span>
            <TextInput
              aria-label="手续费"
              inputMode="decimal"
              value={form.fee}
              onChange={(event) => patch({ fee: event.target.value })}
            />
          </label>
          <label>
            <span>手续费币种</span>
            <TextInput
              aria-label="手续费币种"
              maxLength={16}
              value={form.feeCurrency}
              onChange={(event) => patch({ feeCurrency: event.target.value })}
            />
          </label>
        </div>
        <label>
          <span>备注</span>
          <TextInput
            aria-label="备注"
            maxLength={500}
            value={form.note}
            onChange={(event) => patch({ note: event.target.value })}
          />
        </label>
        {error && (
          <p className="kc-jr-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="kc-visually-hidden" tabIndex={-1} aria-hidden="true">
          添加
        </button>
      </form>
    </ConsoleDialog>
  )
}
