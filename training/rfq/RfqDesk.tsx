// SPDX-License-Identifier: AGPL-3.0-only
// #2629 · 仅挂载在训练面板。委托/账户由隔离服务持有，UI 不访问工作台的下单路径。
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  Checkbox,
  Cluster,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  Panel,
  Stack,
  Tag,
  ToggleGroup,
  ToggleGroupItem,
} from '@katana-ui/react'
import { Toolbar, ToolbarGroup } from '@katana-ui/react/blocks'
import { dec, formatAmount, formatPrice, formatQty } from '@katanaview/ledger'
import { Button } from '../../src/ui/Button'
import { IconButton } from '../../src/ui/IconButton'
import { Select } from '../../src/ui/Select'
import { StatStrip } from '../../src/ui/StatStrip'
import { TextInput } from '../../src/ui/TextInput'
import { formatTime, formatDateTime } from '../../src/time/format'
import { useDisplayZone } from '../../src/time/use-display-zone'
import { PanelState } from '../../src/panels/kit/PanelState'
import { DataTable, type DataColumn } from '../../src/panels/kit/table/DataTable'
import { ListTable, type ListColumn } from '../../src/panels/kit/table/ListTable'
import type { ColumnSpec, PanelContext } from '../../src/panels/kit/types'
import type {
  RfqAction,
  RfqEvent,
  RfqQuote,
  RfqRequest,
  RfqSide,
  RfqState,
  RfqSymbol,
} from '../../packages/service/src/dev/rfq/model.ts'
import { comparison, quantity, matchingRequests } from './comparison'
import { text } from './messages'
import './rfq.css'

type Props = {
  ctx: PanelContext
  read: () => Promise<RfqState>
  dispatch: (action: RfqAction) => Promise<RfqState>
  preview?: boolean
}
type Act = (action: RfqAction) => void
const providers = ['A', 'B', 'C']
const amount = (value: number) => formatQty(String(value), null)
const price = (value?: number) => (value == null ? '—' : formatPrice(String(value), 2))
const statusTag = (r: RfqRequest) => (
  <Tag tone={r.status === 'filled' ? 'ok' : r.status === 'expired' || r.status === 'pending' ? 'warn' : 'neutral'}>
    {text(r.status)}
  </Tag>
)

// 同 order-ticket/AuctionTicket，字段和方向开关沿用票据原件。
function Ticket({ disabled, act }: { disabled: boolean; act: Act }) {
  const id = useId()
  const [symbol, setSymbol] = useState<RfqSymbol>('BTC/USD')
  const [side, setSide] = useState<RfqSide>('buy')
  const [size, setSize] = useState('2')
  const [ttl, setTtl] = useState('90')
  const [lps, setLps] = useState(providers)
  const qty = quantity(size)
  const ttlMs = Number(ttl) * 1000
  const validTime = /^\d+$/.test(ttl) && ttlMs > 0 && Number.isSafeInteger(ttlMs)
  const warning = !qty
    ? text('invalidQty')
    : !validTime
      ? text('invalidTtl')
      : lps.length < 2
        ? text('invalidLp')
        : null
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!disabled && qty && !warning) act({ type: 'request', symbol, side, qty, ttlMs, providers: lps })
      }}
    >
      <FieldSet className="rfq-ticket">
        <FieldLegend>
          {text('create')} · {text('spot')}
        </FieldLegend>
        <Field orientation="horizontal" data-testid="rfq-symbol">
          <FieldLabel>{text('symbol')}</FieldLabel>
          <Select
            label={text('symbol')}
            value={symbol}
            options={[
              ['BTC/USD', 'BTC/USD'],
              ['ETH/USD', 'ETH/USD'],
            ]}
            onValue={(value) => setSymbol(value as RfqSymbol)}
          />
        </Field>
        <ToggleGroup
          split
          fullWidth
          aria-label={text('side')}
          value={side}
          onValueChange={(value) => value && setSide(value as RfqSide)}
        >
          <ToggleGroupItem value="buy" tone="up" data-testid="rfq-buy">
            {text('buy')}
          </ToggleGroupItem>
          <ToggleGroupItem value="sell" tone="down" data-testid="rfq-sell">
            {text('sell')}
          </ToggleGroupItem>
        </ToggleGroup>
        <Input
          id={id + '-size'}
          caption={text('qty')}
          unit={symbol.slice(0, 3)}
          align="end"
          inputMode="decimal"
          autoComplete="off"
          data-testid="rfq-qty"
          aria-invalid={!qty}
          value={size}
          onChange={(e) => setSize(e.target.value)}
        />
        <Input
          id={id + '-ttl'}
          caption={text('ttl')}
          unit={text('seconds')}
          align="end"
          inputMode="numeric"
          autoComplete="off"
          data-testid="rfq-ttl"
          aria-invalid={!validTime}
          value={ttl}
          onChange={(e) => setTtl(e.target.value)}
        />
        <Cluster justify="between">
          <span>{text('providers')}</span>
          <FieldDescription>{text('minLp')}</FieldDescription>
        </Cluster>
        <Cluster justify="between">
          {providers.map((lp) => (
            <FieldLabel key={lp} htmlFor={id + lp}>
              <Checkbox
                id={id + lp}
                data-testid={'rfq-lp-' + lp}
                checked={lps.includes(lp)}
                onCheckedChange={(checked) =>
                  setLps(providers.filter((p) => (p === lp ? checked === true : lps.includes(p))))
                }
              />
              LP {lp}
            </FieldLabel>
          ))}
        </Cluster>
        {warning && <FieldError>{warning}</FieldError>}
        <Button type="submit" data-testid="rfq-request" variant="primary" disabled={disabled || !!warning}>
          {text('request')}
        </Button>
      </FieldSet>
    </form>
  )
}

function QuoteBook({
  request: r,
  act,
  now,
  disabled,
  locked,
}: {
  request: RfqRequest
  act: Act
  now: number
  disabled: boolean
  locked: boolean
}) {
  const { rows, bid, ask, available } = comparison(r)
  const buy = r.side === 'buy'
  const selected = available.find((q) => q.id === r.selected)
  const chosen = selected && (buy ? selected.ask : selected.bid)
  const open = r.status === 'open' || r.status === 'selected'
  const seconds = Math.max(0, Math.ceil(((rows[0]?.expiresAt ?? now) - now) / 1000))
  const f = r.fill
  const picks = (q: RfqQuote) => selected?.id === q.id
  const best = (q: RfqQuote) => !q.reason && (buy ? q.ask === ask : q.bid === bid)
  const columns: ListColumn<RfqQuote>[] = [
    {
      id: 'lp',
      label: text('provider'),
      width: 88,
      text: (q) => 'LP ' + q.provider + ' v' + q.version,
      render: (q) => (
        <span
          data-testid={'rfq-row-' + q.provider}
          data-quote={q.id}
          data-version={q.version}
          data-request={r.id}
          data-bid={q.bid}
          data-ask={q.ask}
          data-picked={picks(q)}
          data-best={best(q)}
        >
          LP {q.provider} · v{q.version}
        </span>
      ),
    },
    {
      id: 'bid',
      label: text('bid'),
      width: 100,
      align: 'end',
      type: 'number',
      text: (q) => price(q.bid),
      tone: (q) => (q.reason ? 'muted' : best(q) && !buy ? 'up' : undefined),
    },
    {
      id: 'ask',
      label: text('ask'),
      width: 100,
      align: 'end',
      type: 'number',
      text: (q) => price(q.ask),
      tone: (q) => (q.reason ? 'muted' : best(q) && buy ? 'down' : undefined),
    },
    {
      id: 'qty',
      label: text('size') + ' (' + r.symbol.slice(0, 3) + ')',
      width: 94,
      align: 'end',
      type: 'number',
      text: (q) => amount(q.qty),
    },
    {
      id: 'action',
      label: text(open ? 'actions' : 'result'),
      width: 106,
      align: 'end',
      type: 'custom',
      cell: (q) =>
        open ? (
          <Button
            size="sm"
            data-testid={'rfq-select-' + q.provider}
            disabled={disabled || locked || !best(q) || picks(q)}
            onClick={() => act({ type: 'select', request: r.id, quote: q.id })}
          >
            {q.reason ?? text(picks(q) ? 'picked' : best(q) ? 'choose' : 'other')}
          </Button>
        ) : (
          (q.reason ?? (picks(q) ? statusTag(r) : '—'))
        ),
    },
  ]
  return (
    <Stack
      as="section"
      className="rfq-book"
      data-testid="rfq-active"
      data-request={r.id}
      data-status={r.status}
      data-symbol={r.symbol}
      data-side={r.side}
      data-qty={r.qty}
    >
      <Cluster justify="between">
        <Cluster gap="space-2">
          <b className="k-text-title">{text('quotes')}</b>
          {r.id}
          {statusTag(r)}
          {open && <Tag tone={seconds <= 10 ? 'warn' : 'neutral'}>{seconds}s</Tag>}
        </Cluster>
        <Cluster gap="space-2">
          {open && (
            <Button
              size="sm"
              data-testid="rfq-cancel"
              disabled={disabled}
              onClick={() => act({ type: 'cancel', request: r.id })}
            >
              {text('cancel')}
            </Button>
          )}
          {(open || r.status === 'expired') && (
            <Button
              size="sm"
              data-testid="rfq-refresh"
              disabled={disabled}
              onClick={() => act({ type: 'refresh', request: r.id })}
            >
              {text('refresh')}
            </Button>
          )}
        </Cluster>
      </Cluster>
      <StatStrip
        label={text('quotes')}
        items={[
          { id: 'spot', label: r.symbol, value: text(r.side) + ' ' + amount(r.qty) + ' ' + r.symbol.slice(0, 3) },
          { id: 'bid', label: text('bestBid'), value: price(bid) },
          { id: 'ask', label: text('bestAsk'), value: price(ask) },
          { id: 'spread', label: text('spread'), value: price(ask == null || bid == null ? undefined : ask - bid) },
        ]}
      />
      <ListTable label={text('quotes')} columns={columns} rows={rows} rowId={(q) => q.id} />
      <Cluster className="rfq-summary" justify="between">
        {f ? (
          <Stack
            gap="space-1"
            data-testid="rfq-fill"
            data-fill={f.id}
            data-order={f.order}
            data-quote={f.quote}
            data-provider={f.provider}
            data-price={f.price}
            data-qty={f.qty}
          >
            <Cluster gap="space-2">
              <Tag tone="ok">{text('fill')}</Tag>LP {f.provider} · {text(r.side)} {amount(f.qty)} {r.symbol.slice(0, 3)}{' '}
              @ {price(f.price)} USD <Tag tone="warn">{text('settlement')}</Tag>
            </Cluster>
            <FieldDescription>
              {text('orderId')} {f.order} · {text('fillId')} {f.id} · {text('quoteId')} {f.quote}
            </FieldDescription>
          </Stack>
        ) : r.status === 'pending' ? (
          <>
            <Tag tone="warn">{text('uncertain')}</Tag>
            <Button
              data-testid="rfq-reconcile"
              disabled={disabled}
              onClick={() => act({ type: 'reconcile', request: r.id })}
            >
              {text('reconcile')}
            </Button>
          </>
        ) : open ? (
          <>
            {locked ? (
              <Tag tone="warn">{text('locked')}</Tag>
            ) : selected && chosen ? (
              <div>
                LP {selected.provider} · {text(r.side)} @ {price(chosen)}
                <FieldDescription>
                  {text('total')} {formatAmount(dec(String(chosen)).times(r.qty).toFixed())} USD
                </FieldDescription>
              </div>
            ) : available.length ? (
              <div>
                {available.length} {text('eligible')} · {text(buy ? 'takeAsk' : 'hitBid')}
                <FieldDescription>{text('chooseFirst')}</FieldDescription>
              </div>
            ) : (
              <Tag tone="warn">{text('noOffer')}</Tag>
            )}
            <Button
              variant="primary"
              data-testid="rfq-execute"
              disabled={disabled || locked || !selected || seconds === 0}
              onClick={() => selected && act({ type: 'execute', request: r.id, quote: selected.id })}
            >
              {text('confirm')}
            </Button>
          </>
        ) : (
          text(r.status === 'expired' ? 'stale' : 'cancelledHint')
        )}
      </Cluster>
    </Stack>
  )
}

const historyColumns: DataColumn<RfqRequest>[] = [
  { id: 'requestId', text: (r) => r.id },
  {
    id: 'time',
    kind: 'time',
    text: (r) => formatTime(r.createdAt),
    sort: (r) => r.createdAt,
    title: (r) => formatDateTime(r.createdAt),
  },
  { id: 'symbol', text: (r) => r.symbol },
  { id: 'side', text: (r) => text(r.side), tone: (r) => r.side },
  { id: 'qty', kind: 'number', text: (r) => amount(r.qty), sort: (r) => String(r.qty) },
  { id: 'status', text: (r) => text(r.status), render: statusTag },
]

function History({
  ctx,
  requests,
  active,
  pick,
}: {
  ctx: PanelContext
  requests: RfqRequest[]
  active?: RfqRequest
  pick: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const matches = matchingRequests(requests, query, (r) => text(r.status))
  const specs: ColumnSpec[] = [
    { id: 'requestId', label: text('requestId'), width: 90 },
    { id: 'time', label: text('time'), width: 82 },
    { id: 'symbol', label: text('symbol'), width: 92 },
    { id: 'side', label: text('side'), width: 58 },
    { id: 'qty', label: text('qty'), width: 96, align: 'right' },
    { id: 'status', label: text('status'), width: 86 },
  ]
  return (
    <Stack as="section" data-testid="rfq-history" gap="space-2">
      <Cluster justify="between">
        <b className="k-text-title">
          {text('history')} · {matches.length}
        </b>
        <TextInput
          size="sm"
          type="search"
          data-testid="rfq-search"
          aria-label={text('filter')}
          placeholder={text('filter')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </Cluster>
      {matches.length ? (
        <DataTable
          ctx={ctx}
          fixedLayout
          columns={historyColumns}
          columnSpecs={specs}
          rows={matches}
          rowId={(r) => r.id}
          label={text('history')}
          exportName="rfq-history"
          sortKey="sortRfqHistory"
          defaultSort="time:desc"
          isOpened={(r) => active?.id === r.id}
          onOpen={(r) => pick(r.id)}
        />
      ) : (
        <PanelState title={text(query ? 'noneFound' : 'noHistory')} />
      )}
    </Stack>
  )
}

function eventText(e: RfqEvent) {
  const parts = [e.provider && 'LP ' + e.provider, e.quote]
  if (e.kind === 'quote') parts.push(price(Number(e.bid)) + ' / ' + price(Number(e.ask)))
  if (e.kind === 'compare') parts.push(String(e.first) + ' / ' + String(e.second))
  if (e.kind === 'lock') parts.push(text(e.locked ? 'lockDesk' : 'unlock'))
  if (e.kind === 'request') parts.push(String(e.symbol), text(e.side === 'buy' ? 'buy' : 'sell'), amount(Number(e.qty)))
  if (e.kind === 'submit') parts.push(String(e.order))
  if (e.kind === 'audit') parts.push(e.fill)
  if (e.kind === 'fill') parts.push(price(Number(e.price)) + ' USD')
  if (e.kind === 'handoff') parts.push(text('settlement'))
  return parts.filter(Boolean).join(' · ')
}

function Audit({ active, events }: { active?: RfqRequest; events: RfqEvent[] }) {
  const zone = useDisplayZone()
  const rows = events
    .filter((e) => e.request === active?.id || (e.kind === 'lock' && active && e.at >= active.createdAt))
    .reverse()
  const columns: ListColumn<RfqEvent>[] = [
    {
      id: 'time',
      label: text('time'),
      width: 78,
      text: (e) => formatTime(e.at, false, zone),
      title: (e) => formatDateTime(e.at, zone),
    },
    { id: 'kind', label: text('actions'), width: 96, text: (e) => text(e.kind) },
    {
      id: 'detail',
      label: text('detail'),
      width: 300,
      text: eventText,
      title: eventText,
      render: (e) => (
        <span data-kind={e.kind} data-quote={e.quote}>
          {eventText(e)}
        </span>
      ),
    },
  ]
  return (
    <Stack as="section" data-testid="rfq-log" gap="space-2">
      <Cluster>
        <b className="k-text-title">{text('log')}</b>
        {active?.id}
      </Cluster>
      <div className="rfq-events">
        {rows.length ? (
          <ListTable
            label={text('log')}
            columns={columns}
            rows={rows}
            rowId={(_, index) => String(rows.length - index)}
          />
        ) : (
          <PanelState title={text('noLog')} />
        )}
      </div>
    </Stack>
  )
}
export function RfqDesk({ ctx, read, dispatch, preview = false }: Props) {
  const [state, setState] = useState<RfqState>()
  const [picked, setPicked] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const active = state?.requests.find((r) => r.id === picked) ?? state?.requests.at(-1)
  const revision = useRef(0)
  const writing = useRef(false)
  // 写入优先于旧的读取响应。写入失败后只查证，不重试操作。
  const reload = useCallback(
    async (manual = false) => {
      if (writing.current) return
      const ticket = ++revision.current
      try {
        const next = await read()
        if (revision.current === ticket) {
          setState(next)
          setPicked((id) => id ?? next.requests.at(-1)?.id)
          setOffline(false)
          if (manual) setError('')
        }
      } catch (e) {
        if (revision.current === ticket) {
          setOffline(true)
          setError(e instanceof Error ? e.message : String(e))
        }
      }
    },
    [read],
  )
  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0)
    return () => window.clearTimeout(timer)
  }, [reload])
  useEffect(() => {
    if (offline || !state?.requests.some((r) => r.status === 'open' || r.status === 'selected')) return
    const timer = window.setTimeout(() => void reload(), 1000)
    return () => window.clearTimeout(timer)
  }, [offline, reload, state])
  async function act(action: RfqAction) {
    if (writing.current || offline) return
    writing.current = true
    revision.current++
    setBusy(true)
    setError('')
    try {
      const next = await dispatch(action)
      setState(next)
      if (action.type === 'request') setPicked(next.requests.at(-1)?.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      writing.current = false
      await reload()
    } finally {
      writing.current = false
      setBusy(false)
    }
  }
  const disabled = busy || offline || !state
  return (
    <Panel className="rfq-desk" data-testid="rfq-desk">
      <Toolbar label={text('title')}>
        <ToolbarGroup side="left">
          <Tag tone="warn" title={text('disclosure')}>
            {text('sandbox')}
          </Tag>
          {text(preview ? 'preview' : 'local')} · {text('disclosure')}
        </ToolbarGroup>
        <ToolbarGroup side="right">
          <Button
            size="sm"
            data-testid="rfq-lock"
            disabled={disabled}
            aria-pressed={state?.locked}
            onClick={() => act({ type: 'lock', locked: !state?.locked })}
          >
            {text(state?.locked ? 'unlock' : 'lockDesk')}
          </Button>
          <IconButton label={text('reload')} data-testid="rfq-reload" disabled={busy} onClick={() => void reload(true)}>
            <RefreshCw size={15} />
          </IconButton>
        </ToolbarGroup>
      </Toolbar>
      {error && (
        <div role="alert" data-testid="rfq-error">
          <FieldError>
            {offline ? text('offline') : ''}
            {error}
          </FieldError>
        </div>
      )}
      <div className="rfq-top">
        <Ticket disabled={disabled} act={act} />
        {active && state ? (
          <QuoteBook request={active} now={state.now} disabled={disabled} locked={state.locked} act={act} />
        ) : (
          <PanelState title={text(state ? 'empty' : 'loading')} />
        )}
      </div>
      <div className="rfq-records">
        <History ctx={ctx} requests={state?.requests ?? []} active={active} pick={setPicked} />
        <Audit active={active} events={state?.events ?? []} />
      </div>
    </Panel>
  )
}
