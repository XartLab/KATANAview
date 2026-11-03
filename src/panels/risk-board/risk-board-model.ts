// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { type AccountRiskView, LIMIT_INFO, type Level, type LimitKind } from '../../execution/risk'
import type { Account } from '@katanaview/ledger'
import { currentText, isEstimate, limitText, lockBrief, ACTION_NAMES } from '../ledger-tables/loss-limits-model'

// 风险看板的格子（决策记录 0021，#338，设计卡 RiskBoard）：每条限额一格。把 Gateway 给的各账户的风险视图排成「最该看的在前」。
// 设计卡的六条默认限额里，只有台账能算的在这里（总名义敞口、Top-1 集中度，再加日亏等）；保证金、行业集中度、VaR、日内回撤没有数据源，不画占位（决策记录 0005）。

/** 一屏最多的格子（设计卡：≤ 8 格，超过的去表格）。 */
export const MAX_CELLS = 8

export type RiskCell = {
  key: string
  accountId: string
  /** 账户短码（A、B…），和仓位簿一样。 */
  code: string
  accountName: string
  kind: LimitKind
  name: string
  /** 当前值的字；算不出是 null。 */
  current: string | null
  limitText: string
  usage: number | null
  level: Level
  estimate: boolean
  actionText: string
  /** 这个账户的单是不是在软件里下的：不是的只显示、拦不住。 */
  enforced: boolean
  /** 这条限额现在把账户锁住了。 */
  locking: boolean
  note: string | null
}

const RANK: Record<Level, number> = { breached: 0, near: 1, ok: 2 }

export type RiskBoardModel = {
  cells: RiskCell[]
  /** 排不下的格子数（去风险管理里看）。 */
  hidden: number
  near: number
  breached: number
  /** 被限额锁住的账户（底行写）。 */
  locks: { code: string; accountName: string; text: string }[]
}

export function riskBoard(
  accounts: readonly Account[],
  views: ReadonlyMap<string, AccountRiskView>,
  codes: ReadonlyMap<string, string>,
): RiskBoardModel {
  const all: RiskCell[] = []
  const locks: RiskBoardModel['locks'] = []
  for (const account of accounts) {
    const view = views.get(account.id)
    if (!view) continue
    const code = codes.get(account.id) ?? '?'
    if (view.lock) locks.push({ code, accountName: account.name, text: lockBrief(view.lock) })
    for (const limit of view.limits) {
      const status = view.evaluation.statuses.find((item) => item.limit.kind === limit.kind)
      all.push({
        key: `${limit.kind}@${account.id}`,
        accountId: account.id,
        code,
        accountName: account.name,
        kind: limit.kind,
        name: LIMIT_INFO[limit.kind].name,
        current: status?.current != null ? currentText(limit.kind, status.current, account) : null,
        limitText: limitText(limit, account),
        usage: status?.usage ?? null,
        level: status?.level ?? 'ok',
        estimate: isEstimate(limit.kind),
        actionText: i18n._(ACTION_NAMES[limit.action]),
        enforced: view.enforced,
        locking: view.lock?.kind === limit.kind,
        note: status?.applicable === false ? status.note : null,
      })
    }
  }
  // 越限的在前，接近的其次，同档按使用度从高到低；稳定排序，使用度相同时保持账户与限额的原顺序
  const sorted = all
    .map((cell, index) => ({ cell, index }))
    .sort(
      (a, b) =>
        RANK[a.cell.level] - RANK[b.cell.level] || (b.cell.usage ?? -1) - (a.cell.usage ?? -1) || a.index - b.index,
    )
    .map((item) => item.cell)
  return {
    cells: sorted.slice(0, MAX_CELLS),
    hidden: Math.max(0, sorted.length - MAX_CELLS),
    near: all.filter((cell) => cell.level === 'near').length,
    breached: all.filter((cell) => cell.level === 'breached').length,
    locks,
  }
}

export const LEVEL_TEXT: Record<Level, MessageDescriptor> = { ok: msg`正常`, near: msg`接近`, breached: msg`越限` }
