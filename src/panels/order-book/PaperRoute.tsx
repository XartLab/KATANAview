import { useState } from 'react'
import { useDataLink } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec } from '@katanaview/ledger'
import type { PaperRouteProgress, PaperRouteQuote, TradingOpInput } from '@katanaview/market/wire/trading'
import { PaperRouteStatus } from './PaperRouteStatus'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { TextInput } from '../../ui/TextInput'
import { StatStrip } from '../../ui/StatStrip'
import { SearchSelect } from '../../ui/SearchSelect'
import { useNow } from '../../ui/use-now'
import { usePanelHost } from '../kit/host'
import { ListTable } from '../kit/table/ListTable'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { RouteDepth } from './RouteDepth'
import { RouteReceipts, type SubmittedRoute } from './RouteReceipts'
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
  const [retained, setRetained] = useState<PaperRouteQuote>()
  const [slot, setSlot] = useState<'first' | 'second'>('first')
  const [lag, setLag] = useState<Record<string, string>>({})
  const [progress, setProgress] = useState<PaperRouteProgress>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(() => new Map<string, SubmittedRoute>())
  const [singleVenue, setSingleVenue] = useState(false)
  const [requireFull, setRequireFull] = useState(false)
  const [minimum, setMinimum] = useState('')
  const drill = useDataLink(null)
  const available = connected && online && !busy
  const waiting = quote?.progress?.state === 'working' && now < quote.expires
  const editingDisabled = busy || waiting
  const venues = accounts
    .filter((a) => !excluded.includes(a.id))
    .map(({ id }) => ({
      account: id,
      instrument: instrument.ref,
      ...(caps[id]?.trim() ? { cap: caps[id]!.trim() } : {}),
      ...(lag[id]?.trim() ? { lagMs: Number(lag[id]) } : {}),
    }))
  const clear = () => {
    if (quote && quote.legs.length && !quote.blocked && quote.expires > now) void execution.releaseRoute(quote)
    setQuote(undefined)
    setProgress(undefined)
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
        slot,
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
  async function confirm(ticket: PaperRouteQuote, action?: TradingOpInput<'order.routeFill'>['action']) {
    setBusy(true)
    const saved = ticket === retained
    try {
      const result =
        action === 'release' ? await execution.releaseRoute(ticket) : await execution.fillRoute(ticket, action)
      if (saved) setRetained(undefined)
      else setQuote(undefined)
      if (result.ok) {
        const executed = result.route?.settled ?? ticket
        if (result.ids?.length)
          setSubmitted((previous) => new Map(previous).set(executed.id, { ticket: executed, ids: result.ids ?? [] }))
        if (!saved) {
          setProgress(result.route?.progress)
          setQuote(result.route?.next)
        }
        setMessage(
          action === 'release'
            ? t`报价已撤销，预占已释放`
            : result.route?.progress?.state === 'working'
              ? t`部分已成交，撤余确认前不改派`
              : result.route?.progress?.state === 'retry'
                ? result.route.next
                  ? t`已按余量重新询价`
                  : t`无其他可用场所，余量未成交`
                : t`模拟成交已记入台账`,
        )
      } else setMessage(result.message)
    } finally {
      setBusy(false)
    }
  }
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
            disabled={editingDisabled || (side === 'convert' && !pairs.length)}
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
          <Button size="sm" disabled={!available || waiting} onClick={setup}>{t`开通隔离模拟场所`}</Button>
          {t`补至 3 个模拟账户，每个 10 万`} {instrument.quote} · 10 / 6 / 8 bp
        </div>
      )}
      {!!optional.length && !editingDisabled && accounts.length < 16 && (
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
            disabled={editingDisabled}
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
            disabled={editingDisabled}
            aria-label={a.name + ' ' + t`模拟日额度`}
            placeholder={t`模拟日额度（可选）`}
            value={caps[a.id] ?? ''}
            onChange={(event) => {
              clear()
              setCaps({ ...caps, [a.id]: event.currentTarget.value })
            }}
          />
          {instrument.quote}
          <TextInput
            size="sm"
            inputMode="numeric"
            disabled={editingDisabled}
            aria-label={a.name + ' ' + t`行情延迟毫秒`}
            placeholder={t`延迟毫秒`}
            value={lag[a.id] ?? ''}
            onChange={(event) => {
              clear()
              setLag({ ...lag, [a.id]: event.currentTarget.value })
            }}
          />
        </div>
      ))}
      <div className="kc-book-tools">
        {t`数量`}
        <TextInput
          size="sm"
          inputMode="decimal"
          name="route-quantity"
          aria-label={t`路由数量`}
          disabled={editingDisabled}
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
          disabled={editingDisabled}
          aria-pressed={singleVenue}
          onClick={() => {
            clear()
            setSingleVenue(!singleVenue)
          }}
        >{t`仅选一个场所`}</Button>
        <Button
          size="sm"
          disabled={editingDisabled}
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
            disabled={editingDisabled}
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
          disabled={editingDisabled}
          placeholder={t`可选，按委托价过滤`}
          value={limit}
          onChange={(event) => {
            clear()
            setLimit(event.currentTarget.value)
          }}
        />
        <Button
          size="sm"
          data-action="route-quote"
          onClick={request}
          disabled={!available || waiting || !venues.length || !amount.trim() || (mode === 'convert' && !target)}
        >{t`获取可执行报价`}</Button>
      </div>
      {locked && <p role="status">{t`交易已锁，暂停确认`}</p>}
      {message && <p role="status">{message}</p>}
      {retained && (
        <div className="kc-book-tools">
          {t`保留报价`} · {retained.side === 'buy' ? t`买入` : t`卖出`} {retained.qty} {retained.base} · {t`预占`}{' '}
          {retained.side === 'buy' ? retained.total + ' ' + retained.quote : retained.qty + ' ' + retained.base}
          {retained.expires > now ? (
            <>
              <Button
                size="sm"
                disabled={!available || locked}
                onClick={() => confirm(retained)}
              >{t`确认保留报价`}</Button>
              <Button
                size="sm"
                disabled={!available}
                onClick={() => confirm(retained, 'release')}
              >{t`撤销保留报价`}</Button>
            </>
          ) : (
            <span>{t`保留报价已过期`}</span>
          )}
        </div>
      )}
      {progress && <PaperRouteStatus progress={progress} label={label} />}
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
              { id: 'reserved', label: t`其他报价预占`, width: 130, cell: (r) => r.reserved ?? '—' },
              { id: 'creditHeld', label: t`额度预占`, width: 108, cell: (r) => r.reservedCredit ?? '—' },
              { id: 'source', label: t`盘口来源`, width: 134, cell: (r) => r.source ?? '—' },
              {
                id: 'clock',
                label: t`来源延迟`,
                width: 110,
                cell: (r) => (r.observedAt == null ? '—' : quote.time - r.observedAt + ' ms'),
              },
              { id: 'unit', label: t`数量单位`, width: 86, cell: (r) => r.unit ?? '—' },
              { id: 'status', label: t`来源状态`, width: 98, cell: (r) => (r.stale ? t`过期已排除` : t`有效`) },
              { id: 'used', label: t`当日已用`, width: 90, cell: (r) => display(r.turnover) },
              { id: 'room', label: t`剩余额度`, width: 90, cell: (r) => (r.credit === null ? '—' : display(r.credit)) },
            ]}
          />
          <RouteDepth
            quote={quote}
            label={label}
            account={drill.state.account}
            onQuantity={(qty) => {
              if (editingDisabled) return
              clear()
              setAmount(qty)
            }}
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
          {quote.conversion?.balances && (
            <ListTable
              label={t`逐户兑换结算`}
              rows={quote.conversion.balances}
              rowId={(r) => r.account}
              columns={[
                { id: 'account', label: t`资金归属`, width: 135, cell: (r) => label(r.account) },
                { id: 'received', label: t`换出净收`, width: 154, cell: (r) => r.proceeds },
                { id: 'spent', label: t`换入含费支出`, width: 154, cell: (r) => r.spent },
                { id: 'remainder', label: t`中间币结余`, width: 154, cell: (r) => r.remainder },
                { id: 'qty', label: t`净换入量`, width: 120, cell: (r) => r.qty },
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
                  {waiting ? (
                    <Button
                      size="sm"
                      disabled={!available || locked || !seconds}
                      onClick={() => confirm(quote, 'cancel')}
                    >
                      {t`确认撤余并改派`}
                    </Button>
                  ) : (
                    <>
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
                      <Button
                        size="sm"
                        disabled={!available || !seconds}
                        onClick={() => confirm(quote, 'release')}
                      >{t`撤销报价`}</Button>
                      {!quote.conversion && !quote.progress && (!retained || retained.expires <= now) && (
                        <Button
                          size="sm"
                          disabled={!available || !seconds}
                          onClick={() => {
                            setRetained(quote)
                            setSlot(slot === 'first' ? 'second' : 'first')
                            setQuote(undefined)
                            setMessage('')
                            drill.clear()
                          }}
                        >{t`保留并另询一单`}</Button>
                      )}
                      {quote.conversion ? (
                        <Button
                          size="sm"
                          disabled={!available || !seconds || locked}
                          onClick={() => confirm(quote, 'failConversion')}
                        >{t`模拟第二段拒单`}</Button>
                      ) : quote.progress?.state === 'retry' ? (
                        <Button
                          size="sm"
                          disabled={!available || !seconds || locked}
                          onClick={() => confirm(quote, 'reject')}
                        >{t`模拟拒单并改派`}</Button>
                      ) : singleVenue && !requireFull && quote.unfilled === '0' && venues.length > 1 ? (
                        <Button
                          size="sm"
                          disabled={!available || !seconds || locked}
                          onClick={() => confirm(quote, 'partial')}
                        >{t`模拟首场所部分成交`}</Button>
                      ) : null}
                    </>
                  )}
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
      <RouteReceipts
        key={submitted.size}
        instrument={instrument.ref}
        accounts={new Map(accounts.map((a) => [a.id, a.name]))}
        submitted={submitted}
      />
    </section>
  )
}
