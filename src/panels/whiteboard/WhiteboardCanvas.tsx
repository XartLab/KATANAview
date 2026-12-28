// SPDX-License-Identifier: AGPL-3.0-only
// 接法照 Excalidraw 官方的 React 用法（https://docs.excalidraw.com/docs/@excalidraw/excalidraw/installation、/api/props，
// 2026-11-15 读；MIT，Copyright (c) 2020 Excalidraw）：Excalidraw 组件 + excalidrawAPI.updateScene + onChange。
import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import '@excalidraw/excalidraw/index.css'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { isNodeLink, type BoardElement } from '../kit/whiteboard-model'
import { createDebouncedWriter } from './debounced-writer'
import { isSuggestionId, sceneKey, viewportCenter } from './whiteboard-scene'

/** 父级经 controlRef 用画布的几个动作；见 WhiteboardCanvas 的 controlRef。 */
export type CanvasControl = {
  flush: () => void
  cancel: () => void
  /** 视口中心在场景里的坐标；画布还没起来是 null。 */
  center: () => { x: number; y: number } | null
  /** 下一次场景换进画布时选中这些元素（贴品种便签用：便签追加进存档后才画出来）。 */
  selectNext: (ids: readonly string[]) => void
}

// 字体随应用带（public/excalidraw/fonts），不从网上取；相对页面地址，网页版与桌面壳都能用。
if (typeof window !== 'undefined')
  (window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = new URL(
    'excalidraw/',
    document.baseURI,
  ).href

const live = (elements: readonly BoardElement[]) => elements.filter((element) => element.isDeleted !== true)

/**
 * scene：人看到的全部元素（正式 + 建议态）。画布改了，只把正式元素交给 onElements（建议元素靠 id 前缀分出去，不进存档）；
 * 存档那边变了（接受、插便签），scene 变，画布跟着换。两边靠版本签名判断是不是同一份，免得来回触发。
 */
export default function WhiteboardCanvas({
  scene,
  accepted,
  onElements,
  langCode,
  controlRef,
  renderNode,
}: {
  scene: readonly BoardElement[]
  accepted: readonly BoardElement[]
  onElements: (elements: BoardElement[]) => void
  langCode: string
  /** 父级用：接受建议前 flush（把还没写的画布改动先写进存档）；撤销到上次已保存前 cancel（丢掉写不进去的待写内容）；贴便签前取视口中心、贴后选中。 */
  controlRef: RefObject<CanvasControl>
  /** 白板节点（#2402，embeddable）画什么；画布只嵌本应用的节点地址，别的链接一律不嵌（不出 iframe）。 */
  renderNode: (element: BoardElement) => ReactNode
}) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const [initial] = useState(scene)
  const canvasSig = useRef(sceneKey(live(scene)))
  const storedSig = useRef(sceneKey(live(accepted)))
  // 写档函数每次渲染都可能是新的；防抖器只建一次（挂载时），经 latest 调到最新的那个。
  const latest = useRef(onElements)
  useEffect(() => {
    latest.current = onElements
  })
  const writer = useRef<ReturnType<typeof createDebouncedWriter<BoardElement[]>> | null>(null)
  const apiRef = useRef(api)
  const pendingSelect = useRef<readonly string[] | null>(null)
  useEffect(() => {
    apiRef.current = api
  })
  useEffect(() => {
    const created = createDebouncedWriter<BoardElement[]>((elements) => latest.current(elements))
    writer.current = created
    controlRef.current = {
      flush: created.flush,
      cancel: created.cancel,
      center: () => {
        const state = apiRef.current?.getAppState()
        return state
          ? viewportCenter({
              scrollX: state.scrollX,
              scrollY: state.scrollY,
              zoom: state.zoom.value,
              width: state.width,
              height: state.height,
            })
          : null
      },
      selectNext: (ids) => {
        pendingSelect.current = ids
      },
    }
    return () => {
      created.flush()
      writer.current = null
    }
  }, [controlRef])

  useEffect(() => {
    const sig = sceneKey(live(scene))
    if (!api || sig === canvasSig.current) return
    canvasSig.current = sig
    storedSig.current = sceneKey(live(accepted))
    const select = pendingSelect.current
    pendingSelect.current = null
    api.updateScene({
      elements: scene as never,
      ...(select ? { appState: { selectedElementIds: Object.fromEntries(select.map((id) => [id, true])) } } : {}),
      captureUpdate: CaptureUpdateAction.NEVER,
    })
  }, [api, scene, accepted])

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
      validateEmbeddable={(link) => isNodeLink(link)}
      renderEmbeddable={(element) => <>{renderNode(element as unknown as BoardElement)}</>}
      // 节点的链接是保留域名（katana.invalid），不是给人点开的地址：库在节点角上画的外链小钮点了什么也不做。
      onLinkOpen={(element, event) => {
        if (isNodeLink(element.link)) event.preventDefault()
      }}
      // 图片要文件表（存档不带），所以关掉图片工具；内嵌网页不在工具栏里，存档校验也不收（whiteboard-model 的 BOARD_TYPES）。
      UIOptions={{
        canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false },
        tools: { image: false },
      }}
      onChange={(elements) => {
        const all = live(elements as unknown as BoardElement[])
        const sig = sceneKey(all)
        if (sig === canvasSig.current) return
        canvasSig.current = sig
        const mine = all.filter((element) => !isSuggestionId(element.id))
        const mineSig = sceneKey(mine)
        if (mineSig === storedSig.current) return
        storedSig.current = mineSig
        writer.current?.schedule(mine)
      }}
    />
  )
}
