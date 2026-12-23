// SPDX-License-Identifier: AGPL-3.0-only
import type { ConsoleWorkspace } from '../model'

// #3033：三格、四格交易台都能同时看到主图、票据与账户。原监控布局把账户和票据放在同格，
// 加一个票据页签不应换掉整张画布。自选、盘口和当前选中的页签不参与判断。
export function isTradingDesk(workspace: ConsoleWorkspace): boolean {
  const { panes } = workspace.layout
  const chart = panes.filter((pane) => pane.widgets.some((w) => w.kind === 'chart'))
  const tickets = panes.filter((pane) => pane.widgets.some((w) => w.kind === 'orderTicket'))
  // 只留图表与账户两格时，也能在底栏回看成交，不要求用户再加一个下单面板。
  if (panes.length === 2 && !tickets.length)
    return panes.some(
      (account) => account.widgets.some((w) => w.kind === 'accounts') && chart.some((main) => main !== account),
    )
  return panes.some(
    (account) =>
      account.widgets.some((w) => w.kind === 'accounts') &&
      tickets.some((ticket) => ticket !== account && chart.some((main) => main !== ticket && main !== account)),
  )
}
