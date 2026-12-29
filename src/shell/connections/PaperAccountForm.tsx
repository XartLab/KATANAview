// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useId, useState } from 'react'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import type { ConsoleController } from '../../workspace/store'
import { ratesFrom, type FormField, type RateForm } from './paper-rates-form'
import { useGatewayTask, useMarketName, type PaperMarket } from './use-paper-accounts'
import { PaperRateFields } from './PaperRateFields'

// 「连接」窗里的模拟盘账户（#1108）：用实时行情练手，A 股或加密，初始资金自己填，不用真钱。
// 账户是连接表里的一行（PaperAccountRows，照 ATAS X：ATAS Sim 跟别的连接在同一张表），开户在「添加连接」里（PaperAccountForm）。
// 开账户、改费率与重置都经执行客户端发给服务里的网关（唯一入口）；被拒的原因照服务给的写。
// 费率（#3044，TSP P02）：开户时可以填（空着用默认，默认值与出处在执行包 paper-defaults.ts），开好以后在那一行的「设置」里改；
// 上下限照 TSP（台账包 PAPER_RATE_BOUNDS）。改了只影响之后的成交，已经记下的成交与费用不重算，表单上写明。
// 这一块在设置类的对话框里：不用下拉（KatanaUI #542：对话框里的下拉一选就关窗），市场用分段、费率用数字框。

const MARKETS = ['ashare', 'crypto'] as const

/** 开一个模拟盘账户：市场、名字、本金都有默认值，点一下就能开。 */
export function PaperAccountForm({
  controller,
  initialMarket,
  onOpened,
  onCancel,
}: {
  controller: ConsoleController
  initialMarket?: PaperMarket | undefined
  onOpened: (id: string | undefined, name: string) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const { execution } = controller
  const marketName = useMarketName()
  const connected = useSelector(execution.store, (state) => state.connected)
  const id = useId()
  const [name, setName] = useState(t`练习`)
  const [market, setMarket] = useState<PaperMarket>(initialMarket ?? 'ashare')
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
          <PaperRateFields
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
