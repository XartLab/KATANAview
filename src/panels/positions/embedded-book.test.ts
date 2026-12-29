// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { emptyConfig, moveColumn, resolveColumns, updateColumn } from '../kit/config'
import type { PanelAction, PanelConfig, PanelContext } from '../kit/types'
import { tradingAccountSpec } from '../packs/core-trading'
import { embeddedBookContext } from './embedded-book'
import { positionsSpec } from './spec'

const all = tradingAccountSpec.columns!.map((column) => column.id)

function book(config: PanelConfig) {
  const dispatch = vi.fn<(action: PanelAction) => void>()
  const ctx = { spec: tradingAccountSpec, instance: { config }, dispatch } as unknown as PanelContext
  return { ctx: embeddedBookContext(ctx, all), dispatch }
}

describe('账户面板里的仓位簿', () => {
  it('账户面板的列和设置项不重名', () => {
    expect(new Set(all).size).toBe(all.length)
    const keys = tradingAccountSpec.fields.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('改仓位簿的列宽，账户表同名的列不动', () => {
    const { ctx, dispatch } = book(emptyConfig())
    ctx.dispatch({ type: 'column', id: 'openPnl', width: 222 })
    const sent = dispatch.mock.calls[0]![0] as Extract<PanelAction, { type: 'column' }>
    const next = updateColumn(tradingAccountSpec.columns, emptyConfig(), sent.id, { width: 222 }) as PanelConfig
    expect(next.columns.find((column) => column.id === 'openPnl')?.width).toBe(120)
    const inside = resolveColumns(positionsSpec.columns, book(next).ctx.instance.config.columns)
    expect(inside.find((column) => column.id === 'openPnl')?.width).toBe(222)
  })

  it('挪列只在仓位簿自己的列里挪', () => {
    const { ctx, dispatch } = book(emptyConfig())
    ctx.dispatch({ type: 'moveColumn', id: 'fees', to: 1 })
    const sent = dispatch.mock.calls[0]![0] as Extract<PanelAction, { type: 'moveColumn' }>
    const next = moveColumn(tradingAccountSpec.columns, emptyConfig(), sent.id, sent.to) as PanelConfig
    expect(book(next).ctx.instance.config.columns[1]!.id).toBe('fees')
    expect(next.columns[0]!.id).toBe('status')
  })

  it('全部账户时设置窗只列仓位簿的列', () => {
    const config = { ...emptyConfig(), settings: { allAccounts: true } }
    const shown = all.filter((id) => tradingAccountSpec.columnInView!(id, config))
    expect(shown).toEqual(positionsSpec.columns!.map((column) => `book-${column.id}`))
  })
})
