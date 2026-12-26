// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { LimitUpSettings } from '@katanaview/market/wire/limit-up'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import type { Act } from './LimitUpBody'
import { cashText } from './limit-up-model'

/** 下到哪个模拟账户、一天最多下多少；两样都设了才写草稿。 */
export function SettingsLine({
  settings,
  usedToday,
  act,
  ctx,
}: {
  settings: LimitUpSettings
  usedToday: string
  act: Act
  ctx: PanelContext
}) {
  const { t } = useLingui()
  const { limitUp } = usePanelHost().execution
  const accounts = useLedgerRead(readAccounts).filter(
    (item) => item.source === 'paper' && item.paper?.market === 'ashare' && item.archivedAt === null,
  )
  const [account, setAccount] = useState(settings.account)
  const [dayCash, setDayCash] = useState(settings.dayCash ?? '')
  const cash = dayCash.trim().replaceAll(',', '')
  const valid = cash === '' || (/^\d{1,12}(\.\d{1,2})?$/.test(cash) && Number(cash) > 0)
  const dirty = account !== settings.account || cash !== (settings.dayCash ?? '')
  const used = cashText(usedToday)
  return (
    <section className="kc-lu-block" aria-label={t`账户与总额`}>
      <h3>{t`账户与总额`}</h3>
      {accounts.length === 0 ? (
        <div className="kc-lu-line">
          <span className="kc-lu-dim">{t`还没有 A 股模拟账户，先在「连接」里开一个。`}</span>
          <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections', page: 'connections' })}>
            {t`去开模拟账户`}
          </Button>
        </div>
      ) : (
        <div className="kc-lu-line">
          <Select
            label={t`下到哪个模拟账户`}
            placeholder={t`选一个模拟账户`}
            value={account}
            width={180}
            options={accounts.map((item) => [item.id, item.name] as const)}
            onValue={setAccount}
          />
          <span>{t`一天最多下`}</span>
          <TextInput
            aria-label={t`一天最多下（元）`}
            aria-invalid={!valid || undefined}
            value={dayCash}
            placeholder={t`必填`}
            style={{ width: 120 }}
            onChange={(event) => setDayCash(event.currentTarget.value)}
          />
          <span>{t`元`}</span>
          <Button
            size="sm"
            disabled={!dirty || !valid}
            onClick={() => void act(limitUp.saveSettings({ account, dayCash: cash === '' ? null : cash }))}
          >
            {t`存下`}
          </Button>
          <span className="kc-lu-dim">{t`今天已下 ${used} 元，撤掉的也算`}</span>
        </div>
      )}
    </section>
  )
}
