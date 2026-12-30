// SPDX-License-Identifier: AGPL-3.0-only
import { isDirectExchange } from '@katanaview/ledger'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@katana-ui/react'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { dec, formatAmount, type Account, type Ledger, type Order, type ReconcileRun } from '@katanaview/ledger'
import type { ExchangeUnreadPart } from '@katanaview/market/wire/trading'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useSyncExternalStore } from 'react'
import { useAccountNamesVersion } from '../../connections/connect/account-names'
import type { ExecutionClient } from '../../execution/client'
import {
  enginePhase,
  estop,
  estopAccounts,
  openItems,
  type EstopAccount,
  type EstopHolding,
  type EstopLive,
  type EstopRecord,
  type EstopRow,
  type OrderFate,
} from '../../execution/estop'
import { formatDateTime, formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { useNow } from '../../ui/use-now'
import {
  instrumentCode,
  ORDER_STATE_NAMES,
  ORDER_TYPE_NAMES,
  readAccounts,
  readPositions,
  SIDE_NAMES,
} from '../ledger-tables/ledger-view'
import './estop.css'

// 最近一次急停的结果（顶栏和监控面板摆的是同一个组件、同一份记录）。照 QuantConnect 的做法：停止与清仓分开，这里不放平仓按钮。
// 三行写做到哪一步，下面按账户逐单列；没收到回复的一律写「未确认」，并写去哪核查。

export type EstopPlace = 'runCenter' | 'orders' | 'positions'
type Tone = 'ok' | 'warn' | 'bad' | 'none'
type Open = ((place: EstopPlace) => void) | undefined

/** 急停会做什么、不会做什么（顶栏按钮旁和结果底下共用）。 */
export function EstopScope() {
  const { t } = useLingui()
  return (
    <dl className="kc-estop-scope">
      <dt>{t`会做`}</dt>
      <dd>{t`锁上交易（只许减仓）、暂停策略实例并停引擎、撤掉所有账户里会开仓、加仓的挂单`}</dd>
      <dt>{t`不会做`}</dt>
      <dd>{t`不平仓；止损、止盈、只减仓的单，和看不准是不是在护仓位的条件单都不撤、不改数量。仓位要另外去平`}</dd>
      <dt>{t`之后`}</dt>
      <dd>{t`解锁不会自动恢复策略，要到运行中心逐个恢复`}</dd>
    </dl>
  )
}

export function EstopReport({
  execution,
  ledger,
  onOpen,
}: {
  execution: ExecutionClient
  ledger: Ledger
  /** 打开核查用的面板；不给就只写去哪。 */
  onOpen?: (place: EstopPlace) => void
}) {
  const record = useSyncExternalStore(estop.subscribe, estop.get, estop.get)
  return record && <Report record={record} execution={execution} ledger={ledger} onOpen={onOpen} />
}

/** 台账现在的样子；服务断着或镜像没同步完是 null。 */
export function useEstopAccounts(record: EstopRecord | null, execution: ExecutionClient, ledger: Ledger) {
  const version = useSelector(ledger.store, (state) => state.version)
  const synced = useSelector(execution.store, (state) => state.connected && state.ledgerSynced)
  const result = record?.result ?? null
  return useMemo(() => {
    if (!result) return []
    let live: EstopLive | null = null
    if (synced) {
      const runs = ledger.queryAll({ kind: 'reconcileRuns' }) as ReconcileRun[]
      const unread = (account: string) =>
        runs
          .filter((run) => run.accountId === account && run.layer === 'trades')
          .at(-1)
          ?.gaps?.some((gap) => gap.kind === 'unread')
      const accounts = (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
        (account) =>
          isDirectExchange(account?.external?.provider) && (account.venue?.link !== 'connected' || unread(account.id)),
      )
      live = {
        orders: ledger.queryAll({ kind: 'orders' }) as Order[],
        positions: readPositions(ledger),
        behind: new Set(accounts.map((account) => account.id)),
      }
    }
    return estopAccounts(result, live)
    // 台账是可变对象，读的输入是它的版本号
    // oxlint-disable-next-line react/exhaustive-deps
  }, [result, ledger, version, synced])
}

function Report({
  record,
  execution,
  ledger,
  onOpen,
}: {
  record: EstopRecord
  execution: ExecutionClient
  ledger: Ledger
  onOpen: Open
}) {
  const { t } = useLingui()
  useDisplayZone()
  useAccountNamesVersion()
  const accounts = useEstopAccounts(record, execution, ledger)
  const names = new Map(readAccounts(ledger).map((account) => [account.id, account.name]))
  const { result } = record
  const done = record.outcome === 'done'
  return (
    <section className="kc-estop-report" aria-label={t`急停结果`}>
      <Headline record={record} accounts={accounts} />
      <Steps record={record} accounts={accounts} execution={execution} onOpen={onOpen} />
      {!done && record.outcome !== 'waiting' && <WhereToCheck onOpen={onOpen} />}
      {result && !done && (
        <p className="kc-estop-old">{t`下面是上一次急停（${formatDateTime(result.at)}）的清单，不是这一次的。`}</p>
      )}
      {result &&
        (accounts.length === 0 ? (
          <p className="kc-estop-note">{t`急停时，本机台账里的账户没有挂单，也没有仓位。`}</p>
        ) : (
          accounts.map((group) => (
            <AccountGroup
              key={`${group.account}|${done}`}
              group={group}
              name={names.get(group.account) ?? group.account}
              open={done}
            />
          ))
        ))}
      {result && result.positions.length > 0 && (
        <p className="kc-estop-note">
          {t`急停不会平仓。要平，到仓位表核对方向、数量和价格再下单。`}{' '}
          {onOpen && (
            <Button size="sm" variant="link" onClick={() => onOpen('positions')}>
              {t`打开仓位表`}
            </Button>
          )}
        </p>
      )}
      <p className="kc-estop-note">{t`清单来自本机台账。引擎自己挂的单、在别处下的单，以引擎和交易所为准。`}</p>
      <EstopScope />
    </section>
  )
}

function Headline({ record, accounts }: { record: EstopRecord; accounts: readonly EstopAccount[] }) {
  const { t } = useLingui()
  const open = openItems(record, accounts)
  const asked = formatDateTime(record.askedAt)
  if (record.outcome === 'waiting') return <Waiting askedAt={record.askedAt} />
  if (record.outcome === 'refused')
    return (
      <p className="kc-estop-head" data-tone="bad" role="alert">
        <strong>{t`急停没有执行`}</strong>
        <span>
          {asked} · {record.code === 'venue' ? t`没有发到本机服务，什么都没停` : record.reason}
        </span>
      </p>
    )
  if (open === null)
    return (
      <p className="kc-estop-head" data-tone="bad" role="alert">
        <strong>{t`未确认：没收到急停的结果`}</strong>
        <span>
          {asked} ·{' '}
          {record.code === 'ledger'
            ? t`本机服务执行到一半出错，做到哪一步不知道`
            : t`可能执行了，也可能没有。先去核查，也可以再按一次`}
        </span>
      </p>
    )
  const kept = accounts.reduce((sum, group) => sum + group.rows.filter((row) => row.fate === 'kept').length, 0)
  const holding = accounts.reduce((sum, group) => sum + group.positions.length, 0)
  const naked = accounts.reduce((sum, group) => sum + group.positions.filter((item) => item.naked).length, 0)
  const reversible = accounts.reduce((sum, group) => sum + group.reversible, 0)
  const bad = open > 0 || naked > 0 || reversible > 0
  return (
    <p className="kc-estop-head" data-tone={bad ? 'bad' : 'ok'} role={bad ? 'alert' : 'status'}>
      {naked > 0 && <strong>{t`${naked} 个仓位没有止损`}</strong>}
      {reversible > 0 && <strong>{t`留着的单里有 ${reversible} 张触发后可能反向开仓或加仓`}</strong>}
      <strong>{open > 0 ? t`急停已执行，还有 ${open} 项没确认` : t`急停已执行，该撤的单都撤了`}</strong>
      <span>
        {formatDateTime(record.result?.at ?? record.askedAt)}
        {holding + kept > 0 && <> · {t`还留着 ${holding} 个仓位、${kept} 张没撤的单`}</>}
      </span>
    </p>
  )
}

/** 等回复的时候就写未确认，不设「等多久才算没收到」的线：等了几秒照实写。 */
function Waiting({ askedAt }: { askedAt: number }) {
  const { t } = useLingui()
  const seconds = Math.max(0, Math.floor((useNow(1000) - askedAt) / 1000))
  return (
    <p className="kc-estop-head" data-tone="warn" role="status">
      <strong>{t`急停已发出，等本机服务回复`}</strong>
      <span>{t`已等 ${seconds} 秒；收到之前都算未确认`}</span>
    </p>
  )
}

function Steps({
  record,
  accounts,
  execution,
  onOpen,
}: {
  record: EstopRecord
  accounts: readonly EstopAccount[]
  execution: ExecutionClient
  onOpen: Open
}) {
  const { t } = useLingui()
  const connected = useSelector(execution.store, (state) => state.connected)
  const locked = useSelector(execution.store, (state) => state.locked)
  const { result, receipt } = record
  const refused = record.outcome === 'refused'
  const unknown = refused ? t`没有执行` : t`未确认`
  const tone: Tone = refused ? 'bad' : 'warn'
  // 等回复的时候链路可能已经僵住，读到的锁是旧的：不拿它当现在
  const now = connected && record.outcome !== 'waiting'
  if (record.outcome !== 'done' || !result)
    return (
      <ul className="kc-estop-steps" aria-label={t`急停做到哪一步`}>
        <Step tone={now && locked ? 'ok' : tone} name={t`交易锁`}>
          {now ? (locked ? t`现在是锁着的` : t`${unknown}；现在没锁`) : unknown}
        </Step>
        <Step tone={tone} name={t`策略与引擎`}>
          {unknown}
        </Step>
        <Step tone={tone} name={t`逐单撤单`}>
          {unknown}
        </Step>
      </ul>
    )
  const engine = enginePhase(record)
  const running = receipt?.running.join(', ') ?? ''
  const engineReason = {
    unconfirmed: t`未确认`,
    none: t`本机服务没接策略引擎，没有发停止请求。另外在跑的引擎要单独去停`,
    waiting: t`已请求暂停实例并停引擎，未确认：还没收到引擎回执`,
    failed: (receipt?.message ?? '').startsWith('not connected')
      ? t`未确认停止：引擎没开或没连上，停止请求没送到`
      : /^no .* acknowledgement/.test(receipt?.message ?? '')
        ? t`未确认停止：引擎没有回执`
        : t`未确认停止：${receipt?.message ?? ''}`,
    acked: t`未确认停止：引擎收到了停止请求，还没看到它停下`,
    stopped: receipt?.stoppedAt ? t`引擎已停，没有实例在交易，${formatTime(receipt.stoppedAt)}` : '',
  }[engine]
  const engineText = engine !== 'stopped' && running ? t`${engineReason}。还在跑的实例：${running}` : engineReason
  const count = (fate: OrderFate) =>
    accounts.reduce((sum, group) => sum + group.rows.filter((row) => row.fate === fate).length, 0)
  const closing = accounts.reduce(
    (sum, group) => sum + group.rows.filter((row) => row.fate === 'canceled' && row.order.closing).length,
    0,
  )
  const partNames: Record<ExchangeUnreadPart, string> = {
    orders: t`普通挂单`,
    'conditional,oco': t`止盈止损和 OCO`,
    trigger: t`计划委托`,
    move_order_stop: t`移动止损`,
    iceberg: t`冰山委托`,
    smart_iceberg: t`智能冰山委托`,
    twap: t`时间加权委托`,
    chase: t`追逐限价委托`,
    positions: t`仓位`,
    spot_orders: t`现货挂单`,
    perp_orders: t`合约挂单`,
    perp_algos: t`合约条件单`,
  }
  const unread = (result.exchangeUnread ?? []).map((part) => partNames[part]).join(t`、`)
  const parts = [
    [count('failed'), t`撤失败 ${count('failed')}`],
    [count('pending'), t`待确认 ${count('pending')}`],
    [count('rejected'), t`被拒 ${count('rejected')}`],
    [count('filled'), t`撤前已成交 ${count('filled')}`],
    [count('canceled'), t`已撤 ${count('canceled')}`],
    [count('kept'), t`留着没撤 ${count('kept')}`],
  ].flatMap(([size, text]) => (size ? [text] : []))
  return (
    <ul className="kc-estop-steps" aria-label={t`急停做到哪一步`}>
      <Step tone={!connected ? 'none' : locked ? 'ok' : 'warn'} name={t`交易锁`}>
        {connected && !locked
          ? t`急停时锁上了，后来已解锁`
          : result.alreadyLocked
            ? t`急停前就锁着`
            : t`已锁上，只许减仓`}
      </Step>
      <Step
        tone={engine === 'stopped' ? 'ok' : engine === 'none' ? 'none' : 'bad'}
        name={t`策略与引擎`}
        action={
          onOpen &&
          engine !== 'none' &&
          engine !== 'stopped' && <Button size="sm" onClick={() => onOpen('runCenter')}>{t`去运行中心核查`}</Button>
        }
      >
        {engineText}
      </Step>
      <Step
        tone={count('failed') > 0 ? 'bad' : count('pending') > 0 ? 'warn' : 'ok'}
        name={t`逐单撤单`}
        action={
          onOpen &&
          count('failed') + count('pending') > 0 && (
            <Button size="sm" onClick={() => onOpen('orders')}>{t`去订单表核查`}</Button>
          )
        }
      >
        {parts.length > 0 ? parts.join(' · ') : t`没有挂单`}
      </Step>
      {closing > 0 && (
        <Step tone="warn" name={t`平仓方向的单`}>
          {t`${plural(closing, { one: '撤掉的单里有 # 张和仓位方向相反、没勾只减仓：当止盈挂的话，现在没有了', other: '撤掉的单里有 # 张和仓位方向相反、没勾只减仓：当止盈挂的话，现在没有了' })}`}
        </Step>
      )}
      {result.exchangeUnconfirmed && (
        <Step tone="bad" name={t`交易所核对`}>
          {unread ? t`没能从交易所确认：${unread}没读到，请到交易所看` : t`没能从交易所确认，请到交易所看`}
        </Step>
      )}
    </ul>
  )
}

function Step({
  tone,
  name,
  action,
  children,
}: {
  tone: Tone
  name: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <li data-tone={tone}>
      <span className="kc-estop-step-name">{name}</span>
      <span className="kc-estop-step-text">{children}</span>
      {action}
    </li>
  )
}

function WhereToCheck({ onOpen }: { onOpen: Open }) {
  const { t } = useLingui()
  return (
    <div className="kc-estop-check" role="group" aria-label={t`去哪核查`}>
      <p>{t`先到交易所的网页或 App 看挂单和仓位，那里不经过本机服务。本机服务连上后，再看这几张表：`}</p>
      {onOpen ? (
        <p>
          <Button size="sm" onClick={() => onOpen('orders')}>{t`订单表`}</Button>
          <Button size="sm" onClick={() => onOpen('positions')}>{t`仓位表`}</Button>
          <Button size="sm" onClick={() => onOpen('runCenter')}>{t`运行中心`}</Button>
        </p>
      ) : (
        <p>{t`订单表、仓位表、运行中心`}</p>
      )}
    </div>
  )
}

const positionRow = (holding: EstopHolding) => (
  <PositionRow
    key={`${holding.position.instrument}|${holding.position.marginMode ?? ''}|${holding.position.leg}`}
    holding={holding}
  />
)

function AccountGroup({ group, name, open }: { group: EstopAccount; name: string; open: boolean }) {
  const { t } = useLingui()
  return (
    <Collapsible defaultOpen={open} className="kc-estop-account">
      <CollapsibleTrigger>
        <strong title={group.account}>{name}</strong>
        <span className="kc-estop-counts">
          {group.unsettled > 0 && <b>{t`${group.unsettled} 张没确认撤掉`}</b>}
          {group.reversible > 0 && <b>{t`${group.reversible} 张可能反向开仓或加仓`}</b>}
          {t`${group.rows.length} 张单 · ${group.positions.length} 个仓位`}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="kc-estop-rows" aria-label={t`${name} 的单和仓位`}>
          {group.positions.filter((holding) => holding.naked).map(positionRow)}
          {group.rows.map((row) => (
            <OrderRow key={row.order.id} row={row} />
          ))}
          {group.positions.filter((holding) => !holding.naked).map(positionRow)}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** 合约单、仓位押在哪种保证金下：同一个合约可以两种都有。 */
function MarginTag({ mode }: { mode: 'cross' | 'isolated' | undefined }) {
  const { t } = useLingui()
  return mode ? <>{mode === 'cross' ? t`全仓` : t`逐仓`} </> : null
}

function OrderRow({ row }: { row: EstopRow }) {
  const { t, i18n } = useLingui()
  const { order } = row
  const fates: Record<OrderFate, string> = {
    failed: t`撤失败`,
    pending: t`待确认`,
    rejected: t`被拒`,
    filled: t`撤前已成交`,
    canceled: t`已撤`,
    gone: t`已不在挂单里`,
    kept: order.type === 'limit' ? t`留着的平仓单` : row.reduceOnly ? t`留着的止损` : t`留着的条件单`,
  }
  const side = i18n._(SIDE_NAMES[order.side as keyof typeof SIDE_NAMES] ?? order.side)
  const type = i18n._(ORDER_TYPE_NAMES[order.type as keyof typeof ORDER_TYPE_NAMES] ?? order.type)
  const now = i18n._(ORDER_STATE_NAMES[row.state])
  const filled = formatAmount(row.filledQty)
  const rest = formatAmount(dec(row.qty).minus(row.filledQty).toFixed())
  const partly = /[1-9]/.test(row.filledQty) && row.fate !== 'filled'
  const amounts = !partly
    ? null
    : row.fate === 'canceled' || (row.fate === 'gone' && row.state !== 'filled')
      ? t`成交了 ${filled}，撤掉 ${rest}`
      : t`成交了 ${filled}，剩 ${rest}`
  const reason =
    row.fate === 'failed'
      ? t`原因：${row.reason ?? '—'}`
      : row.fate === 'pending'
        ? t`撤单已发给交易所，还没收到结果`
        : row.reverse
          ? order.side === 'sell'
            ? t`没确认只减仓：照现在的仓位和挂单，成交后最多会开出 ${formatAmount(row.reverse)} 空仓。要不要撤由你定`
            : t`没确认只减仓：照现在的仓位和挂单，成交后最多会开出 ${formatAmount(row.reverse)} 多仓。要不要撤由你定`
          : row.fate === 'kept'
            ? row.reduceOnly
              ? t`只会减仓，急停不撤`
              : t`可能护着仓位，急停不撤。没确认只减仓：仓位先平掉的话，成交后会反向开仓`
            : row.fate === 'gone'
              ? t`急停时留着，后来结束了：${now}`
              : row.fate === 'rejected'
                ? t`交易所没收下这张单，不是急停撤的`
                : row.state === 'expired'
                  ? t`到期失效，不是急停撤的`
                  : null
  return (
    <li data-fate={row.fate}>
      <span className="kc-estop-fate">{fates[row.fate]}</span>
      <span className="kc-estop-what" title={order.instrument}>
        <b>{instrumentCode(order.instrument)}</b> <MarginTag mode={order.marginMode} />
        {side} {type} {formatAmount(row.qty)}
        {order.contracts && ` ${t`张`}`}
        {order.price ? ` @ ${formatAmount(order.price)}` : ''}
      </span>
      <time dateTime={new Date(row.at).toISOString()} title={formatDateTime(row.at)}>
        {formatTime(row.at)}
      </time>
      <span className="kc-estop-more">
        {amounts && <span>{amounts}</span>}
        {reason && <span>{reason}</span>}
        {row.fate === 'canceled' && order.closing && (
          <span>{t`和仓位方向相反，没勾只减仓，也撤了：当止盈挂的话，要重新挂`}</span>
        )}
        <span>
          {t`单号`} <code>{order.id}</code>
        </span>
        {row.exchangeOrderId && row.exchangeOrderId !== order.id && (
          <span>
            {t`交易所单号`} <code>{row.exchangeOrderId}</code>
          </span>
        )}
      </span>
    </li>
  )
}

function PositionRow({ holding }: { holding: EstopHolding }) {
  const { t } = useLingui()
  const { position, now, naked, covered } = holding
  const short = position.leg === 'short' || position.qty.startsWith('-')
  const flat = now !== null && Number(now) === 0
  return (
    <li data-fate={naked ? 'naked' : 'position'}>
      <span className="kc-estop-fate">{naked ? t`没有止损` : t`余仓`}</span>
      <span className="kc-estop-what" title={position.instrument}>
        <b>{instrumentCode(position.instrument)}</b> <MarginTag mode={position.marginMode} />
        {short ? t`空` : t`多`} {formatAmount(position.qty.replace(/^-/, ''))}
        {position.contracts && ` ${t`张`}`}
        {position.avgPrice ? ` @ ${formatAmount(position.avgPrice)}` : ''}
      </span>
      <span className="kc-estop-more">
        {flat
          ? t`急停时的数量；现在已平`
          : now !== null && now !== position.qty
            ? t`急停时的数量；现在 ${formatAmount(now)}`
            : holding.late
              ? t`急停那一刻还没有，后来才有的仓位`
              : t`急停没有平它`}
        {covered && ` · ${t`止损只护着 ${formatAmount(covered)}`}`}
      </span>
    </li>
  )
}
