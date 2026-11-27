// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import type { Account } from '@katanaview/ledger'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/TextInput'
import type { ConsoleController } from '../workspace/store'

// 「连接」窗里的「模拟盘」（#1108）：用实时行情练手的账户，加密，初始资金自己填，不用真钱。
// 没有 A 股市场（#2396，A 股不做手动交易）：升级前开的 A 股模拟账户还在列表里，标「只读」，台账与日志照看、不能再下单。
// 开账户与重置都经执行客户端发给服务里的网关（唯一入口）；结果写在这一块里，被拒的原因照服务给的写。
// 费率不在这里填：按开户时的默认（来源写在执行包 paper-defaults.ts）。

type Market = 'ashare' | 'crypto'

export function PaperAccountsPane({ controller }: { controller: ConsoleController }) {
  const { t } = useLingui()
  const { ledger, execution } = controller
  useSelector(ledger.store, (state) => state.version)
  const connected = useSelector(execution.store, (state) => state.connected)
  const accounts = (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (item) => item.source === 'paper' && item.archivedAt === null,
  )
  const [name, setName] = useState('')
  const [cash, setCash] = useState('1000000')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const marketName = (value: Market | undefined) => (value === 'crypto' ? t`加密` : t`A 股`)
  const run = (task: Promise<{ ok: boolean; message?: string }>) => {
    setBusy(true)
    void task.then((result) => setNote(result.ok ? null : (result.message ?? t`没成功`))).finally(() => setBusy(false))
  }
  return (
    <section className="kc-custom kc-paper" aria-label={t`模拟盘`}>
      <h4>{t`模拟盘`}</h4>
      <p className="k-help">{t`用实时行情练手的账户（加密），不用真钱。下单走同一套下单面板与图上交易。A 股暂不支持手动交易，没有 A 股模拟盘。`}</p>
      {accounts.length === 0 && <p className="k-help">{t`还没有模拟盘账户。`}</p>}
      {accounts.map((account) => (
        <div className="kc-paper-row" key={account.id}>
          <b>{account.name}</b>
          <small className="kc-dt-tag kc-acc-badge is-paper">{t({ message: '模拟', context: 'paper' })}</small>
          <span>{marketName(account.paper?.market)}</span>
          {account.paper?.market === 'ashare' && (
            <small
              className="kc-dt-tag"
              title={t({ message: 'A 股暂不支持手动交易：这个账户只能看', context: 'tooltip' })}
            >
              {t`只读`}
            </small>
          )}
          <span>{`${account.paper?.initialCash ?? ''} ${account.currency}`}</span>
          <Button
            size="sm"
            disabled={busy || !connected || account.paper?.market === 'ashare'}
            title={
              account.paper?.market === 'ashare'
                ? t({ message: 'A 股模拟盘账户是只读的：重置会清掉里面已有的持仓与成交', context: 'tooltip' })
                : t({ message: '撤掉挂单，清空持仓与成交，资金回到初始', context: 'tooltip' })
            }
            onClick={() => run(execution.resetPaperAccount(account.id))}
          >
            {t`重置`}
          </Button>
        </div>
      ))}
      <div className="kc-paper-form">
        <TextInput
          aria-label={t`模拟盘账户名`}
          placeholder={t`账户名`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <TextInput
          aria-label={t`初始资金`}
          inputMode="decimal"
          value={cash}
          onChange={(event) => setCash(event.target.value)}
        />
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !connected || name.trim() === '' || !(Number(cash) > 0)}
          title={connected ? undefined : t({ message: '没有连上本机服务', context: 'tooltip' })}
          onClick={() =>
            run(
              execution.openPaperAccount({
                name: name.trim(),
                market: 'crypto',
                initialCash: cash.trim(),
                currency: 'USDT',
              }),
            )
          }
        >
          {t`开模拟盘账户`}
        </Button>
      </div>
      {note && (
        <p className="k-help is-error" role="status">
          {note}
        </p>
      )}
    </section>
  )
}
