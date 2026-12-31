import { useState } from 'react'
import { useDataLink } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec } from '@katanaview/ledger'
import type { PaperRouteQuote } from '@katanaview/market/wire/trading'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { TextInput } from '../../ui/TextInput'
import { StatStrip } from '../../ui/StatStrip'
import { SearchSelect } from '../../ui/SearchSelect'
import { useNow } from '../../ui/use-now'
import { usePanelHost } from '../kit/host'
import { ListTable } from '../kit/table/ListTable'
import { readAccounts, readOrders, readTrades } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { spotPair } from './spot-cross'
import type { Source } from './use-book'

const prefix = 'SOR · '
const display = (value: string) => dec(value).precision(10).toFixed()

export function PaperRoute({ main, online }: { main: Source; online: boolean }) {
  const { t } = useLingui()
  const { execution } = usePanelHost()
  const { instrument } = main
  const [added, setAdded] = useState<string[]>([])
  const wallets = useLedgerRead(readAccounts).filter(
    (a) =>
      a.source === 'paper' && a.paper?.market === 'crypto' && a.archivedAt === null && a.currency === instrument.quote,
  )
  const accounts = wallets.filter((a) => a.name.startsWith(prefix) || added.includes(a.id))
  const optional = wallets.filter((a) => !accounts.includes(a))
  const orderRows = useLedgerRead(readOrders)
  const trades = useLedgerRead(readTrades)
  const connected = useSelector(execution.store, (state) => state.connected)
  const locked = useSelector(execution.store, (state) => state.locked)
  const now = useNow(250, main.source.now)
  const [amount, setAmount] = useState('1')
  const [limit, setLimit] = useState('')
  const [mode, setMode] = useState<'buy' | 'sell' | 'convert'>('buy')
  const pairs = useDirectoryView().instruments.filter(
    (s) => s.paperRoute && spotPair(s) && s.base !== instrument.base && s.quote === instrument.quote,
  )
  const [other, setOther] = useState('')
  const target = mode === 'convert' ? (pairs.find((s) => s.ref === other) ?? pairs[0]) : undefined
  const [caps, setCaps] = useState<Record<string, string>>({})
  const [excluded, setExcluded] = useState<string[]>([])
  const [quote, setQuote] = useState<PaperRouteQuote>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<string>()
  const [singleVenue, setSingleVenue] = useState(false)
  const [requireFull, setRequireFull] = useState(false)
  const [minimum, setMinimum] = useState('')
  const drill = useDataLink(null)
  const available = connected && online && !busy
  const venues = accounts
    .filter((a) => !excluded.includes(a.id))
    .map(({ id }) => ({
      account: id,
      instrument: instrument.ref,
      ...(caps[id]?.trim() ? { cap: caps[id]!.trim() } : {}),
    }))
  const clear = () => {
    setQuote(undefined)
    setMessage('')
    drill.clear()
  }
  const label = (id: string) => accounts.find((a) => a.id === id)?.name ?? id
  async function setup() {
    setBusy(true)
    clear()
    try {
      const rates = ['0.001', '0.0006', '0.0008']
      for (let i = accounts.filter((a) => a.name.startsWith(prefix)).length; i < rates.length; i++) {
        const result = await execution.openPaperAccount({
          market: 'crypto',
          name: prefix + instrument.quote + ' ' + (i + 1),
          initialCash: '100000',
          currency: instrument.quote,
          commissionRate: rates[i]!,
          commissionMin: '0',
          slippageBps: '0',
        })
        if (!result.ok) {
          setMessage(result.message)
          return
        }
      }
    } finally {
      setBusy(false)
    }
  }
  async function request() {
    clear()
    setBusy(true)
    try {
      const result = await execution.routeQuote({
        venues,
        side: mode === 'buy' ? 'buy' : 'sell',
        qty: amount.trim(),
        ...(limit.trim() ? { limit: limit.trim() } : {}),
        ...(target ? { convertTo: target.ref } : {}),
        ...(target && minimum.trim() ? { minReceive: minimum.trim() } : {}),
        ...(singleVenue ? { singleVenue } : {}),
        ...(requireFull ? { requireFull } : {}),
      })
      if (result.ok) setQuote(result.quote)
      else setMessage(result.message)
    } finally {
      setBusy(false)
    }
  }
  async function confirm(ticket: PaperRouteQuote) {
    setBusy(true)
    setQuote(undefined)
    try {
      const result = await execution.fillRoute(ticket)
      if (result.ok) {
        setLast(ticket.id)
        setMessage(t`模拟成交已记入台账`)
      } else setMessage(result.message)
    } finally {
      setBusy(false)
    }
  }
  const active = new Set(accounts.map((a) => a.id))
  const recent = orderRows.filter(
    (row) => active.has(row.accountId) && row.comment.startsWith('SOR ') && row.instrument === instrument.ref,
  )
  const history = [...new Set(recent.map((r) => r.comment.slice(4)))]
  const reference = last && history.includes(last) ? last : history[0]
  const orders = new Set(
    orderRows.filter((row) => active.has(row.accountId) && row.comment === 'SOR ' + reference).map((r) => r.id),
  )
  const receipts = trades.filter((row) => row.orderId && orders.has(row.orderId))
  const seconds = quote ? Math.max(0, Math.ceil((quote.expires - now) / 1000)) : 0
  return (
    <section
      className="kc-ob-scroll"
      data-paper-route=""
      data-locked={locked}
      data-expired={!!quote && !seconds}
      aria-label={t`模拟智能路由`}
    >
      <div className="kc-book-tools">
        <strong>
          {instrument.base} / {instrument.quote}
        </strong>
        {(['buy', 'sell', 'convert'] as const).map((side) => (
          <Button
            key={side}
            size="sm"
            disabled={busy || (side === 'convert' && !pairs.length)}
            aria-pressed={mode === side}
            onClick={() => {
              clear()
              setMode(side)
            }}
          >
            {side === 'buy' ? t`买入` : side === 'sell' ? t`卖出` : t`两段兑换`}
          </Button>
        ))}
        {target && (
          <SearchSelect
            label={t`兑换目标`}
            value={target.ref}
            onValue={(v) => {
              clear()
              setMinimum('')
              setOther(v)
            }}
            options={pairs.map((s) => ({ id: s.ref, text: s.code }))}
            placeholder={t`选择品种`}
            searchPlaceholder={t`搜索现货`}
            empty={t`没有可用交易对`}
            width={145}
          />
        )}
      </div>
      {accounts.length < 3 && (
        <div className="kc-book-tools">
          <Button size="sm" disabled={!available} onClick={setup}>{t`开通隔离模拟场所`}</Button>
          {t`补至 3 个模拟账户，每个 10 万`} {instrument.quote} · 10 / 6 / 8 bp
        </div>
      )}
      {!!optional.length && !busy && accounts.length < 16 && (
        <div className="kc-book-tools">
          <SearchSelect
            label={t`加入已有模拟账户`}
            value={null}
            onValue={(id) => {
              clear()
              setAdded([...added, id])
            }}
            options={optional.map((a) => ({ id: a.id, text: a.name }))}
            placeholder={t`加入已有模拟账户`}
            searchPlaceholder={t`搜索模拟账户`}
            empty={t`没有可用账户`}
            width={192}
          />
        </div>
      )}
      {accounts.map((a) => (
        <div className="kc-book-tools" key={a.id}>
          <Checkbox
            checked={!excluded.includes(a.id)}
            disabled={busy}
            onChange={(v) => {
              clear()
              setExcluded(v ? excluded.filter((id) => id !== a.id) : [...excluded, a.id])
            }}
          >
            {a.name}
          </Checkbox>
          <TextInput
            size="sm"
            inputMode="decimal"
            disabled={busy}
            aria-label={a.name + ' ' + t`模拟日额度`}
            placeholder={t`模拟日额度（可选）`}
            value={caps[a.id] ?? ''}
            onChange={(event) => {
              clear()
              setCaps({ ...caps, [a.id]: event.currentTarget.value })
            }}
          />
          {instrument.quote}
        </div>
      ))}
      <div className="kc-book-tools">
        {t`数量`}
        <TextInput
          size="sm"
          inputMode="decimal"
          name="route-quantity"
          aria-label={t`路由数量`}
          disabled={busy}
          value={amount}
          onChange={(event) => {
            clear()
            setAmount(event.currentTarget.value)
          }}
        />
        {instrument.base}
      </div>
      <div className="kc-book-tools">
        <Button
          size="sm"
          disabled={busy}
          aria-pressed={singleVenue}
          onClick={() => {
            clear()
            setSingleVenue(!singleVenue)
          }}
        >{t`仅选一个场所`}</Button>
        <Button
          size="sm"
          disabled={busy}
          aria-pressed={requireFull}
          onClick={() => {
            clear()
            setRequireFull(!requireFull)
          }}
        >{t`只接受全量`}</Button>
      </div>
      {target && (
        <div className="kc-book-tools">
          {t`最低换入`}
          <TextInput
            size="sm"
            inputMode="decimal"
            disabled={busy}
            aria-label={t`最低换入`}
            placeholder={t`可选`}
            value={minimum}
            onChange={(event) => {
              clear()
              setMinimum(event.currentTarget.value)
            }}
          />
          {target.base}
        </div>
      )}
      <div className="kc-book-tools">
        {t`限价`}
        <TextInput
          size="sm"
          inputMode="decimal"
          aria-label={t`路由限价`}
          disabled={busy}
          placeholder={t`可选，按委托价过滤`}
          value={limit}
          onChange={(event) => {
            clear()
            setLimit(event.currentTarget.value)
          }}
        />
        <Button
          size="sm"
          onClick={request}
          disabled={!available || !venues.length || !amount.trim() || (mode === 'convert' && !target)}
        >{t`获取可执行报价`}</Button>
      </div>
      {locked && <p role="status">{t`交易已锁，暂停确认`}</p>}
      {message && <p role="status">{message}</p>}
      {quote && (
        <>
          <StatStrip
            label={t`含费报价`}
            items={[
              { id: 'qty', label: t`可成交`, value: display(quote.qty), hint: quote.base },
              { id: 'left', label: t`未分配`, value: display(quote.unfilled), hint: quote.base },
              { id: 'average', label: t`含费均价`, value: display(quote.average), hint: quote.quote },
              { id: 'fee', label: t`手续费`, value: display(quote.fees), hint: quote.quote },
              {
                id: 'total',
                label: quote.side === 'buy' ? t`应付` : t`实收`,
                value: display(quote.total),
                hint: quote.quote,
              },
            ]}
          />
          {quote.comparison && (
            <StatStrip
              label={t`同量比价`}
              items={[
                { id: 'venue', label: t`同量最优单场所`, value: label(quote.comparison.account) },
                {
                  id: 'saved',
                  label: quote.conversion ? t`首段节省` : t`路由节省`,
                  value: display(quote.comparison.saving),
                  hint: quote.quote,
                },
              ]}
            />
          )}
          <ListTable
            label={t`模拟场所报价`}
            rows={quote.venues}
            rowId={(r) => r.account}
            columns={[
              {
                id: 'venue',
                label: t`场所`,
                width: 130,
                cell: (r) => (
                  <Button
                    size="sm"
                    aria-pressed={drill.state.account === r.account}
                    onClick={() =>
                      drill.state.account === r.account ? drill.clear() : drill.select({ account: r.account })
                    }
                  >
                    {label(r.account)}
                  </Button>
                ),
              },
              { id: 'qty', label: t`分配量`, width: 80, cell: (r) => display(r.routed) },
              { id: 'alone', label: t`单独可成`, width: 82, cell: (r) => (r.alone ? display(r.alone.qty) : '—') },
              {
                id: 'allIn',
                label: t`单独含费均价`,
                width: 110,
                cell: (r) => (r.alone?.average == null ? '—' : display(r.alone.average)),
              },
              { id: 'bid', label: t`买一`, width: 75, cell: (r) => r.bid ?? '—' },
              { id: 'ask', label: t`卖一`, width: 75, cell: (r) => r.ask ?? '—' },
              { id: 'rate', label: t`费率`, width: 70, cell: (r) => dec(r.feeRate).times(10000).toFixed() + ' bp' },
              {
                id: 'available',
                label: t`可用` + ' ' + (quote.side === 'buy' ? quote.quote : quote.base),
                width: 108,
                cell: (r) => display(r.available),
              },
              { id: 'used', label: t`当日已用`, width: 90, cell: (r) => display(r.turnover) },
              { id: 'room', label: t`剩余额度`, width: 90, cell: (r) => (r.credit === null ? '—' : display(r.credit)) },
            ]}
          />
          {quote.conversion && (
            <StatStrip
              label={t`第二段兑换`}
              items={[
                { id: 'qty', label: t`换入`, value: display(quote.conversion.qty), hint: quote.conversion.base },
                { id: 'fee', label: t`第二段手续费`, value: display(quote.conversion.fees), hint: quote.quote },
                { id: 'rest', label: t`结余`, value: display(quote.conversion.remainder), hint: quote.quote },
              ]}
            />
          )}
          {!quote.legs.length ? (
            <p role="status">{t`可用资金、持仓或限价内深度不足`}</p>
          ) : (
            <>
              {quote.blocked ? (
                <p role="status">
                  {quote.blocked === 'partial' ? t`未满足全量要求，未提交` : t`低于最低换入量，未提交`}
                </p>
              ) : (
                <div className="kc-book-tools">
                  <Button
                    size="sm"
                    variant="primary"
                    data-action="route-fill"
                    disabled={!available || locked || !seconds}
                    onClick={() => confirm(quote)}
                  >
                    {quote.conversion
                      ? t`确认模拟兑换`
                      : quote.unfilled === '0'
                        ? t`确认模拟成交`
                        : t`仅成交已分配数量`}
                  </Button>
                  {seconds ? t`${seconds} 秒内有效` : t`报价已失效，请重新询价`}
                </div>
              )}
              {drill.state.account && (
                <div className="kc-book-tools">
                  <Button size="sm" onClick={drill.clear}>{t`显示全部档位`}</Button>
                  {label(drill.state.account)} · {t`仅筛选明细，确认仍按整笔报价`}
                </div>
              )}
              <ListTable
                label={t`逐档路由`}
                rows={drill.rows([...quote.legs, ...(quote.conversion?.legs ?? [])])}
                rowId={(_, i) => String(i)}
                columns={[
                  { id: 'account', label: t`场所`, width: 120, cell: (r) => label(r.account) },
                  { id: 'instrument', label: t`品种`, width: 140, cell: (r) => r.instrument },
                  { id: 'price', label: t`价格`, width: 85, cell: (r) => r.price },
                  { id: 'quantity', label: t`数量`, width: 75, cell: (r) => r.qty },
                  { id: 'fee', label: t`费用`, width: 105, cell: (r) => display(r.fee) },
                ]}
              />
            </>
          )}
        </>
      )}
      {history.length > 1 && (
        <div className="kc-book-tools">
          <SearchSelect
            label={t`历史路由回报`}
            value={reference ?? null}
            onValue={setLast}
            options={history.map((id) => ({ id, text: id }))}
            placeholder={t`选择路由`}
            searchPlaceholder={t`搜索路由号`}
            empty={t`没有匹配的路由`}
            width={250}
          />
        </div>
      )}
      {!!receipts.length && (
        <ListTable
          label={t`路由成交回报`}
          rows={receipts}
          rowId={(r) => r.id}
          columns={[
            { id: 'account', label: t`场所`, width: 120, cell: (r) => label(r.accountId) },
            { id: 'instrument', label: t`品种`, width: 140, cell: (r) => r.instrument },
            { id: 'side', label: t`方向`, width: 60, cell: (r) => (r.side === 'buy' ? t`买入` : t`卖出`) },
            { id: 'price', label: t`成交价`, width: 80, cell: (r) => r.price },
            { id: 'qty', label: t`成交量`, width: 75, cell: (r) => r.qty },
            {
              id: 'fee',
              label: t`实收费用`,
              width: 110,
              cell: (r) => r.fees.map((f) => display(f.amount) + ' ' + f.currency).join(' + ') || '0',
            },
          ]}
        />
      )}
    </section>
  )
}
