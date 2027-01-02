// SPDX-License-Identifier: AGPL-3.0-only
import { createStore, useSelector } from '@tanstack/react-store'
import { storedObject } from './editor-model'

/** 编辑器怎么显示，全部脚本共用一份，存在本机（TradingView 的 Editor settings）。 */
export type EditorView = {
  /** 自动换行。 */
  wrap: boolean
  /** 80 列处画一条竖线。 */
  ruler: boolean
  /** 打字时自己弹补全；关了还能按 Ctrl+空格。 */
  suggest: boolean
  /** 比默认字号大或小几像素。 */
  zoom: number
  /** 最近打开过的脚本，新的在前。 */
  recent: string[]
}

const KEY = 'katana.editor.view'
const START: EditorView = { wrap: false, ruler: false, suggest: true, zoom: 0, recent: [] }
const ZOOM = [-3, 10] as const
const RECENT = 20

const clampZoom = (zoom: number) => Math.max(ZOOM[0], Math.min(ZOOM[1], Math.round(zoom)))

export function decodeEditorView(text: string | null): EditorView {
  const value = storedObject(text)
  if (!value) return START
  const flag = (key: 'wrap' | 'ruler' | 'suggest') => (typeof value[key] === 'boolean' ? value[key] : START[key])
  return {
    wrap: flag('wrap'),
    ruler: flag('ruler'),
    suggest: flag('suggest'),
    zoom: typeof value.zoom === 'number' && Number.isFinite(value.zoom) ? clampZoom(value.zoom) : 0,
    recent: Array.isArray(value.recent)
      ? value.recent.filter((id): id is string => typeof id === 'string').slice(0, RECENT)
      : [],
  }
}

function read() {
  try {
    return decodeEditorView(localStorage.getItem(KEY))
  } catch {
    return START
  }
}

const store = createStore<EditorView>(read())

export function changeEditorView(change: Partial<EditorView>) {
  store.setState((now) => ({ ...now, ...change, zoom: clampZoom(change.zoom ?? now.zoom) }))
  try {
    localStorage.setItem(KEY, JSON.stringify(store.get()))
  } catch {
    // 存不下时只在这次打开里有效。
  }
}

export const useEditorView = () => useSelector(store, (view) => view)

export function rememberScript(id: string) {
  const { recent } = store.get()
  if (recent[0] !== id) changeEditorView({ recent: [id, ...recent.filter((item) => item !== id)].slice(0, RECENT) })
}
