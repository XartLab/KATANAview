// SPDX-License-Identifier: AGPL-3.0-only
import { Button as KatanaButton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { formatMoneyAmount, type Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import type { ConsoleController } from '../../workspace/store'
import { PAPER, ProviderMark } from './ProviderMark'
import { rateForm, ratesFrom, type FormField, type RateForm } from './paper-rates-form'
import { useGatewayTask, useMarketName } from './use-paper-accounts'
import { PaperRateFields } from './PaperRateFields'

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
      <li className="kc-conn-row" key={account.id} aria-label={account.name}>
        <div className="kc-conn-cells">
          <ProviderMark provider={PAPER} size={32} />
          <span className="kc-conn-name">
            <b title={account.name}>{account.name}</b>
            <small>
              {t`本机模拟`} · {marketName(account.paper?.market)}
            </small>
          </span>
          <span className="kc-conn-equity">{cash}</span>
          <span className="kc-conn-state" data-tone={connected ? 'ok' : 'off'}>
            {connected ? t`已连接` : t`本机服务没连上`}
          </span>
          <span className="kc-conn-act" />
          <KatanaButton
            variant="icon"
            size="icon"
            className="k-icon-btn"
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
            <MoreHorizontal />
          </KatanaButton>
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
            <PaperRateFields
              market={account.paper?.market ?? 'ashare'}
              form={editing.form}
              currency={account.currency}
              bad={editing.bad}
              onForm={(form) => setEditing({ ...editing, form, bad: null })}
            />
            <p className="kc-paper-rates-note">{t`只影响之后的成交，不重算已记的`}</p>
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
        : t`挂单/吃单：现货万 ${rates.spotMaker} / 万 ${rates.spotTaker}，永续万 ${rates.perpMaker} / 万 ${rates.perpTaker}，滑点${rates.slippageBps} bp`}
    </span>
  )
}
