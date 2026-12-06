// SPDX-License-Identifier: AGPL-3.0-only
import { now } from '../../../connections/clock'
import { openSourceIds } from '../../../connections/connection'
import { datasetProvider } from '../../../connections/sources'
import { normalizeFocus, stockDates, stockRequest } from '../../../analysis/brief/stock'
import { agentReady, askAgent } from '../ask-agent'
import type { PanelHost } from '../host'
import type { ActionResult, ShellDialog } from '../types'

// 「让 Agent 写」个股分析稿（#2770）：品种详情的「分析」与收件箱报告库里的「按这份的关注方向重写」共用。
// 照 A 股看板的稿件格（panels/analysis/BriefTile.tsx）的走法：请求放进对话输入框，人看一眼再发；连着 Agent 才记「等 Agent」。
// 发请求前把关注方向与品种名记进稿件库（只在内存里），收稿时随稿存下，不靠 Agent 照抄。

/** 现在有没有连接提供这个数据集（按个人偏好里开着的连接与数据集来源）。 */
export const providedBy =
  (host: Pick<PanelHost, 'store'>) =>
  (dataset: string): boolean => {
    const { connections, datasetSources } = host.store.get().prefs
    return datasetProvider(dataset, openSourceIds(connections), datasetSources) !== null
  }

export function askStockReport(
  host: Pick<PanelHost, 'store' | 'askAgent' | 'briefs'>,
  openDialog: (dialog: ShellDialog) => void,
  { symbol, name, focus }: { symbol: string; name: string; focus: string | null },
): ActionResult {
  const time = now()
  const { tradeDate } = stockDates(time)
  const line = normalizeFocus(focus)
  const ready = agentReady(host)
  const text = stockRequest({ symbol, name, now: time, focus: line, provided: providedBy(host) })
  const result = askAgent(host, openDialog, text)
  if (ready && result.ok) {
    host.briefs.act({ type: 'ask', module: 'stock', date: tradeDate, symbol, focus: line, name })
    host.briefs.act({ type: 'wait', module: 'stock', date: tradeDate, symbol })
  }
  return result
}
