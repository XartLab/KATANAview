// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { parseDec, type Account, type Dec } from '@katanaview/ledger'
import { createConnectionVault, type ServerConnection } from '../../../connections/connect/connection-vault'
import { sourceIdOf } from '../../../connections/connect/connection'
import { createOkxAccountStore } from '../../../connections/connect/okx-account'
import { localService } from '../../../connections/service/local-service'
import { serviceSources } from '../../../connections/sources/service-sources'
import { textOptions } from '../../../i18n/text'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { buildFunds } from '../../ledger-tables/funds'
import { commonQuote, engineSpecIndex } from '../../kit/engine-symbol'
import { usePanelHost } from '../../kit/host'
import { ListTable } from '../../kit/table/ListTable'
import { ownerKey, ownerText } from '../../ledger-tables/attribution'
import { BOOK_SCOPES, scopeOf, type BookScope } from '../../ledger-tables/book-overview'
import { limitRows } from '../../ledger-tables/loss-limits-model'
import { strategyLots } from '../../ledger-tables/strategy-lots'
import { useBookOverview } from '../../ledger-tables/use-book-overview'
import { useRiskViews } from '../../ledger-tables/use-risk-views'
import { byKey, venueLabel } from './market-breakdown'
import {
  walletDifference,
  ledgerPnlRollup,
  allocatedNotional,
  connectionFor,
  engineWallet,
  enginePnlRollup,
  reportedPermissions,
} from './portfolio-capital'
import { sameStrategyPositions, transferSources } from './portfolio-limit-check'
import { PortfolioLimitCheck } from './PortfolioLimitCheck'
import { PortfolioFunding } from './PortfolioFunding'
import { exposureLeaves } from './portfolio-exposure'
import type { StrategyView } from './types'

const cash = (n: Dec | null | undefined) => n?.toFormat(2) ?? '—'
const money = (n: string | null | undefined) => cash(parseDec(n ?? null))
const pct = (n: number | null | undefined) => (n == null ? '—' : (100 * n).toFixed(2) + '%')

// 只读取当前连接的非敏感元数据和账户通道。未给出密钥权限时不从网关状态反推。
function AccountPermissions({ account }: { account: Account }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (s) => s.prefs.connections)
  const sources = useSyncExternalStore(serviceSources.subscribe, serviceSources.infos, serviceSources.infos)
  const [rows, setRows] = useState<ServerConnection[]>([])
  useEffect(() => {
    let active = true
    const endpoint = localService.endpoint()
    if (!endpoint) return
    void createConnectionVault(endpoint)
      .list()
      .then((result) => {
        if (active) setRows(result.ok ? result.rows : [])
      })
    return () => {
      active = false
    }
  }, [connections, sources])
  const match = connectionFor(account, connections, rows)
  if (!match) return <span>{t`未收到匹配的账户权限`}</span>
  const venues = sources.find((s) => s.id === sourceIdOf(match.connection))?.venues ?? []
  return (
    <>
      {venues.length > 0 && (
        <span>
          {t`行情覆盖`} · {venues.map((id) => venueLabel(id, id)).join(' / ')}
        </span>
      )}
      <Permissions key={match.connection.id} match={match} />
    </>
  )
}

function Permissions({ match }: { match: NonNullable<ReturnType<typeof connectionFor>> }) {
  const { t } = useLingui()
  const { connection, server } = match
  const source = sourceIdOf(connection)
  const store = useMemo(() => createOkxAccountStore(serviceSources, source, connection.id), [source, connection.id])
  const { state, live } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const permissions = reportedPermissions(match, state?.config ?? null, live)
  const capability = (v?: boolean) => (v === undefined ? t`未报告` : v ? t`已启用` : t`不可用`)
  return (
    <>
      <span>
        {t`账户通道`} · {capability(server.capabilities?.account.ok)}
      </span>
      <span>
        {t`下单通道`} · {capability(server.capabilities?.trading.ok)}
      </span>
      <span>
        {t`密钥权限`} · {permissions?.join(' / ') ?? t`未报告`}
      </span>
    </>
  )
}

export function PortfolioCapital({
  lead,
  view,
  initial,
  inspect,
}: {
  lead: ReactNode
  view: StrategyView
  initial?: Account
  inspect: (id: string) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
  const [wanted, setWanted] = useState<BookScope | undefined>(initial && scopeOf(initial))
  const [picked, setPicked] = useState(initial?.id)
  const [preview, setPreview] = useState(false)
  const [drill, setDrill] = useState<string>()
  const { input, scope, scopes, ratesOf, summaries, directory } = useBookOverview(wanted, undefined)
  const { views, codes } = useRiskViews()
  const connected = useSelector(host.execution.store, (s) => s.connected)
  const locked = useSelector(host.execution.store, (s) => s.locked)
  const leaves = exposureLeaves(input, scope)
  const accounts = input.accounts.filter((a) => a.archivedAt === null && scopeOf(a) === scope)
  const funds = buildFunds({ accounts, leaves, margins: input.margins, summaries, ratesOf })
  const selected = funds.accounts.find((row) => row.account.id === picked) ?? funds.accounts[0]
  const unit = funds.currency
  const missing = funds.accounts.filter((r) => r.value === null).length
  const stale = funds.accounts.filter((r) => r.equity.stoppedAt !== null).length
  const permission = (a: Account) => {
    const lock = views.get(a.id)?.lock
    if (!connected) return t`网关离线`
    if (locked) return t`全局暂停`
    if (a.venue?.link === 'disconnected') return t`账户断线`
    if (!host.execution.tradable(a)) return t`仅查看`
    if (host.execution.risk.status() === 'unreadable') return t`风控不可读`
    if (lock) return lock.mode === 'lock' ? t`已锁定` : t`只许减仓`
    return t`网关已接入`
  }
  const account = selected?.account
  const margin = account && input.margins.get(account.id)
  const risk = account && views.get(account.id)
  const limits = account && risk ? limitRows(risk, account) : []
  const wallet = account && engineWallet(account, view.positionAccount)
  const trading =
    account &&
    connected &&
    !locked &&
    host.execution.tradable(account) &&
    risk?.lock?.mode !== 'lock' &&
    host.execution.risk.status() !== 'unreadable'
  const split = strategyLots(input.positions, input.specs, input.ownerOf)
  const selectedLeaves = leaves.filter((l) => l.account.id === account?.id)
  const holdings = selectedLeaves.flatMap(split)
  const rollup =
    account?.external?.provider === 'engine'
      ? enginePnlRollup(account, view.positionAccount, view.instances ?? [], directory?.byRef)
      : ledgerPnlRollup(
          selectedLeaves,
          holdings.map(({ leaf, owner }) => ({ leaf, assigned: owner.kind === 'strategy' && !!owner.name })),
          margin,
        )
  const viaEngine = account?.external?.provider === 'engine'
  const reported = (v: Dec | null) => (viaEngine ? (v?.toFixed() ?? '—') : cash(v))
  const instances = (view.instances ?? []).filter((i) => i.ledgerAccountId && i.ledgerAccountId === account?.id)
  const unknown = holdings.some((x) => x.owner.kind === 'unknown' || (x.owner.kind === 'strategy' && !x.owner.name))
  const specIndex = engineSpecIndex(input.specs.values())
  const usage = byKey(holdings, (r) => ownerKey(r.owner)).map(([key, parts]) => {
    const { owner } = parts[0]
    const matches = owner.kind === 'strategy' ? instances.filter((i) => i.id === owner.name) : []
    const instance = matches.length === 1 ? matches[0] : undefined
    const limit = instance?.limits?.maxPositionNotional
    const quote = instance ? commonQuote(instance.symbols, directory?.byRef, specIndex) : null
    const currency = quote ?? account!.currency
    const exact =
      instance &&
      sameStrategyPositions(
        parts.map((p) => p.leaf),
        instance.positions,
        instance.rawQuantitySymbols,
      )
    const amount = allocatedNotional(
      parts.map((p) => p.leaf),
      input.specs,
      currency,
      limit,
    )
    return {
      key,
      name: owner.kind === 'unknown' ? t`未归属` : ownerText(owner),
      count: parts.length,
      limit,
      currency,
      amount,
      usage: !unknown && quote && exact ? amount?.usage : null,
    }
  })
  return (
    <section className="kc-asset-group kc-account-exposure" aria-label={t`资金与权限`}>
      <div className="kc-cost-chips">
        {lead}
        <Segmented
          label={t`资金账户范围`}
          size="sm"
          value={scope}
          options={textOptions(BOOK_SCOPES.filter(([id]) => scopes.includes(id)))}
          onValue={(v) => {
            if (v) {
              setWanted(v as BookScope)
              setPreview(false)
              setPicked(undefined)
            }
          }}
        />
        <Button size="sm" onClick={() => host.showPanel('riskManager')}>{t`风险管理`}</Button>
      </div>
      {!account ? (
        <div className="kc-cost-note">{t`当前范围没有在用账户`}</div>
      ) : (
        <>
          <StatStrip
            label={t`资金汇总`}
            items={[
              { id: 'equity', label: t`已报告权益` + ' · ' + unit, value: cash(funds.total.value) },
              { id: 'available', label: t`已报告可用` + ' · ' + unit, value: cash(funds.total.available) },
              { id: 'missing', label: t`权益缺失账户`, value: missing },
              { id: 'gap', label: t`可用不全账户`, value: funds.total.availableGap.length },
              { id: 'stale', label: t`快照已停账户`, value: stale },
            ]}
          />
          <ListTable
            label={t`各账户资金与网关权限`}
            rows={funds.accounts}
            rowId={(r) => r.account.id}
            columns={[
              {
                id: 'account',
                label: t`账户`,
                width: 210,
                cell: (r) => (
                  <Button size="sm" onClick={() => setPicked(r.account.id)}>
                    {codes.get(r.account.id)} · {r.account.name}
                  </Button>
                ),
              },
              { id: 'venue', label: t`场所`, width: 90, cell: (r) => venueLabel(r.venue, t`场所未知`) },
              { id: 'equity', label: t`权益` + ' · ' + unit, width: 121, align: 'end', cell: (r) => cash(r.value) },
              {
                id: 'available',
                label: t`可用` + ' · ' + unit,
                width: 121,
                align: 'end',
                cell: (r) => cash(r.available) + (r.gap && r.available ? ' *' : ''),
              },
              { id: 'gate', label: t`网关状态`, width: 111, cell: (r) => permission(r.account) },
              {
                id: 'orders',
                label: t`在途委托`,
                width: 85,
                cell: (r) => input.liveOrders.filter((o) => o.accountId === r.account.id).length,
              },
              {
                id: 'mode',
                label: t`账户模式`,
                width: 105,
                cell: (r) => (r.account.positionMode === 'hedge' ? t`双向` : t`净持仓`),
              },
              {
                id: 'time',
                label: t`最近快照`,
                width: 187,
                cell: (r) =>
                  r.equity.stoppedAt !== null
                    ? t`已停` + ' ' + formatDateTime(r.equity.stoppedAt, zone)
                    : r.at !== null
                      ? formatDateTime(r.at, zone)
                      : r.gap
                        ? t`未报告`
                        : t`本机`,
              },
            ]}
          />
          <div className="kc-cost-chips">
            <Button size="sm" onClick={() => inspect(account.id)}>
              {t`查看持仓`} · {codes.get(account.id)} · {account.name}
            </Button>
            <Button size="sm" onClick={() => setDrill(drill === account.id ? undefined : account.id)}>
              {drill === account.id ? t`收起占用明细` : t`资金占用明细`}
            </Button>
            {scope === 'sim' && (
              <Button size="sm" aria-expanded={preview} onClick={() => setPreview(!preview)}>
                {preview ? t`收起限额试算` : t`模拟限额试算`}
              </Button>
            )}
            {account.external && account.external.provider !== 'engine' && (
              <AccountPermissions key={account.id} account={account} />
            )}
            {trading && (
              <>
                <span>
                  {t`有效期`} · {host.execution.tifsOf(account).join(' / ')}
                </span>
                <span>{host.execution.canAmend(account) ? t`可原地改单` : t`不支持原地改单`}</span>
                <span>{host.execution.canAttachBrackets(account) ? t`支持附带止盈止损` : t`不支持附带止盈止损`}</span>
              </>
            )}
            {selected.gap && <span>{t`此账户可用金额未报全或缺少折算价`}</span>}
            {risk && <span>{risk.enforced ? t`网关执行限额` : t`限额仅监测`}</span>}
          </div>
          {scope === 'sim' && preview && (
            <PortfolioLimitCheck
              sources={transferSources(accounts, input.margins, view.positionAccount)}
              gate={(a) =>
                connected && !locked && host.execution.tradable(a) && host.execution.risk.status() !== 'unreadable'
              }
              accounts={accounts}
              codes={codes}
              input={input}
              directory={directory?.byRef}
              leaves={leaves}
              split={split}
              instances={view.instances ?? []}
              risk={views}
              permission={permission}
              picked={account.id}
              onPick={setPicked}
            />
          )}
          {drill === account.id && (
            <PortfolioFunding
              key={account.id}
              account={account.id}
              margin={margin}
              leaves={selectedLeaves}
              input={input}
            />
          )}
          {selected.lines.length > 0 && (
            <ListTable
              label={t`账户原币资金`}
              rows={selected.lines}
              rowId={(r) => r.currency}
              columns={[
                { id: 'currency', label: t`币种`, width: 85, cell: (r) => r.currency },
                { id: 'equity', label: t`权益`, width: 126, cell: (r) => cash(r.equity) },
                { id: 'available', label: t`可用`, width: 126, cell: (r) => cash(r.available) },
                { id: 'frozen', label: t`冻结`, width: 126, cell: (r) => cash(r.frozen) },
                { id: 'value', label: t`折算权益` + ' · ' + unit, width: 128, cell: (r) => cash(r.value) },
                { id: 'converted', label: t`折算可用` + ' · ' + unit, width: 128, cell: (r) => cash(r.availableValue) },
              ]}
            />
          )}
          {wallet?.length ? (
            <>
              <div className="kc-cost-note">{t`引擎钱包按原币列示，不并入权益合计`}</div>
              <ListTable
                label={t`引擎钱包余额`}
                rows={wallet}
                rowId={(r, i) => r.currency + String(i)}
                columns={[
                  { id: 'currency', label: t`币种`, width: 95, cell: (r) => r.currency },
                  { id: 'total', label: t`余额`, width: 160, cell: (r) => r.total },
                  { id: 'free', label: t`可用`, width: 160, cell: (r) => r.free },
                  { id: 'locked', label: t`冻结`, width: 160, cell: (r) => r.locked },
                  {
                    id: 'wallet-gap',
                    label: t`余额减可用与冻结`,
                    width: 150,
                    cell: (r) => walletDifference(r)?.toFixed() ?? '—',
                  },
                ]}
              />
            </>
          ) : null}
          {margin && (
            <StatStrip
              label={t`保证金占用`}
              items={[
                { id: 'currency', label: t`币种`, value: margin.currency },
                { id: 'spot', label: t`现货可用`, value: money(margin.spotAvailable) },
                { id: 'cross', label: t`全仓保证金`, value: money(margin.crossMargin) },
                { id: 'isolated', label: t`逐仓保证金`, value: money(margin.isolatedMargin) },
                { id: 'usage', label: t`保证金占用率`, value: margin.usage === null ? '—' : pct(Number(margin.usage)) },
                { id: 'reserved', label: t`挂单预留`, value: money(margin.reserved) },
              ]}
            />
          )}

          {rollup.length > 0 && (
            <ListTable
              label={t`持仓到账户浮盈核对`}
              rows={rollup}
              rowId={(r) => r.currency}
              columns={[
                { id: 'currency', label: t`结算币`, width: 80, cell: (r) => r.currency || t`未知` },
                {
                  id: 'report',
                  label: viaEngine ? t`引擎账户回报` : t`账户回报`,
                  width: 117,
                  cell: (r) => reported(r.account),
                },
                { id: 'held', label: t`持仓合计`, width: 113, cell: (r) => cash(r.held) },
                { id: 'assigned', label: t`策略浮盈`, width: 109, cell: (r) => reported(r.assigned) },
                { id: 'other', label: t`其他与未归属`, width: 126, cell: (r) => reported(r.other) },
                { id: 'gap', label: t`批次分摊差`, width: 110, cell: (r) => cash(r.gap) },
                { id: 'diff', label: t`账户核对差`, width: 117, cell: (r) => reported(r.difference) },
              ]}
            />
          )}
          {rollup.some((r) => r.difference === null) && (
            <div className="kc-cost-note">{t`账户和持仓的估值、币种或时间未对齐，仅列已知数额`}</div>
          )}
          {usage.length > 0 && (
            <ListTable
              label={t`持仓来源与仓位限额`}
              rows={usage}
              rowId={(r) => r.key}
              columns={[
                { id: 'owner', label: t`来源`, width: 163, cell: (r) => r.name },
                { id: 'count', label: t`持仓数`, width: 89, cell: (r) => r.count },
                { id: 'currency', label: t`计价币`, width: 89, cell: (r) => r.currency },
                { id: 'gross', label: t`已归集总敞口`, width: 130, cell: (r) => cash(r.amount?.gross) },
                { id: 'limit', label: t`仓位上限`, width: 120, cell: (r) => money(r.limit) },
                { id: 'usage', label: t`限额占用率`, width: 107, cell: (r) => pct(r.usage) },
              ]}
            />
          )}
          {unknown && <div className="kc-cost-note">{t`仍有未归属持仓，暂停汇总策略限额占用率`}</div>}
          {limits.length > 0 ? (
            <ListTable
              label={t`账户限额与处置`}
              rows={limits}
              rowId={(r) => r.key}
              columns={[
                { id: 'limit', label: t`账户限额`, width: 158, cell: (r) => r.name },
                {
                  id: 'current',
                  label: t`当前值`,
                  width: 125,
                  cell: (r) => (r.estimate && r.current ? t`估算` + ' ' : '') + (r.current ?? '—'),
                },
                { id: 'cap', label: t`限额`, width: 114, cell: (r) => r.limitText },
                { id: 'usage', label: t`已用`, width: 91, cell: (r) => pct(r.usage) },
                { id: 'status', label: t`状态`, width: 168, cell: (r) => r.stateText },
                { id: 'action', label: t`触发动作`, width: 147, cell: (r) => r.actionText },
              ]}
            />
          ) : (
            <div className="kc-cost-note">{risk ? t`未设置账户限额` : t`未收到此账户限额`}</div>
          )}
        </>
      )}
    </section>
  )
}
