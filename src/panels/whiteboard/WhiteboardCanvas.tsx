// SPDX-License-Identifier: AGPL-3.0-only
// 接法照 Excalidraw 官方的 React 用法（https://docs.excalidraw.com/docs/@excalidraw/excalidraw/installation、/api/props，
// 2026-11-15 读；MIT，Copyright (c) 2020 Excalidraw）：Excalidraw 组件 + excalidrawAPI.updateScene + onChange。
import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import '@excalidraw/excalidraw/index.css'
import { useEffect, useRef, useState } from 'react'
import type { BoardElement } from '../kit/whiteboard-model'
import { isSuggestionId, sceneKey } from './whiteboard-scene'

// 字体随应用带（public/excalidraw/fonts），不从网上取；相对页面地址，网页版与桌面壳都能用。
if (typeof window !== 'undefined')
  (window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = new URL(
    'excalidraw/',
    document.baseURI,
  ).href

const live = (elements: readonly BoardElement[]) => elements.filter((element) => element.isDeleted !== true)
const PERSIST_DELAY_MS = 250

/**
 * scene：人看到的全部元素（正式 + 建议态）。画布改了，只把正式元素交给 onElements（建议元素靠 id 前缀分出去，不进存档）；
 * 存档那边变了（接受、插便签），scene 变，画布跟着换。两边靠版本签名判断是不是同一份，免得来回触发。
 */
export default function WhiteboardCanvas({
  scene,
  accepted,
  onElements,
  langCode,
}: {
  scene: readonly BoardElement[]
  accepted: readonly BoardElement[]
  onElements: (elements: BoardElement[]) => void
  langCode: string
}) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const [initial] = useState(scene)
  const canvasSig = useRef(sceneKey(live(scene)))
  const storedSig = useRef(sceneKey(live(accepted)))
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<BoardElement[] | null>(null)
  const emit = useRef(onElements)
  useEffect(() => {
    emit.current = onElements
  })

  useEffect(() => {
    const sig = sceneKey(live(scene))
    if (!api || sig === canvasSig.current) return
    canvasSig.current = sig
    storedSig.current = sceneKey(live(accepted))
    api.updateScene({ elements: scene as never, captureUpdate: CaptureUpdateAction.NEVER })
  }, [api, scene, accepted])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      if (pending.current) emit.current(pending.current)
    },
    [],
  )

  return (
    <Excalidraw
      excalidrawAPI={setApi}
      initialData={{
        elements: initial as never,
        scrollToContent: true,
        // 新元素的默认样子：直线（Architect，roughness 0）、普通无衬线（Helvetica）；不用手绘体。描边色用库的默认，暗色下它被反相成近白。
        appState: { theme: 'dark', currentItemRoughness: 0, currentItemFontFamily: 2 },
      }}
      theme="dark"
      langCode={langCode}
      UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false } }}
      onChange={(elements) => {
        const all = live(elements as unknown as BoardElement[])
        const sig = sceneKey(all)
        if (sig === canvasSig.current) return
        canvasSig.current = sig
        const mine = all.filter((element) => !isSuggestionId(element.id))
        const mineSig = sceneKey(mine)
        if (mineSig === storedSig.current) return
        storedSig.current = mineSig
        pending.current = mine
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => {
          const next = pending.current
          pending.current = null
          if (next) emit.current(next)
        }, PERSIST_DELAY_MS)
      }}
    />
  )
}
