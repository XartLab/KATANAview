// SPDX-License-Identifier: AGPL-3.0-only
import {
  dec,
  planCorpActions,
  type Account,
  type Cashflow,
  type CorpEvent,
  type CorpSource,
  type InstrumentSpec,
  type Ledger,
  type LedgerAction,
  type LedgerResult,
  type Trade,
} from '@katanaview/ledger'

// 模拟盘的除权与分红（#2984，TSP P11）在网关里的那一半：哪些（账户，品种）要核对、把规划出来的公司行为经网关占下的适配器写入口写进台账。
// 规划是台账包的纯函数（corp-actions.ts），方案从哪来（数据集 cn.events、cn.adjustFactors）由服务取了交进来，这里不取数、不碰行情。
// 口径照 TSP paper.py 的盘后管道（settle_day，约 1157–1260 行：ETF 权益登记 → 股票除权与红利到账 → 定版净值，同一 symbol 同日只应用一次），
// 幂等由规划（同一（kind, key）不再记）与台账动作 corp.add（再写一次跳过）两层守。

/**
 * 一个要核对的（账户，品种）：held 是现在有没有持仓；unchecked 是最近一条「没核对上」的时刻（没有是 null）——
 * 那天取方案失败时有持仓，之后卖光了也还要补取（登记日的持仓享有，#2988 评审）。
 */
export type CorpTarget = { accountId: string; instrument: string; held: boolean; unchecked: number | null }

/** 服务取回来的这一个品种的方案：取到了（可能是空）或者没取到（原因原话与数据源）。 */
export type CorpEventsResult =
  | { ok: true; events: readonly CorpEvent[]; prevCloses: Readonly<Record<string, string>> }
  | { ok: false; reason: string; source: CorpSource }

export function createCorpRecorder(deps: { ledger: Ledger; write: (action: LedgerAction) => LedgerResult }) {
  const { ledger } = deps

  /** 模拟盘 A 股账户（没归档）里交易过的品种：有持仓或有没核对上的要取方案，别的只为卖出后补扣红利税。 */
  function targets(): CorpTarget[] {
    const out: CorpTarget[] = []
    const accounts = (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
      (account) => account.paper?.market === 'ashare' && account.archivedAt === null,
    )
    for (const account of accounts) {
      const held = new Set(
        ledger
          .derive()
          .positions(account.id)
          .filter((row) => dec(row.qty).gt(0))
          .map((row) => row.instrument),
      )
      const traded = new Set(
        (ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[]).map((t) => t.instrument),
      )
      const unchecked = new Map<string, number>()
      for (const flow of ledger.queryAll({ kind: 'cashflows', account: account.id }) as Cashflow[])
        if (flow.corp?.kind === 'unchecked')
          unchecked.set(flow.corp.instrument, Math.max(unchecked.get(flow.corp.instrument) ?? 0, flow.time))
      for (const instrument of [...traded].sort())
        out.push({
          accountId: account.id,
          instrument,
          held: held.has(instrument),
          unchecked: unchecked.get(instrument) ?? null,
        })
    }
    return out
  }

  /** 规划并写进台账；没有新的记录返回 0。写不进去（台账拒绝）返回台账的原因。 */
  function record(
    target: CorpTarget,
    found: CorpEventsResult,
    now: number,
    /** 只给这一刻之前的卖出补扣红利税（盘中跑时当天的卖出等盘后再扣）；不给是 now。 */
    taxBefore: number = now,
    /** 红利税记在哪一刻；不给是 now。 */
    taxAt: number = now,
  ): LedgerResult | { ok: true; added: 0 } {
    const account = ledger.queryAll({ kind: 'accounts' }).find((item) => (item as Account).id === target.accountId) as
      | Account
      | undefined
    if (!account) return { ok: true, added: 0 }
    const spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find(
      (item) => item.ref === target.instrument,
    )
    const trades = ledger.queryAll({ kind: 'trades', account: account.id, instrument: target.instrument }) as Trade[]
    const flows = (ledger.queryAll({ kind: 'cashflows', account: account.id }) as Cashflow[]).flatMap((flow) =>
      flow.corp && flow.instrument === target.instrument ? [{ ...flow, corp: flow.corp }] : [],
    )
    const plan = planCorpActions({
      instrument: target.instrument,
      tickSize: spec?.tickSize ?? '0.01',
      trades,
      flows,
      events: found.ok ? found.events : [],
      prevCloses: found.ok ? found.prevCloses : {},
      now,
      taxBefore,
      taxAt,
      unavailable: found.ok ? null : { reason: found.reason, source: found.source },
    })
    if (plan.trades.length + plan.flows.length === 0) return { ok: true, added: 0 }
    return deps.write({
      type: 'corp.add',
      account: account.id,
      trades: plan.trades.map((trade) => ({
        instrument: target.instrument,
        side: trade.side,
        qty: trade.qty,
        time: trade.time,
        corp: trade.corp,
      })),
      cashflows: plan.flows.map((flow) => ({
        instrument: target.instrument,
        time: flow.time,
        currency: account.currency,
        amount: flow.amount,
        corp: flow.corp,
      })),
    })
  }

  return { targets, record }
}

export type CorpRecorder = ReturnType<typeof createCorpRecorder>
