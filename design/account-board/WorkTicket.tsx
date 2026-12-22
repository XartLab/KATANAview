// SPDX-License-Identifier: AGPL-3.0-only
import { cloneElement, useLayoutEffect, useMemo, type ReactElement } from 'react'
import { t } from '@lingui/core/macro'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { messageText } from '@katanaview/ledger'
import type { ExecutionClient } from '../../src/execution/client'
import type { ConsoleController } from '../../src/workspace/store'
import { boardPrices, type BoardBook } from './book'

// 真实 OrderTicketBody 经 CurrentPanel / WorkspaceCanvas 挂载，仍由它解析公共品种、读取盘口和编辑草稿。
// 账户来自白板的 boardExecution。公共报价不能拿去撮合白板中的固定成交，也不写工作台上次下单量。
function previewExecution(book: BoardBook, isolated: ExecutionClient): ExecutionClient {
  const preview = async () =>
    ({ ok: false, code: 'invalid', message: t`白板仅预览下单面板，不提交委托或修改账户。` }) as const
  const owns = (id: string) => book.accounts.some((a) => a.id === id)
  return {
    ...isolated,
    tradable: (account) => owns(account.id) && account.source === 'paper' && isolated.tradable(account),
    check: preview,
    place: preview,
    cancel: preview,
    amend: preview,
    setBrackets: preview,
    setLeverage: preview,
    setMarginMode: preview,
    margin: {
      account: async (id) => ({ ok: true, account: owns(id) ? book.gateway.margin.account(id) : null }),
      setting: async (id, ref) => ({
        ok: true,
        setting: owns(id) && boardPrices.has(ref) ? book.gateway.margin.setting(id, ref) : null,
      }),
      estimate: async (request) => {
        if (!owns(request.account) || !boardPrices.has(request.instrument) || request.type === 'market')
          return preview()
        const estimate = book.gateway.margin.estimate(request)
        if (!('ok' in estimate)) return { ok: true, estimate }
        return estimate.ok ? preview() : { ...estimate, message: messageText(estimate.message) }
      },
    },
  }
}

export function WorkTicket({
  book,
  controller,
  widget,
  children,
}: {
  book: BoardBook
  controller: ConsoleController
  widget: string
  children: ReactElement<{ controller: ConsoleController }>
}) {
  const host = useMemo<ConsoleController>(() => {
    if (controller.ledger !== book.ledger) throw new Error('白板票据只能使用本页的模拟账本')
    return {
      ...controller,
      execution: previewExecution(book, controller.execution),
      setTradeAccount(id) {
        if (book.accounts.some((account) => account.id === id) && book.selected.state.id !== id)
          book.selected.setState(() => ({ id }))
      },
    }
  }, [book, controller])

  useLayoutEffect(() => {
    const select = () => controller.setTradeAccount(book.selected.state.id)
    select()
    const sub = book.selected.subscribe(select)
    controller.panelAction(widget, { type: 'symbol', symbol: BTC_PERP.ref })
    return () => sub.unsubscribe()
  }, [book, controller, widget])

  return cloneElement(children, { controller: host })
}
