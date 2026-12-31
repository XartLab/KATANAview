// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useState, type ReactNode } from 'react'
import type { Account, Ledger } from '@katanaview/ledger'
import { Tag } from '@katana-ui/react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { TableDensityContext } from '../../analysis/adapters/density'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { DataTable } from '../kit/table/DataTable'
import { useShortPanel } from '../kit/use-short-panel'
import type { PanelContext } from '../kit/types'
import { AccountBadge } from '../ledger-tables/AccountBadge'
import { LedgerFrame } from '../ledger-tables/LedgerFrame'
import { NoAccounts } from '../ledger-tables/NoAccounts'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { accountColumns } from './accounts-columns'
import { AccountPanel } from './AccountPanel'
import { FundsView } from './FundsView'
import { FillCheckLine } from '../ledger-tables/FillCheckLine'
import { latestCheck } from '../ledger-tables/fill-check'
import { useAccountData } from './use-account-data'
import '../../styles/ledger-accounts.css'

export function AccountsBody({
  ctx,
  journal,
  risk,
  book,
}: {
  ctx: PanelContext
  journal?: (accountId: string) => ReactNode
  risk?: (accountId: string) => ReactNode
  /** 「全部账户」：跨账户的仓位簿，切换账户和「账户表」放进它的头部 */
  book?: (picker: ReactNode, tableButton: ReactNode) => ReactNode
}) {
  const { t } = useLingui()
  // 矮面板（默认布局里图表下面约 230px）：表用最紧的一档行高，说明行收窄；样式的容器查询同一条界线
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const short = useShortPanel(panel)
  const privacy = ctx.settings.privacy === true
  const list = ctx.settings.accountList === true
  const { account, accounts, rows, details, fills, engine, follow } = useAccountData(
    ctx.settings.account,
    list,
    privacy,
  )
  const all = !list && book !== undefined && ctx.settings.allAccounts === true
  const showList = (value: boolean) => ctx.dispatch({ type: 'set', key: 'accountList', value })
  const names = new Set(accounts.map((item) => item.name))
  // Radix 的空串代表未选择。跟随项只清除本面板的固定账户，不能切换交易目标。
  const nameOf = (item: Account) => (names.size === accounts.length ? item.name : `${item.name} · ${item.id}`)
  const options: [string, string][] = accounts.map((item) => ['id:' + item.id, nameOf(item)])
  if (follow) options.unshift(['follow', t`${nameOf(follow)} · 跟随交易账户`])
  if (book && accounts.length > 0) options.unshift(['all', t`全部账户`])
  const pick = (value: string) => {
    if ((value === 'all') !== all) ctx.dispatch({ type: 'set', key: 'allAccounts', value: value === 'all' })
    if (value !== 'all')
      ctx.dispatch({ type: 'set', key: 'account', value: value === 'follow' ? '' : value.slice('id:'.length) })
  }
  const expanded = ctx.settings.equityExpanded === true
  const assets = ctx.settings.accountTab === 'assets'
  const picker = (
    <Select
      label={t`切换账户`}
      placeholder={t`选择账户`}
      value={all ? 'all' : !ctx.settings.account && follow ? 'follow' : account ? 'id:' + account.id : null}
      options={options}
      onValue={pick}
    />
  )
  const tableButton = <Button size="sm" onClick={() => showList(true)}>{t`账户表`}</Button>
  // 「全部账户」下的两个看法：仓位和资金；跟单个账户的「资产」页共用一个设置，切账户时停在同一页
  const allLead = (
    <>
      {picker}
      <Segmented
        size="sm"
        label={t`全部账户看什么`}
        value={assets ? 'assets' : 'positions'}
        options={[
          ['positions', t`仓位`],
          ['assets', t`资产`],
        ]}
        onValue={(value) => ctx.dispatch({ type: 'set', key: 'accountTab', value })}
      />
    </>
  )
  const controls = (
    <>
      {picker}
      {!all && account && (
        <AccountBadge source={account.source} stale={account.venue?.link === 'disconnected'} always />
      )}
      {!all && (expanded || assets) && details?.estimated && <Tag>{t`保证金估算`}</Tag>}
      {!all && details && !assets && (
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={expanded}
          aria-label={expanded ? t`收起账户权益` : t`展开账户权益`}
          onClick={() => ctx.dispatch({ type: 'set', key: 'equityExpanded', value: !expanded })}
        >
          {t`权益`}
          {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        </Button>
      )}
      {tableButton}
    </>
  )
  const venues = useSelector(usePanelHost().execution.store, (state) => state.venues)
  const accountId = all ? undefined : account?.id
  const check = useLedgerRead(
    useCallback((ledger: Ledger) => (accountId ? latestCheck(ledger, accountId) : null), [accountId]),
  )
  // 核对那一行已经说了双向持仓不核对，就不再重复一行
  const hedged = !all && account?.venue?.hedge && !(details && check) ? [account] : []
  const warnings = list ? rows.filter((row) => row.hedge && !row.archived) : hedged
  return (
    <LedgerFrame
      ctx={ctx}
      notes={
        <>
          {venues.map(
            ({ id, source, reason }) =>
              reason &&
              (list || all ? accounts.some((a) => a.source === source) : account?.source === source) && (
                <p key={id} className="kc-lt-note is-warn" role="status">
                  {reason}
                </p>
              ),
          )}
          {warnings.map((row) => (
            <p key={row.id} className="kc-lt-note" role="status">
              {t`${row.name}：对冲持仓模式暂不对账，持仓以交易所为准`}
            </p>
          ))}
        </>
      }
    >
      {!account && rows.length === 0 ? (
        <NoAccounts ctx={ctx} />
      ) : list || accounts.length === 0 ? (
        <>
          <div className="kc-account-switch">
            {accounts.length > 0 && <Button size="sm" onClick={() => showList(false)}>{t`账户明细`}</Button>}
            <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}>
              {t`连接交易账户`}
            </Button>
          </div>
          <DataTable
            ctx={ctx}
            columns={accountColumns}
            rows={rows}
            rowId={(row) => row.id}
            label={t`账户表`}
            exportName="accounts"
            rowClass={(row) => (row.archived ? 'is-ended' : undefined)}
            panelMenu={() => blankEntries(ctx)}
          />
        </>
      ) : all ? (
        privacy ? (
          <>
            <div className="kc-account-switch">{controls}</div>
            <p role="status" className="k-pos-empty">
              {t`隐私模式`} · ••••
            </p>
          </>
        ) : assets ? (
          <FundsView ctx={ctx} lead={allLead} tail={tableButton} />
        ) : (
          book?.(allLead, tableButton)
        )
      ) : (
        <TableDensityContext value={short ? 'compact' : 'default'}>
          <div className="kc-account-panel" ref={setPanel}>
            {!details && <div className="kc-account-switch">{controls}</div>}
            {details && check && <FillCheckLine ctx={ctx} run={check} />}
            {!!account?.venue?.mismatch.length && (
              <p className="kc-lt-note is-warn" role="status">{t`持仓与交易所不符，以交易所为准`}</p>
            )}
            {!account ? (
              <p role="status" className="k-pos-empty">
                {ctx.settings.account ? t`所选账户暂不可用，请切换账户` : t`请选择要查看的账户`}
              </p>
            ) : details ? (
              <AccountPanel
                engine={engine}
                key={account.id}
                account={account}
                controls={controls}
                ctx={ctx}
                details={details}
                fills={fills}
                journal={journal && (() => journal(account.id))}
                risk={risk && (() => risk(account.id))}
              />
            ) : (
              <p role="status" className="k-pos-empty">
                {t`隐私模式`} · ••••
              </p>
            )}
          </div>
        </TableDensityContext>
      )}
    </LedgerFrame>
  )
}
