// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { openSourceIds } from '../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { useDirectory, useLiveQuotes } from '../../connections/sources/data-sources'
import { formatMoneyAmount, accountCode } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { parseSort } from '../kit/table/data-table-model'
import { DataTable } from '../kit/table/DataTable'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { TARGET_MODES, type TargetMode, type TargetPortfolio } from '../kit/order/targets'
import { textOptions } from '../../i18n/text'
import type { PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { usePositionBookInput } from '../ledger-tables/use-book-input'
import { buildRebalance, specFromDirectory, tradeRules, type Rebalance, type RebalanceSummary } from './rebalance'
import { rebalanceColumns } from './rebalance-columns'
import { barScale, deskRows, pct, driftText, type DeskRow, type DeskView } from './rebalance-rows'

// 再平衡台（RebalanceDesk，#337）：目标组合 vs 当前组合，差多少、怎么下。算法见 rebalance.ts，列见 rebalance-columns.tsx。
// 点资产行：同联动组的图换到那个品种；点「n 项阈值内」：展开 / 折叠。这里没有执行按钮：交易清单只是草稿，
// 「生成篓子」交给篓子单（OrderBasket，下一张票），这一版不可点。下单永远只经 Execution Gateway（决策记录 0006）。

const columnIds = [
  'instrument',
  'bars',
  'actual',
  'inflight',
  'projected',
  'targetQty',
  'target',
  'delta',
  'drift',
  'trade',
]

function Foot({ summary, multi, hint }: { summary: RebalanceSummary; multi: boolean; hint: boolean }) {
  const turnover = pct(summary.turnover)
  return (
    <div className="kc-pb-foot">
      <span>{t({ message: `${plural(summary.trades, { other: '# 笔' })}`, context: '交易' })}</span>
      <span>{t`${plural(summary.accounts, { other: '# 个账户' })}`}</span>
      <span title={t({ message: '买卖成交额合计 ÷ 基数', context: 'tooltip' })}>{t`换手 ${turnover}`}</span>
      <span
        title={
          summary.fee
            ? t({ message: '按费率表估的，不是实际扣费', context: 'tooltip' })
            : t({ message: '来源缺失：现在没有费率表（市场规则 #305 落地后接入），不编数', context: 'tooltip' })
        }
      >
        {t`费用估`}{' '}
        {summary.fee ? (
          <>
            <b>{formatMoneyAmount(summary.fee.amount, summary.fee.currency)}</b>
            <span className="kc-pb-tag is-est">{t`估算`}</span>
          </>
        ) : (
          <b>—</b>
        )}
      </span>
      <span
        title={t({ message: '再平衡后（Projected + 交易清单）对目标的最大剩余漂移，单位百分点', context: 'tooltip' })}
      >
        {t`再平衡后最大漂移`}{' '}
        <b>{summary.maxDriftAfter === null ? '—' : driftText(summary.maxDriftAfter).replace(/^\+/, '')}</b>
      </span>
      <span className="kc-pb-sum">
        <Button
          size="sm"
          disabled
          title={t({
            message:
              '篓子单（OrderBasket）是下一张票，还没做。这里只出交易清单，没有执行按钮：下单只经 Execution Gateway（决策记录 0006）',
            context: 'tooltip',
          })}
        >
          {t`生成篓子 →`}
        </Button>
      </span>
      <span className="kc-pb-hint">
        {t`整手取品种交易规则或台账规格的数量步长 · 可卖按交收规则 · 涨跌停价要行情带昨收，没有就不显示 · 费率未接入，不编数`}
        {multi ? t` · 多账户按现有仓位分，新建仓待选账户` : ''}
      </span>
      {hint && (
        <span className="kc-pb-hint">{t`没联动：给再平衡台和图表选同一个联动组，点一行就在那张图上打开。`}</span>
      )}
    </div>
  )
}

export function RebalanceBody({ ctx }: { ctx: PanelContext }) {
  useLingui()
  const host = usePanelHost()
  const targets = useSelector(host.store, (state) => state.prefs.targets)
  const chosen = typeof ctx.settings.target === 'string' ? ctx.settings.target : ''
  const target: TargetPortfolio | null = targets.find((entry) => entry.id === chosen) ?? targets[0] ?? null
  const extra = useMemo(() => (target ? target.items.map((item) => item.instrument) : []), [target])
  const input = usePositionBookInput(extra)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  // 目标里还没持有过的新品种台账里没有规格：用品种目录补（现货 / 永续 / 交割合约），目录也没有就是「无规格」
  const book = useMemo(() => {
    const specs = new Map(input.specs)
    for (const instrument of extra) {
      const found = directory?.byRef.get(instrument)
      const made = found && !specs.has(instrument) ? specFromDirectory(found) : null
      if (made) specs.set(instrument, made)
    }
    return { ...input, specs }
  }, [input, directory, extra])

  // 取交易规则的时刻：整手不随时段变，打开面板时取一次就够
  const [openedAt] = useState(() => Date.now())
  // 涨跌停要昨收：行情（Quote24h.prevClose）经服务进前端，没有昨收的品种不算涨跌停价
  const quoteRefs = useMemo(
    () => [...new Set([...book.positions.map((position) => position.instrument), ...extra])],
    [book.positions, extra],
  )
  const quotes = useLiveQuotes(quoteRefs, connections)
  const rules = useMemo(
    () =>
      tradeRules(
        book.specs,
        (ref) => directory?.byRef.get(ref),
        openedAt,
        (ref) => quotes.get(ref)?.prevClose,
      ),
    [book.specs, directory, openedAt, quotes],
  )
  const threshold = typeof ctx.settings.threshold === 'number' ? ctx.settings.threshold : 1.5
  const result: Rebalance | null = useMemo(
    () => (target ? buildRebalance({ book, target, rules, threshold }) : null),
    [book, target, rules, threshold],
  )
  const [foldOpen, setFoldOpen] = useState(false)
  const sort = parseSort(ctx.settings.sort, columnIds)

  const view: DeskView | null = useMemo(
    () =>
      target && result
        ? {
            mode: target.mode,
            scale: barScale(result.rows, result.summary.cashTarget),
            accounts: target.accountIds.length,
            commit: (instrument, raw) =>
              raw === null || raw === ''
                ? host.targetAction({ type: 'removeItem', id: target.id, instrument })
                : host.targetAction({ type: 'setItem', id: target.id, instrument, value: raw }),
            reweight: (instrument, percent) =>
              host.targetAction({ type: 'reweight', id: target.id, instrument, value: percent }),
            lock: (instrument, locked) => host.targetAction({ type: 'lockItem', id: target.id, instrument, locked }),
          }
        : null,
    [target, result, host],
  )
  const rows: DeskRow[] = useMemo(
    () => (result && view ? deskRows(result, { sort, foldOpen, view, showCash: true }) : []),
    // oxlint-disable-next-line react/exhaustive-deps
    [result, view, sort?.id, sort?.desc, foldOpen],
  )

  const targetName = target?.name ?? ''
  const setTarget = (id: string) => ctx.dispatch({ type: 'set', key: 'target', value: id })
  const addCurrent = () => {
    if (target && ctx.instance.symbol)
      host.targetAction({ type: 'setItem', id: target.id, instrument: ctx.instance.symbol, value: '0' })
  }
  const open = (row: DeskRow) => {
    if (row.kind === 'fold') setFoldOpen(!foldOpen)
    else if (row.kind === 'asset' && row.row.instrument !== ctx.instance.symbol)
      ctx.dispatch({ type: 'symbol', symbol: row.row.instrument })
  }

  return (
    <LedgerFrame ctx={ctx}>
      {input.accounts.length === 0 ? (
        <NoAccountsHint />
      ) : !target || !result || !view ? (
        <PanelState
          title={t`还没有目标组合`}
          actions={
            <Button variant="primary" onClick={() => ctx.openPanelDialog('newTarget')}>
              {t`新建目标组合…`}
            </Button>
          }
        >
          <p>
            {t`目标组合是你想要的仓位：手填目标权重或目标数量，再平衡台拿它跟当前仓位比，算出差多少、怎么下。它是计划，不是当前仓位，也不进台账。`}
          </p>
        </PanelState>
      ) : (
        <>
          <div className="kc-pb-bar kc-rb-bar">
            <Segmented
              size="sm"
              label={t`模式`}
              value={target.mode}
              options={textOptions(TARGET_MODES)}
              onValue={(mode) => host.targetAction({ type: 'setMode', id: target.id, mode: mode as TargetMode })}
              disabled={
                target.items.length > 0
                  ? Object.fromEntries(
                      TARGET_MODES.filter(([id]) => id !== target.mode).map(([id]) => [
                        id,
                        t({
                          message: '权重和数量不能互转，换模式会清空目标项：先把目标项删光，或新建一个目标组合',
                          context: 'tooltip',
                        }),
                      ]),
                    )
                  : undefined
              }
            />
            <span className="kc-pb-bar-label">{t`目标来源`}</span>
            <Select
              label={t`目标组合`}
              width={150}
              value={target.id}
              options={targets.map((entry) => [entry.id, entry.name] as const)}
              onValue={setTarget}
            />
            <span
              className="kc-pb-tag"
              title={t({ message: '目标来源：手填。优化 run 当来源等 Lab 有了再接', context: 'tooltip' })}
            >
              {t`手动`}
            </span>
            <span className="kc-pb-bar-label">{t`阈值 ±`}</span>
            <NumberInput
              size="sm"
              label={t`漂移阈值`}
              value={threshold}
              min={0}
              max={50}
              step={0.5}
              unit="%"
              width={72}
              onValue={(value) => ctx.dispatch({ type: 'set', key: 'threshold', value })}
            />
            <Button size="sm" onClick={() => ctx.openPanelDialog('newTarget')}>
              {t`新建…`}
            </Button>
            <Button size="sm" onClick={() => ctx.openPanelDialog('editTarget')}>
              {t`编辑…`}
            </Button>
            <Button
              size="sm"
              disabled={!ctx.instance.symbol || target.items.some((item) => item.instrument === ctx.instance.symbol)}
              title={t({
                message: '在联动的自选或图表里选一个品种，再点这里把它加进目标（目标先写 0，到表里改）',
                context: 'tooltip',
              })}
              onClick={addCurrent}
            >
              {t`+ 当前品种`}
            </Button>
            <span className="kc-pb-set" aria-label={t`目标组合的账户范围`}>
              {t`账户`}
              {target.accountIds.map((id) => (
                <span key={id} className="kc-pb-set-item">
                  <span className="kc-pb-acc">
                    {accountCode(
                      Math.max(
                        0,
                        input.accounts.findIndex((entry) => entry.id === id),
                      ),
                    )}
                  </span>
                </span>
              ))}
              <span
                title={t({
                  message: '基数 = 范围内带行情的现货 / 股票仓位市值；台账没有现金数据，不含现金',
                  context: 'tooltip',
                })}
              >
                {t`基数`}{' '}
                <b>{result.summary.base === null ? '—' : formatMoneyAmount(result.summary.base, target.currency)}</b>{' '}
                {target.currency}
              </span>
              {result.summary.base !== null && (
                <span
                  className="kc-pb-tag is-est"
                  title={t({ message: '用实时价算出来的，不是对账后的数', context: 'tooltip' })}
                >
                  {t`估算`}
                </span>
              )}
            </span>
          </div>
          {rows.length === 1 && rows[0].kind === 'cash' ? (
            <PanelState title={t`目标组合和范围内的账户都是空的`}>
              <p>
                {t`在联动的自选或图表里选一个品种，点「+ 当前品种」把它加进目标；范围内有仓位的品种会自动出现在表里，在 Target 里敲目标。`}
              </p>
            </PanelState>
          ) : (
            <DataTable
              ctx={ctx}
              columns={rebalanceColumns}
              rows={rows}
              rowId={(row) => row.id}
              label={t`再平衡台 · ${targetName}`}
              exportName="rebalance"
              defaultSort="drift:desc"
              presorted
              rowTree={(row) => ({ level: row.level, expanded: row.kind === 'fold' ? row.expanded : undefined })}
              rowClass={(row) =>
                `kc-pb-row kc-rb-row is-${row.kind}${row.kind === 'asset' && row.level === 2 ? ' is-leaf' : ''}${row.kind === 'cash' ? ' is-cash' : ''}`
              }
              onOpen={open}
              isOpened={(row) => row.kind === 'asset' && row.row.instrument === ctx.instance.symbol}
              panelMenu={() => [
                ...blankEntries(ctx),
                { type: 'separator' },
                {
                  type: 'item',
                  label: foldOpen ? t`折叠阈值内` : t`展开阈值内`,
                  onSelect: () => setFoldOpen(!foldOpen),
                },
              ]}
              foot={
                <Foot
                  summary={result.summary}
                  multi={target.accountIds.length > 1}
                  hint={ctx.instance.group === null}
                />
              }
            />
          )}
        </>
      )}
    </LedgerFrame>
  )
}
