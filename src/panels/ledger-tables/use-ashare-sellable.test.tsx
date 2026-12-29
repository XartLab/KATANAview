// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { useAshareSellable } from './ashare-sellable'

// 图上买卖条、下单面板每来一笔行情都重画：成交历史只走订阅那一份快照，不是 A 股模拟盘的账户根本不读。
function tradeReads(market: 'ashare' | 'crypto'): number {
  const queryAll = vi.fn((request: { kind: string }) =>
    request.kind === 'accounts' ? [{ id: 'a1', source: 'paper', paper: { market } }] : [],
  )
  const host = {
    ledger: { store: createStore({ version: 1, status: 'ready' }), query: queryAll, queryAll },
    execution: { positions: () => [] },
  } as unknown as PanelHost
  function Probe() {
    useAshareSellable('a1', '605990.XSHG')
    return null
  }
  renderToStaticMarkup(
    <PanelHostContext value={host}>
      <Probe />
    </PanelHostContext>,
  )
  return queryAll.mock.calls.filter(([request]) => request.kind === 'trades').length
}

describe('useAshareSellable 读台账', () => {
  it('别的账户不读成交历史', () => {
    expect(tradeReads('crypto')).toBe(0)
  })

  it('A 股模拟盘一次重画只读一遍', () => {
    expect(tradeReads('ashare')).toBe(1)
  })
})
