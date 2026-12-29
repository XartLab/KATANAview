// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useSyncExternalStore } from 'react'
import { uniqueSymbols } from './symbol-sequence'

// 个股预览（#2985，对齐表 TSP W16）：宿主统一挂一个浮层（单例），任何列表经这一个入口请求打开，带上「来源列表此刻的有序代码 + 来源名」，
// 浮层里上一只 / 下一只按这串翻。面板只经 PanelHost.stockPreview 打交道（kit/host.ts），不认外壳；浮层由外壳挂（shell/App.tsx），读这里的状态。
// 这里只是界面状态（开着哪只、来源列表），不进面板设置、不存档；「在图表里打开」照旧走 panelAction 换来源面板的品种。
//
// 参照 TSP 的个股预览（tick-stock-panel，MIT，读取提交 2fcd39711319c5fe7eeefee65410eebd1597eb37，2026-12-22 读）：
// frontend/src/extensions/stockPreview.ts（宿主统一挂载、扩展页面调用 openStockPreview({ symbol, navList })，参数无效返回 false、不替换已开的）、
// components/NavPager.tsx（上一只 / 序号 / 下一只）。按我们的分层重写：
// - TSP 首尾循环；我们同品种详情的上一只 / 下一只（#2720）到头停住。
// - TSP 打开时把整张列表一次传进去；我们的来源列表在后台刷新（行情重排、筛选变了）时经 update 跟上，按代码定位当前这只，不按下标（不跳到别的票）。
// - 关掉时把最后看的那只回给来源列表（onReturn），列表把选中行挪过去并滚进视野。

/** 打开浮层的那一下在视口里的位置（触发它的行或按钮的中心）：浮层从这里轻升出来。 */
export type PreviewOrigin = { readonly x: number; readonly y: number }

export type StockPreviewRequest = {
  /** 先看哪只（品种 id，代码.交易所）。 */
  readonly symbol: string
  /** 来源列表此刻显示的品种，从上到下（重复的只留第一次）。 */
  readonly symbols: readonly string[]
  /** 来源列表的名字，头上写「3 / 48 · 自选」。 */
  readonly name: string
  /** 来源的键：一个面板里只有一张表就是面板 id；分析工具里一个面板几张表时是「面板 id#表的编号」。后台刷新按它对上。 */
  readonly source: string
  /** 来源面板 id：Enter「在图表里打开」换这个面板的品种（它的联动组跟着换）。 */
  readonly widget: string
  /** 来源面板在不在联动组里：不在时「在图表里打开」只换来源面板自己，按钮写明。 */
  readonly linked: boolean
  readonly origin?: PreviewOrigin | null
  /** 关掉时调，带最后看的那只：来源列表把选中行挪过去、滚进视野。 */
  readonly onReturn?: (symbol: string) => void
}

export type StockPreviewState = {
  readonly request: StockPreviewRequest
  /** 此刻看的那只。 */
  readonly symbol: string
  /** 来源列表最新的顺序（打开以后后台刷新过就是新的）。 */
  readonly symbols: readonly string[]
  /** 第几次打开：浮层按它重放入场动效（开着的时候从另一处再开一次）。 */
  readonly serial: number
}

export type StockPreview = {
  /** 打开（已开着就换成这次的请求）；品种不是非空字符串时不开、不动已开的，返回 false（照 TSP 的 openStockPreview）。 */
  open: (request: StockPreviewRequest) => boolean
  /** 翻到来源列表里的另一只（浮层的上一只 / 下一只）；没开着不做事。 */
  go: (symbol: string) => void
  /** 来源列表此刻的顺序：开着的浮层来自这个来源才更新，顺序没变不通知。 */
  update: (source: string, symbols: readonly string[]) => void
  /** 关掉，把最后看的那只回给来源列表。 */
  close: () => void
  get: () => StockPreviewState | null
  subscribe: (listener: () => void) => () => void
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((symbol, index) => symbol === b[index])

export function createStockPreview(): StockPreview {
  let state: StockPreviewState | null = null
  let serial = 0
  const listeners = new Set<() => void>()
  const set = (next: StockPreviewState | null) => {
    state = next
    for (const listener of listeners) listener()
  }
  return {
    open: (request) => {
      if (typeof request.symbol !== 'string' || request.symbol === '') return false
      serial += 1
      set({ request, symbol: request.symbol, symbols: uniqueSymbols(request.symbols), serial })
      return true
    },
    go: (symbol) => {
      if (state && symbol !== state.symbol) set({ ...state, symbol })
    },
    update: (source, symbols) => {
      if (!state || state.request.source !== source) return
      const unique = uniqueSymbols(symbols)
      if (!same(unique, state.symbols)) set({ ...state, symbols: unique })
    },
    close: () => {
      if (!state) return
      const { request, symbol } = state
      set(null)
      request.onReturn?.(symbol)
    },
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** 浮层头上要的：第几只（从 0 数）、共几只、上一只与下一只（到头是 null，不循环）。 */
export type PreviewPosition = {
  readonly index: number
  readonly total: number
  readonly previous: string | null
  readonly next: string | null
}

/**
 * 当前这只在来源列表里的位置。列表刷新后按代码重新定位；它被刷出列表了（筛掉、移除）就是 null：浮层照旧显示它，
 * 序号写「—」，上一只 / 下一只停用，不跳到别的票。
 */
export function previewPosition(symbols: readonly string[], symbol: string): PreviewPosition | null {
  const index = symbols.indexOf(symbol)
  if (index < 0) return null
  return {
    index,
    total: symbols.length,
    previous: index > 0 ? symbols[index - 1] : null,
    next: index < symbols.length - 1 ? symbols[index + 1] : null,
  }
}

/** 浮层读：开着哪只、来源列表。 */
export function useStockPreviewState(preview: StockPreview): StockPreviewState | null {
  return useSyncExternalStore(preview.subscribe, preview.get, preview.get)
}

/** 触发处的中心（视口坐标）；没有元素是 null，浮层从中间升起。 */
export function originOf(element: Element | null | undefined): PreviewOrigin | null {
  if (!element) return null
  const box = element.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

/**
 * 来源列表用（自选这类一个面板一张表的）：给出「从这一行打开预览」的函数，并在浮层开着、来源是自己时把此刻的顺序跟上去
 * （后台刷新、排序变了，浮层按代码定位）。symbols 是此刻显示的品种，从上到下。
 */
export function usePreviewSource({
  preview,
  source,
  widget,
  linked,
  name,
  symbols,
  onReturn,
}: {
  preview: StockPreview
  source: string
  widget: string
  linked: boolean
  name: string
  symbols: readonly string[]
  /** 关掉时调，带最后看的那只（打开那一刻的这个函数）。 */
  onReturn: (symbol: string) => void
}): (symbol: string, anchor?: Element | null) => void {
  // 按内容比：行情每秒重画，数组每次都是新的。品种编号里没有换行。
  const key = symbols.join('\n')
  useEffect(() => {
    preview.update(source, key === '' ? [] : key.split('\n'))
  }, [preview, source, key])
  // 来源列表卸掉了：同看板表的撤回，旧顺序不留着翻。
  useEffect(() => () => preview.update(source, []), [preview, source])
  return (symbol, anchor) => {
    preview.open({
      symbol,
      symbols,
      name,
      source,
      widget,
      linked,
      origin: originOf(anchor),
      onReturn,
    })
  }
}
