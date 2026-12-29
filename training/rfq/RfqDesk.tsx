// SPDX-License-Identifier: AGPL-3.0-only
// #2629 · 仅挂载在开发训练入口，不持有交易凭证或连接真实网关。
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Clock3, History, ListChecks, LockKeyhole, LockKeyholeOpen, RefreshCw, ShieldCheck } from 'lucide-react'
import '@katana-ui/tokens/tokens.css'
import { Button } from '../../src/ui/Button'
import type {
  RfqAction,
  RfqEvent,
  RfqRequest,
  RfqSide,
  RfqState,
  RfqSymbol,
} from '../../packages/service/src/dev/rfq/model.ts'
import { comparison, quantity } from './comparison'
import { text } from './messages'
import './rfq.css'

type Props = {
  read: () => Promise<RfqState>
  dispatch: (action: RfqAction) => Promise<RfqState>
  preview?: boolean
}
type Act = (action: RfqAction) => void
const providers = ['A', 'B', 'C']
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 })
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })
const time = (at: number) => new Date(at).toLocaleTimeString('zh-CN', { hour12: false })
function Ticket({ disabled, act }: { disabled: boolean; act: Act }) {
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
      className="rfq-panel rfq-ticket"
      onSubmit={(e) => {
        e.preventDefault()
        if (!disabled && qty && !warning) act({ type: 'request', symbol, side, qty, ttlMs, providers: lps })
      }}
    >
      <h2>
        {text('create')}
        <small>{text('spot')}</small>
      </h2>
      <div className="rfq-fields">
        <label>
          {text('symbol')}
          <select data-testid="rfq-symbol" value={symbol} onChange={(e) => setSymbol(e.target.value as RfqSymbol)}>
            <option>BTC/USD</option>
            <option>ETH/USD</option>
          </select>
        </label>
        <div className="rfq-sides">
          {(['buy', 'sell'] as const).map((s) => (
            <Button
              key={s}
              type="button"
              data-testid={'rfq-' + s}
              aria-pressed={side === s}
              className={'rfq-' + s}
              onClick={() => setSide(s)}
            >
              {text(s)}
            </Button>
          ))}
        </div>
        <div className="rfq-size">
          <label>
            {text('qty')}
            <span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="rfq-qty"
                value={size}
                onChange={(e) => setSize(e.target.value)}
              />
              {symbol.slice(0, 3)}
            </span>
          </label>
          <label>
            {text('ttl')}
            <span>
              <input
                type="text"
                inputMode="numeric"
                data-testid="rfq-ttl"
                value={ttl}
                onChange={(e) => setTtl(e.target.value)}
              />
              {text('seconds')}
            </span>
          </label>
        </div>
        <div className="rfq-lp-label">
          {text('providers')}
          <small>{text('minLp')}</small>
        </div>
        <div className="rfq-lps">
          {providers.map((p) => (
            <label key={p}>
              <input
                type="checkbox"
                data-testid={'rfq-lp-' + p}
                checked={lps.includes(p)}
                onChange={(e) => setLps(providers.filter((id) => (id === p ? e.target.checked : lps.includes(id))))}
              />
              LP {p}
            </label>
          ))}
        </div>
        {warning && <span role="alert">{warning}</span>}
        <Button type="submit" variant="primary" data-testid="rfq-request" disabled={disabled || !!warning}>
          {text('request')}
        </Button>
      </div>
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
  return (
    <section
      className="rfq-panel rfq-book"
      data-testid="rfq-active"
      data-request={r.id}
      data-status={r.status}
      data-symbol={r.symbol}
      data-side={r.side}
      data-qty={r.qty}
    >
      <h2>
        {text('quotes')} <small>{r.id}</small>
        <span className="rfq-spacer" />
        <span className={'rfq-status ' + r.status}>{text(r.status)}</span>
        {open && (
          <span className={'rfq-clock' + (seconds <= 10 ? ' rfq-warn' : '')}>
            <Clock3 />
            {seconds}s
          </span>
        )}
        {open && (
          <Button data-testid="rfq-cancel" disabled={disabled} onClick={() => act({ type: 'cancel', request: r.id })}>
            {text('cancel')}
          </Button>
        )}
        {(open || r.status === 'expired') && (
          <Button data-testid="rfq-refresh" disabled={disabled} onClick={() => act({ type: 'refresh', request: r.id })}>
            <RefreshCw />
            {text('refresh')}
          </Button>
        )}
      </h2>
      <div className="rfq-overview">
        <div>
          <small>{r.symbol}</small>
          <strong className={'rfq-' + r.side}>
            {text(r.side)} {number.format(r.qty)} {r.symbol.slice(0, 3)}
          </strong>
        </div>
        <div>
          <small>{text('bestBid')}</small>
          <strong className="rfq-buy">{bid == null ? '—' : money.format(bid)}</strong>
        </div>
        <div>
          <small>{text('bestAsk')}</small>
          <strong className="rfq-sell">{ask == null ? '—' : money.format(ask)}</strong>
        </div>
        <div>
          <small>{text('spread')}</small>
          <strong>{bid == null || ask == null ? '—' : money.format(ask - bid)}</strong>
        </div>
      </div>
      <div className="rfq-scroll">
        <table>
          <thead>
            <tr>
              <th>{text('provider')}</th>
              <th>{text('bid')}</th>
              <th>{text('ask')}</th>
              <th>
                {text('size')} ({r.symbol.slice(0, 3)})
              </th>
              <th>{open ? text('actions') : text('result')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => {
              const best = !q.reason && (buy ? q.ask === ask : q.bid === bid)
              const picked = selected?.id === q.id
              return (
                <tr
                  key={q.id}
                  data-testid={'rfq-row-' + q.provider}
                  data-quote={q.id}
                  data-version={q.version}
                  data-request={r.id}
                  data-bid={q.bid}
                  data-ask={q.ask}
                  data-picked={picked}
                  data-best={best}
                  data-muted={!!q.reason}
                >
                  <td>
                    LP {q.provider} <small>v{q.version}</small>
                  </td>
                  <td className={best && !buy ? 'rfq-buy' : ''}>{money.format(q.bid)}</td>
                  <td className={best && buy ? 'rfq-sell' : ''}>{money.format(q.ask)}</td>
                  <td>{number.format(q.qty)}</td>
                  <td>
                    {open ? (
                      <Button
                        size="sm"
                        data-testid={'rfq-select-' + q.provider}
                        disabled={disabled || locked || !best || picked}
                        onClick={() => act({ type: 'select', request: r.id, quote: q.id })}
                      >
                        {q.reason ??
                          (picked ? (
                            <>
                              <Check />
                              {text('picked')}
                            </>
                          ) : best ? (
                            text('choose')
                          ) : (
                            text('other')
                          ))}
                      </Button>
                    ) : (
                      (q.reason ?? (picked ? text(r.status) : '—'))
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="rfq-summary">
        {f ? (
          <div
            className="rfq-receipt"
            data-testid="rfq-fill"
            data-fill={f.id}
            data-order={f.order}
            data-quote={f.quote}
            data-provider={f.provider}
            data-price={f.price}
            data-qty={f.qty}
          >
            <strong className="rfq-buy">
              <Check /> {text('fill')}
            </strong>{' '}
            LP {f.provider} · {text(r.side)} {number.format(f.qty)} {r.symbol.slice(0, 3)} @ {money.format(f.price)} USD
            <div>
              {text('orderId')} {f.order} {text('fillId')} {f.id} {text('quoteId')} {f.quote}{' '}
              <span className="rfq-warn">{text('settlement')}</span>
            </div>
          </div>
        ) : r.status === 'pending' ? (
          <>
            <span className="rfq-warn">{text('uncertain')}</span>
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
            <div>
              {locked ? (
                <span className="rfq-warn">{text('locked')}</span>
              ) : selected && chosen ? (
                <>
                  <b>
                    LP {selected.provider} · {text(r.side)} @ {money.format(chosen)}
                  </b>
                  <br />
                  {text('total')} {money.format(chosen * r.qty)} USD
                </>
              ) : available.length ? (
                <>
                  {available.length} {text('eligible')} · {buy ? text('takeAsk') : text('hitBid')}
                  <br />
                  <small>{text('chooseFirst')}</small>
                </>
              ) : (
                <span className="rfq-warn">{text('noOffer')}</span>
              )}
            </div>
            <Button
              variant="primary"
              data-testid="rfq-execute"
              disabled={disabled || locked || !selected || seconds === 0}
              onClick={() => selected && act({ type: 'execute', request: r.id, quote: selected.id })}
            >
              {text('confirm')}
            </Button>
          </>
        ) : r.status === 'expired' ? (
          text('stale')
        ) : (
          text('cancelledHint')
        )}
      </div>
    </section>
  )
}

function Records({
  requests,
  active,
  events,
  pick,
}: {
  requests: RfqRequest[]
  active?: RfqRequest
  events: RfqEvent[]
  pick: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const matches = requests.filter((r) =>
    [r.id, r.symbol, text(r.status), r.fill?.id, r.fill?.order].some((value) => value?.toLowerCase().includes(search)),
  )
  const log = events
    .filter((e) => e.request === active?.id || (e.kind === 'lock' && active && e.at >= active.createdAt))
    .reverse()
  return (
    <div className="rfq-records">
      <section className="rfq-panel" data-testid="rfq-history">
        <h2>
          <History />
          {text('history')}
          <small>{matches.length}</small>
          <span className="rfq-spacer" />
          <input
            type="search"
            className="rfq-filter"
            data-testid="rfq-search"
            aria-label={text('filter')}
            placeholder={text('filter')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </h2>
        <div className="rfq-scroll">
          {matches.length ? (
            <table>
              <thead>
                <tr>
                  <th>{text('requestId')}</th>
                  <th>{text('time')}</th>
                  <th>{text('symbol')}</th>
                  <th>{text('side')}</th>
                  <th>{text('qty')}</th>
                  <th>{text('status')}</th>
                </tr>
              </thead>
              <tbody>
                {matches
                  .slice()
                  .reverse()
                  .map((r) => (
                    <tr key={r.id} data-request={r.id} data-picked={active?.id === r.id} onClick={() => pick(r.id)}>
                      <td>
                        <button type="button">{r.id}</button>
                      </td>
                      <td title={new Date(r.createdAt).toLocaleString()}>{time(r.createdAt)}</td>
                      <td>{r.symbol}</td>
                      <td className={'rfq-' + r.side}>{text(r.side)}</td>
                      <td>{number.format(r.qty)}</td>
                      <td className={'rfq-status ' + r.status}>{text(r.status)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <p>{search ? text('noneFound') : text('noHistory')}</p>
          )}
        </div>
      </section>
      <section className="rfq-panel" data-testid="rfq-log">
        <h2>
          <ListChecks />
          {text('log')}
          <small>{active?.id}</small>
        </h2>
        <div className="rfq-scroll">
          {log.length ? (
            log.map((event, i) => {
              const q = active?.quotes.find((row) => row.id === event.quote)
              return (
                <div key={log.length - i} className="rfq-event" data-kind={event.kind} data-quote={event.quote}>
                  <small>{time(event.at)}</small>
                  <b>{text(event.kind)}</b>
                  <span>
                    {event.provider && 'LP ' + event.provider + ' '}
                    {event.quote}
                    {event.kind === 'submit' && <> · {event.order}</>}
                    {event.kind === 'audit' && <> · {event.fill}</>}
                    {event.kind === 'compare' && (
                      <>
                        {event.first} / {event.second}
                      </>
                    )}
                    {event.kind === 'lock' && text(event.locked ? 'lockDesk' : 'unlock')}
                    {event.kind === 'request' && active && (
                      <>
                        {active.symbol} {text(active.side)} {number.format(active.qty)}
                      </>
                    )}
                    {event.kind === 'handoff' && <> · {text('settlement')}</>}
                    {event.kind === 'fill' && typeof event.price === 'number' && (
                      <> @ {money.format(event.price)} USD</>
                    )}
                    {event.kind === 'quote' && q && (
                      <>
                        {' '}
                        · {money.format(q.bid)} / {money.format(q.ask)} {q.reason}
                      </>
                    )}
                  </span>
                </div>
              )
            })
          ) : (
            <p>{text('noLog')}</p>
          )}
        </div>
      </section>
    </div>
  )
}

export function RfqDesk({ read, dispatch, preview = false }: Props) {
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
    <main className="rfq-desk" data-testid="rfq-desk">
      <header>
        <b className="rfq-brand">
          KATANA<span>VIEW</span>
        </b>
        <h1>
          {text('title')} <small>RFQ</small>
        </h1>
        <span className="rfq-warn">
          <ShieldCheck />
          {text('sandbox')}
        </span>
        <span className="rfq-spacer" />
        <small>{preview ? text('preview') : text('local')}</small>
        <Button
          data-testid="rfq-lock"
          disabled={disabled}
          aria-pressed={state?.locked}
          onClick={() => act({ type: 'lock', locked: !state?.locked })}
        >
          {state?.locked ? (
            <>
              <LockKeyhole />
              {text('unlock')}
            </>
          ) : (
            <>
              <LockKeyholeOpen />
              {text('lockDesk')}
            </>
          )}
        </Button>
        <Button
          data-testid="rfq-reload"
          disabled={busy}
          onClick={() => void reload(true)}
          aria-label={text('reload')}
          title={text('reload')}
        >
          <RefreshCw />
        </Button>
      </header>
      {error && (
        <div role="alert" data-testid="rfq-error">
          {offline ? text('offline') : ''}
          {error}
        </div>
      )}
      <div className="rfq-top">
        <Ticket disabled={disabled} act={act} />
        {active && state ? (
          <QuoteBook request={active} now={state.now} disabled={disabled} locked={state.locked} act={act} />
        ) : (
          <section className="rfq-panel">
            <h2>{text('quotes')}</h2>
            <p>{state ? text('empty') : text('loading')}</p>
          </section>
        )}
      </div>
      <Records requests={state?.requests ?? []} active={active} events={state?.events ?? []} pick={setPicked} />
      <footer>
        {text('disclosure')}
        <span className="rfq-spacer" />
        {state && (
          <>
            {text('readAt')} {time(state.now)}
          </>
        )}
      </footer>
    </main>
  )
}
