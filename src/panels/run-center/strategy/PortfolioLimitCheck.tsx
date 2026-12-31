// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { PaperTransferLedger } from './PaperTransferLedger'
import { useLingui } from '@lingui/react/macro'
import { parseDec, type Account, type BookInput, type BookLeaf } from '@katanaview/ledger'
import { limitName, type AccountRiskView } from '../../../execution/risk'
import { TextInput } from '../../../ui/TextInput'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { commonQuote, engineSpecIndex, engineTerms, symbolRef, type EngineDirectory } from '../../kit/engine-symbol'
import { ListTable } from '../../kit/table/ListTable'
import type { strategyLots } from '../../ledger-tables/strategy-lots'
import { allocatedNotional } from './portfolio-capital'
import {
  accountProjections,
  instanceProjections,
  instrumentScope,
  sameStrategyPositions,
  routeEligibility,
  transferTrial,
  transferCandidates,
  type StrategyChecks,
  transferPreview,
  type TransferSource,
  type projectLimit,
} from './portfolio-limit-check'
import type { StrategyInstance } from './types'

type Props = {
  sources: TransferSource[]
  gate: (a: Account) => boolean
  accounts: Account[]
  codes: ReadonlyMap<string, string>
  input: BookInput
  directory?: EngineDirectory
  leaves: BookLeaf[]
  split: ReturnType<typeof strategyLots>
  instances: readonly StrategyInstance[]
  risk: ReadonlyMap<string, AccountRiskView>
  permission: (a: Account) => string
  picked: string
  onPick: (account: string) => void
}

export function PortfolioLimitCheck({
  sources,
  gate,
  accounts,
  codes,
  input,
  directory,
  leaves,
  split,
  instances,
  risk,
  permission,
  picked,
  onPick,
}: Props) {
  const { t } = useLingui()
  const [wanted, setWanted] = useState(() =>
    symbolRef(leaves.find((l) => l.account.id === picked)?.instrument ?? leaves[0]?.instrument ?? ''),
  )
  const [notional, setNotional] = useState('0')
  const [loss, setLoss] = useState('0')
  const active = new Set(accounts.map((a) => a.id))
  const symbols = [
    ...new Set(
      [
        ...leaves.filter((l) => l.account.id === picked).map((l) => l.instrument),
        ...leaves.map((l) => l.instrument),
        ...input.liveOrders.filter((o) => active.has(o.accountId)).map((o) => o.instrument),
        ...instances.flatMap((i) => (i.ledgerAccountId && active.has(i.ledgerAccountId) ? i.symbols : [])),
      ].map(symbolRef),
    ),
  ]
  const ref = symbols.includes(wanted) ? wanted : symbols[0]
  const specs = engineSpecIndex(input.specs.values())
  const currency = ref ? (engineTerms(ref, directory, specs)?.quote ?? null) : null
  const candidates = transferCandidates(sources.filter((s) => active.has(s.account.id)))
  const model = useTransfer(candidates, risk, picked, currency)
  if (!ref)
    return (
      <>
        <TransferCalculator model={model} codes={codes} />
        <div className="kc-cost-note">{t`没有持仓、在途委托或已登记的模拟策略品种`}</div>
      </>
    )
  const change = { currency, notional, loss }
  const category = input.classOf(ref) ?? directory?.get(ref)?.category ?? null
  const rows = accounts.map((account) => {
    const scope = instrumentScope(account, instances, ref, category)
    const projections = accountProjections(account, risk.get(account.id), change)
    const match = scope.paper ? scope.paperMatch : scope.linked.length ? scope.selected.length > 0 : null
    const checks: StrategyChecks[] = []
    const entries = projections.map(({ limit, result, enforced }) => ({
      account,
      owner: enforced ? t`网关执行` : t`仅监测`,
      label: limitName(limit.kind),
      unit: account.currency,
      cap: limit.value,
      result: match === false ? null : result,
    }))
    const parts = leaves.filter((l) => l.account.id === account.id).flatMap(split)
    const unknown = parts.some((p) => p.owner.kind === 'unknown' || (p.owner.kind === 'strategy' && !p.owner.name))
    for (const i of scope.paperMatch === false ? [] : scope.selected) {
      const quote = commonQuote(i.symbols, directory, specs)
      const owned = parts.filter((p) => p.owner.kind === 'strategy' && p.owner.name === i.id).map((p) => p.leaf)
      const exact =
        scope.linked.filter((x) => x.id === i.id).length === 1 &&
        sameStrategyPositions(owned, i.positions, i.rawQuantitySymbols)
      const gross = quote && !unknown && exact ? (allocatedNotional(owned, input.specs, quote)?.gross ?? null) : null
      const { order, position, drawdown } = instanceProjections(i, change, quote, gross)
      checks.push({ order, position, drawdown, limits: i.limits })
      const row = { account, owner: i.id, unit: quote ?? '—' }
      entries.push(
        { ...row, label: t`单笔名义`, cap: i.limits?.maxNotional ?? '—', result: order },
        { ...row, label: t`持仓名义`, cap: i.limits?.maxPositionNotional ?? '—', result: position },
        {
          ...row,
          label: t`回撤线`,
          unit: i.drawdownLine?.currency ?? '—',
          cap: i.drawdownLine?.stop ?? i.limits?.drawdownStop ?? '—',
          result: drawdown,
        },
      )
    }
    const context = { match, gate: gate(account), risk: risk.get(account.id), checks }
    const source = candidates.find((s) => s.account.id === account.id && s.currency === currency)
    const adjusted =
      model.steps.find((s) => s.phase === model.phase && s.account.id === account.id && s.currency === currency) ??
      source
    const trial = adjusted ? transferTrial(adjusted, change, context) : null
    const route = trial?.route ?? routeEligibility(undefined, match, context.gate, context.risk, notional)
    return { account, scope, match, context, route, cash: trial?.cash, gap: trial?.gap, entries } as const
  })
  const items = rows.flatMap((r) => r.entries.map((e) => ({ ...e, gap: e.unit === currency ? r.gap : null })))
  const routeText = {
    strategy: t`策略名义超限`,
    drawdown: t`触及回撤线`,
    gate: t`通道不可用`,
    outside: t`范围外`,
    unknown: t`范围待核`,
    funds: t`可用待核`,
    risk: t`风控未通过`,
    amount: t`待输入金额`,
    short: t`可用不足`,
    limit: t`敞口超限`,
    candidate: t`模拟候选`,
  }
  const accountName = (a: Account) => (codes.get(a.id) ?? '') + ' · ' + a.name
  const verdict = (r: ReturnType<typeof projectLimit>) =>
    !r ? t`无法核对` : r.state === 'over' ? t`超过上限` : r.state === 'at' ? t`正好到线` : t`尚有余量`
  return (
    <>
      <div className="kc-cost-chips">
        <Select
          label={t`试算品种`}
          width={172}
          value={ref}
          options={symbols.map((s) => [s, s] as const)}
          onValue={(v) => {
            setWanted(v)
            setNotional('0')
            setLoss('0')
          }}
        />
        <label>
          {t`新增名义金额`} · {currency ?? '—'}{' '}
          <TextInput
            size="sm"
            aria-label={t`新增名义金额`}
            inputMode="decimal"
            value={notional}
            onChange={(e) => setNotional(e.target.value)}
          />
        </label>
        <label>
          {t`新增亏损`} · {currency ?? '—'}{' '}
          <TextInput
            size="sm"
            aria-label={t`新增亏损`}
            inputMode="decimal"
            value={loss}
            onChange={(e) => setLoss(e.target.value)}
          />
        </label>
      </div>
      <div className="kc-cost-note">
        {!currency
          ? t`品种计价币不明，无法试算`
          : ![notional, loss].every((s) => parseDec(s)?.gte(0))
            ? t`请输入非负金额`
            : t`只读试算。按同向加仓、独立增加亏损核对原币限额。品种范围不代表下单授权。`}
      </div>
      <ListTable
        label={t`模拟账户交易范围`}
        rows={rows}
        rowId={(r) => r.account.id}
        columns={[
          {
            id: 'account',
            label: t`账户`,
            width: 175,
            cell: (r) => (
              <Button size="sm" onClick={() => onPick(r.account.id)}>
                {accountName(r.account)}
              </Button>
            ),
          },
          {
            id: 'scope',
            label: t`市场范围`,
            width: 121,
            cell: (r) =>
              r.scope.paper === 'ashare'
                ? t`A 股模拟盘`
                : r.scope.paper === 'crypto'
                  ? t`加密模拟盘`
                  : r.scope.linked.length
                    ? t`策略申报品种`
                    : t`未报告`,
          },
          {
            id: 'match',
            label: t`品种匹配`,
            width: 104,
            cell: (r) => (r.match === null ? t`未报告` : r.match ? t`匹配` : t`范围外`),
          },
          { id: 'gate', label: t`网关状态`, width: 116, cell: (r) => permission(r.account) },
          { id: 'route', label: t`路由资格`, width: 113, cell: (r) => routeText[r.route] },
          { id: 'cash', label: t`现金试算额度`, width: 130, cell: (r) => r.cash?.toFixed() ?? '—' },
          {
            id: 'strategies',
            label: t`涉及策略`,
            width: 242,
            cell: (r) => r.scope.selected.map((i) => i.id).join(' / ') || '—',
          },
        ]}
      />
      <TransferCalculator
        model={model}
        codes={codes}
        link={(step) => {
          const context = rows.find((r) => r.account.id === step.account.id)?.context
          const trial = context && transferTrial(step, change, context)
          return trial
            ? {
                route: routeText[trial.route],
                notional: trial.notional?.toFixed(),
                gap: trial.gap?.toFixed(),
                drawdown: trial.drawdown?.toFixed(),
              }
            : null
        }}
      />
      {!items.length ? (
        <div className="kc-cost-note">{t`当前账户未报告适用限额`}</div>
      ) : (
        <ListTable
          label={t`模拟限额临界值`}
          rows={items}
          rowId={(_, i) => String(i)}
          columns={[
            { id: 'account', label: t`账户`, width: 138, cell: (r) => accountName(r.account) },
            { id: 'owner', label: t`限额来源`, width: 122, cell: (r) => r.owner },
            { id: 'limit', label: t`限额`, width: 111, cell: (r) => r.label },
            { id: 'verdict', label: t`试算结果`, width: 100, cell: (r) => verdict(r.result) },
            { id: 'unit', label: t`币种`, width: 76, cell: (r) => r.unit },
            { id: 'before', label: t`当前`, width: 104, cell: (r) => r.result?.value.toFixed() ?? '—' },
            { id: 'after', label: t`试算后`, width: 114, cell: (r) => r.result?.after.toFixed() ?? '—' },
            { id: 'cap', label: t`上限`, width: 110, cell: (r) => r.cap },
            { id: 'remaining', label: t`余量`, width: 112, cell: (r) => r.result?.remaining.toFixed() ?? '—' },
            { id: 'shortfall', label: t`名义缺口`, width: 115, cell: (r) => r.gap?.toFixed() ?? '—' },
          ]}
        />
      )}
    </>
  )
}

function useTransfer(sources: TransferSource[], risk: Props['risk'], picked: string, quote: string | null) {
  const [phase, setPhase] = useState('before')
  const [open, setOpen] = useState(false)
  const [unit, setUnit] = useState('')
  const [sender, setSender] = useState('')
  const [target, setTarget] = useState('')
  const [entered, setEntered] = useState<{ key: string; amount: string }>({ key: '', amount: '' })
  const units = [...new Set(sources.map((s) => s.currency))]
  const currency = units.includes(unit)
    ? unit
    : (units.find((u) => u === quote && sources.filter((s) => s.currency === u).length > 1) ??
      units.find((u) => sources.filter((s) => s.currency === u && s.balance).length > 1) ??
      sources.find((s) => s.account.id === picked)?.currency ??
      units[0])
  const same = sources.filter((s) => s.currency === currency)
  const from =
    same.find((s) => s.account.id === sender) ??
    same.find((s) => s.account.id === picked && s.balance) ??
    same.find((s) => s.balance) ??
    same[0]
  const others = same.filter((s) => s.account.id !== from?.account.id)
  const to = others.find((s) => s.account.id === target) ?? others.find((s) => s.balance) ?? others[0]
  const key = JSON.stringify([currency, from?.account.id, to?.account.id])
  const amount = key === entered.key ? entered.amount : ''
  const setAmount = (next: string) => {
    setEntered({ key, amount: next })
    setPhase('before')
  }
  const result = open && from && to ? transferPreview(from, to, amount, risk) : null
  const steps = result?.reason === null ? result.steps : []
  return {
    open,
    setOpen,
    phase,
    setPhase,
    units,
    currency,
    setUnit,
    from,
    to,
    same,
    others,
    setSender,
    setTarget,
    amount,
    setAmount,
    result,
    steps,
    quote,
  }
}

type TransferLink = (s: TransferSource) => { route: string; notional?: string; gap?: string; drawdown?: string } | null
function TransferCalculator({
  model,
  codes,
  link,
}: {
  model: ReturnType<typeof useTransfer>
  codes: Props['codes']
  link?: TransferLink
}) {
  const { t } = useLingui()
  const {
    open,
    setOpen,
    phase,
    setPhase,
    units,
    currency,
    setUnit,
    from,
    to,
    same,
    others,
    setSender,
    setTarget,
    amount,
    setAmount,
    result,
    quote,
  } = model
  const option = ({ account }: TransferSource) =>
    [account.id, (codes.get(account.id) ?? '') + ' · ' + account.name] as const
  const messages = {
    scope: t`请选择两个独立的同币种模拟账户`,
    unreported: t`两端可用余额未核实，不能试算调拨`,
    amount: t`请输入大于零的调拨金额`,
    short: t`转出账户可用余额不足`,
  }
  const phases = { before: t`调拨前`, pending: t`在途`, settled: t`到账` }
  return (
    <>
      <div className="kc-cost-chips">
        <Button
          size="sm"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
            setPhase('before')
          }}
        >
          {open ? t`收起调拨试算` : t`模拟资金调拨`}
        </Button>
        {open && (
          <>
            {currency && (
              <Select
                label={t`调拨原币`}
                width={90}
                value={currency}
                options={units.map((u) => [u, u] as const)}
                onValue={(v) => {
                  setUnit(v)
                  setSender('')
                  setTarget('')
                  setAmount('')
                }}
              />
            )}
            {from && (
              <>
                {t`转出`}
                <Select
                  label={t`转出模拟账户`}
                  width={145}
                  value={from.account.id}
                  options={same.map(option)}
                  onValue={(v) => {
                    setSender(v)
                    setTarget('')
                    setAmount('')
                  }}
                />
              </>
            )}
            {to && (
              <>
                {t`转入`}
                <Select
                  label={t`转入模拟账户`}
                  width={145}
                  value={to.account.id}
                  options={others.map(option)}
                  onValue={(v) => {
                    setTarget(v)
                    setAmount('')
                  }}
                />
              </>
            )}
            <label>
              {t`模拟调拨金额`}
              <TextInput
                size="sm"
                aria-label={t`模拟调拨金额`}
                value={amount}
                inputMode="decimal"
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          </>
        )}
      </div>
      {open && currency && from?.account.source === 'paper' && to?.account.source === 'paper' && (
        <PaperTransferLedger
          key={JSON.stringify([from.account.id, to.account.id, currency])}
          from={from.account.id}
          to={to.account.id}
          currency={currency}
          amount={amount}
        />
      )}
      {open &&
        (!result || result.reason ? (
          <div className="kc-cost-note">{result?.reason ? messages[result.reason] : t`没有第二个同币种模拟账户`}</div>
        ) : (
          <>
            <div className="kc-cost-note">{t`在途只冻结转出端，到账才增加转入端可用。现金试算额度取可用与有效总敞口剩余额度的较小值，不含杠杆和授信。`}</div>
            {link && currency === quote ? (
              <div className="kc-cost-chips">
                <Select
                  label={t`调拨联动阶段`}
                  width={104}
                  value={phase}
                  options={Object.entries(phases)}
                  onValue={setPhase}
                />
                <span>{t`按所选阶段核对现金。调拨不计入盈亏，回撤余量取涉及策略的最小值。`}</span>
              </div>
            ) : (
              <div className="kc-cost-note">{t`调拨币种与试算品种未匹配，仅核对原币资金`}</div>
            )}
            <ListTable
              label={t`模拟调拨资金变化`}
              rows={result.steps.map((s) => ({ ...s, trial: link?.(s) }))}
              rowId={(r) => r.phase + '-' + r.account.id}
              columns={[
                { id: 'phase', label: t`阶段`, width: 85, cell: (r) => phases[r.phase] },
                {
                  id: 'side',
                  label: t`方向`,
                  width: 71,
                  cell: (r) => (r.account.id === from?.account.id ? t`转出` : t`转入`),
                },
                { id: 'account', label: t`账户`, width: 157, cell: (r) => option(r)[1] },
                { id: 'unit', label: t`原币`, width: 88, cell: (r) => r.currency },
                { id: 'free', label: t`可用`, width: 119, cell: (r) => r.balance.available.toFixed() },
                { id: 'locked', label: t`冻结`, width: 119, cell: (r) => r.balance.frozen?.toFixed() ?? '—' },
                { id: 'cap', label: t`现金试算额度`, width: 143, cell: (r) => r.capacity?.toFixed() ?? '—' },
                { id: 'route', label: t`路由资格`, width: 130, cell: (r) => r.trial?.route ?? '—' },
                { id: 'notional', label: t`试算名义`, width: 111, cell: (r) => r.trial?.notional ?? '—' },
                { id: 'gap', label: t`名义缺口`, width: 111, cell: (r) => r.trial?.gap ?? '—' },
                { id: 'drawdown', label: t`回撤余量`, width: 111, cell: (r) => r.trial?.drawdown ?? '—' },
              ]}
            />
          </>
        ))}
    </>
  )
}
