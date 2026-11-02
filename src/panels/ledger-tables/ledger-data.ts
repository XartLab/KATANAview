// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import type { Ledger } from '@katanaview/ledger'
import { downloadText } from '../kit/download'
import type { usePanelHost } from '../kit/host'
import { translateMessage } from '../../i18n/translate-message'
import { formatDate } from '../../time/format'

// 整库的导出、导入、重置（交易表工具条的菜单进来）。#237 决定：重置要先导出，或者明确选「放弃」，确认步骤做在页面里，不用浏览器的 confirm。
// 台账的规则在 ledger-store.ts（决策记录 0014）：旧格式锁住时也能导出；导入只进空台账；有数据而这份没导出过时，重置要明确放弃才清。
// 导入、重置只给人，不进 window.katana：它们在 host.ledger 上，Agent 够不着。

// 导出结果里各类数量的名字：是名词复数的计数（context count），不是动词或同形的别的词（订单 Orders，不是 order 动作）。
const COUNT_NAMES: Record<string, MessageDescriptor> = {
  accounts: msg({ message: '账户', context: 'count' }),
  instruments: msg({ message: '品种规格', context: 'count' }),
  trades: msg({ message: '成交', context: 'count' }),
  orders: msg({ message: '订单', context: 'count' }),
  cashflows: msg({ message: '资金流水', context: 'count' }),
  batches: msg({ message: '批次', context: 'count' }),
}
export const countsText = (counts: Record<string, number>) =>
  Object.entries(COUNT_NAMES)
    .map(([key, name]) => `${i18n._(name)} ${counts[key] ?? 0}`)
    .join(t`、`)

export const total = (counts: Record<string, number>) => Object.values(counts).reduce((sum, count) => sum + count, 0)

/** 导出整库成一个文件下载；返回结果说明。 */
export async function exportFile(host: ReturnType<typeof usePanelHost>): Promise<{ text: string; bad: boolean }> {
  const result = await host.ledger.exportAll()
  if (!result.ok) return { text: translateMessage(result.message), bad: true }
  const stamp = formatDate(Date.now())
  downloadText(result.json, `katana-ledger-${stamp}.json`, 'application/json')
  return {
    text: t`已导出：${countsText(result.counts)}（共 ${plural(total(result.counts), { other: '# 条' })}）`,
    bad: false,
  }
}

const KINDS = ['accounts', 'instruments', 'trades', 'orders', 'cashflows', 'batches'] as const
export function liveTotal(ledger: Ledger): number {
  return KINDS.reduce((sum, kind) => sum + ledger.query({ kind, limit: 10_000 }).length, 0)
}
