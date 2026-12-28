// SPDX-License-Identifier: AGPL-3.0-only
// External @tanstack/react-store controller for ChartBody UI states (drawing arm, glyph picker,
// context-menu snapshot, feed status, retry attempt, and pane layout).
// Collapses 16 scattered useState hooks into atomic, headless-testable transitions.

import { Store } from '@tanstack/react-store'
import type { PaneInfo } from '@katanaview/chart'
import type { MenuEntry } from '../../kit/types'
import type { Armed } from '../drawings/drawing-rail/rail-contract'
import type { ChartStatus } from '../trade/trade-feed'

export type ChartAxisMenuKind = 'primary' | 'secondary' | 'time' | null

export interface ChartGlyphPick {
  readonly tool: string
  readonly sticky: boolean
}

export interface ChartMenuMark {
  readonly tooltip: string | null
  readonly value: number
}

export interface ChartMenuTrade {
  readonly orders: MenuEntry[]
  readonly line: MenuEntry[] | null
}

export interface ChartContextMenuSnapshot {
  readonly menuPrice: number | null
  readonly axisMenu: ChartAxisMenuKind
  readonly menuLoaded: boolean
  readonly menuAsk: string | null
  readonly menuMark: ChartMenuMark | null
  readonly menuAlerts: MenuEntry[]
  readonly menuRescaled: boolean
  readonly menuDrawing: string | null
  readonly menuFills: string[]
  readonly menuTrade: ChartMenuTrade
  readonly menuPricePending: number | null
}

export interface ChartUiState extends ChartContextMenuSnapshot {
  readonly armed: Armed
  readonly glyphPick: ChartGlyphPick | null
  readonly status: ChartStatus | null
  readonly attempt: number
  readonly panes: readonly PaneInfo[]
}

export interface ChartUiController {
  readonly store: Store<ChartUiState>
  armTool(next: Armed, requiresGlyph: boolean): void
  setArmed(next: Armed): void
  clearGlyphPick(): void
  openContextMenu(snapshot: ChartContextMenuSnapshot): void
  settlePendingMenuPrice(price: number, orders: MenuEntry[]): void
  setStatus(next: ChartStatus): void
  bumpAttempt(): void
  setPanes(next: readonly PaneInfo[]): void
}

export function initialChartUiState(): ChartUiState {
  return {
    armed: null,
    glyphPick: null,
    menuPrice: null,
    axisMenu: null,
    menuLoaded: false,
    menuAsk: null,
    menuMark: null,
    menuAlerts: [],
    menuRescaled: false,
    menuDrawing: null,
    menuFills: [],
    menuTrade: { orders: [], line: null },
    menuPricePending: null,
    status: null,
    attempt: 0,
    panes: [],
  }
}

export function createChartUiController(): ChartUiController {
  const store = new Store<ChartUiState>(initialChartUiState())

  return {
    store,
    armTool(next: Armed, requiresGlyph: boolean): void {
      if (next && requiresGlyph && next.glyph === undefined) {
        store.setState((prev) => ({
          ...prev,
          armed: null,
          glyphPick: { tool: next.tool, sticky: next.sticky },
        }))
        return
      }
      store.setState((prev) => ({
        ...prev,
        glyphPick: null,
        armed: next,
      }))
    },
    setArmed(next: Armed): void {
      store.setState((prev) => ({ ...prev, armed: next }))
    },
    clearGlyphPick(): void {
      store.setState((prev) => ({ ...prev, glyphPick: null }))
    },
    openContextMenu(snapshot: ChartContextMenuSnapshot): void {
      store.setState((prev) => ({
        ...prev,
        ...snapshot,
      }))
    },
    settlePendingMenuPrice(price: number, orders: MenuEntry[]): void {
      store.setState((prev) => ({
        ...prev,
        menuPricePending: null,
        menuPrice: price,
        menuTrade: { ...prev.menuTrade, orders },
      }))
    },
    setStatus(next: ChartStatus): void {
      store.setState((prev) => ({ ...prev, status: next }))
    },
    bumpAttempt(): void {
      store.setState((prev) => ({ ...prev, attempt: prev.attempt + 1 }))
    },
    setPanes(next: readonly PaneInfo[]): void {
      store.setState((prev) => ({ ...prev, panes: next }))
    },
  }
}
