// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { createChartUiController } from './chart-ui-store'

describe('ChartUiController (@tanstack/react-store)', () => {
  it('routes glyph tools into glyphPick until a glyph is selected, then arms directly', () => {
    const ctrl = createChartUiController()
    ctrl.armTool({ tool: 'icon', sticky: true }, true)
    expect(ctrl.store.state.armed).toBeNull()
    expect(ctrl.store.state.glyphPick).toEqual({ tool: 'icon', sticky: true })

    ctrl.armTool({ tool: 'icon', sticky: true, glyph: 'star' }, true)
    expect(ctrl.store.state.glyphPick).toBeNull()
    expect(ctrl.store.state.armed).toEqual({ tool: 'icon', sticky: true, glyph: 'star' })
  })

  it('commits context-menu snapshot atomically and settles deferred price cleanly', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 1_000_000, noNaN: true }),
        fc.integer({ min: 0, max: 500 }),
        (price, clientY) => {
          const ctrl = createChartUiController()
          ctrl.openContextMenu({
            menuPrice: null,
            axisMenu: 'primary',
            menuLoaded: true,
            menuAsk: 'BTCUSDT',
            menuMark: null,
            menuAlerts: [],
            menuRescaled: false,
            menuDrawing: null,
            menuFills: [],
            menuTrade: { orders: [], line: null },
            menuPricePending: clientY,
          })
          expect(ctrl.store.state.menuPricePending).toBe(clientY)

          ctrl.settlePendingMenuPrice(price, [])
          expect(ctrl.store.state.menuPricePending).toBeNull()
          expect(ctrl.store.state.menuPrice).toBe(price)
        },
      ),
      { numRuns: 80 },
    )
  })

  it('increments reconnect attempt counter monotonically', () => {
    const ctrl = createChartUiController()
    expect(ctrl.store.state.attempt).toBe(0)
    ctrl.bumpAttempt()
    ctrl.bumpAttempt()
    expect(ctrl.store.state.attempt).toBe(2)
  })
})
