// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Splitter } from '@katana-ui/react'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { splitterTuning } from '../../styles/motion'
import type { PaneId } from '../model'
import { clampSplitRatio, minimumSpan, splitLeaves, type SplitNode } from './split-tree'

const GAP = splitterTuning.gapPx
type SplitBranchNode = Extract<SplitNode, { kind: 'split' }>

/** 读屏读的值：只念数字「50」不知道是哪一边，所以说明第一格占几成（WAI-ARIA 1.2 aria-valuetext，2026-10-22 读）。 */
const splitText = (row: boolean, value: number) => {
  const percent = Math.round(value * 100)
  return row ? t`左侧窗格占 ${percent}%` : t`上方窗格占 ${percent}%`
}

function SplitBranch({
  node,
  hiddenPanes,
  path,
  paneMinimum,
  onResize,
  renderPane,
}: {
  node: SplitBranchNode
  hiddenPanes: readonly PaneId[]
  path: number[]
  paneMinimum?: (instanceId: string, axis: 'row' | 'column') => number
  onResize: (ratio: number, path: number[]) => void
  renderPane: (id: string) => ReactNode
}) {
  const { t } = useLingui()
  const ref = useRef<HTMLDivElement>(null)
  const [span, setSpan] = useState(0)
  const row = node.axis === 'row'
  const firstMinimum = minimumSpan(node.children[0], node.axis, GAP, paneMinimum)
  const secondMinimum = minimumSpan(node.children[1], node.axis, GAP, paneMinimum)
  const bound = (value: number) => (span > 0 ? clampSplitRatio(value, span, firstMinimum, secondMinimum) : value)
  const ratio = bound(node.ratio)
  const tracks = (value: number) => `minmax(0, ${value}fr) ${GAP}px minmax(0, ${1 - value}fr)`
  const style: CSSProperties = row ? { gridTemplateColumns: tracks(ratio) } : { gridTemplateRows: tracks(ratio) }

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) =>
      setSpan((row ? entry.contentRect.width : entry.contentRect.height) - GAP),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [row])

  const preview = (value: number) => {
    if (!ref.current) return
    if (row) ref.current.style.gridTemplateColumns = tracks(value)
    else ref.current.style.gridTemplateRows = tracks(value)
  }
  const hidden = (child: SplitNode) =>
    hiddenPanes.length > 0 && splitLeaves(child).every((id) => hiddenPanes.includes(id))
  const render = (child: SplitNode, index: number) =>
    child.kind === 'pane' ? (
      renderPane(child.instanceId)
    ) : (
      <SplitBranch
        node={child}
        hiddenPanes={hiddenPanes}
        path={[...path, index]}
        paneMinimum={paneMinimum}
        onResize={onResize}
        renderPane={renderPane}
      />
    )

  return (
    <div
      ref={ref}
      className={`kc-split-branch kc-split-${node.axis}`}
      data-default-split={node.ratio === node.defaultRatio || undefined}
      style={style}
    >
      <div className="kc-split-child" data-collapsed={hidden(node.children[0]) || undefined}>
        {render(node.children[0], 0)}
      </div>
      <Splitter
        axis={node.axis}
        ratio={ratio}
        defaultRatio={node.defaultRatio}
        minFirst={firstMinimum}
        minSecond={secondMinimum}
        snapThresholdPx={splitterTuning.snapThresholdPx}
        keyStepPx={splitterTuning.keyboardStepPx}
        fastStepPx={splitterTuning.keyboardFastStepPx}
        onPreview={preview}
        onChange={(value) => onResize(value, path)}
        onDraggingChange={(dragging) => ref.current?.classList.toggle('is-resizing', dragging)}
        label={row ? t`调整左右分割线` : t`调整上下分割线`}
        valueText={(value) => splitText(row, value)}
        className="kc-splitter"
        gripClassName="kc-splitter-grip"
      />
      <div className="kc-split-child" data-collapsed={hidden(node.children[1]) || undefined}>
        {render(node.children[1], 1)}
      </div>
    </div>
  )
}

// 面板按工作区内的窗格 ID 挂载，分格树只决定 DOM 的落点。换树时保留同一个 portal 容器和面板的本地状态。
function PanePortal({ id, targets, children }: { id: PaneId; targets: Map<PaneId, HTMLElement>; children: ReactNode }) {
  const [host] = useState(() => {
    if (typeof document === 'undefined') return null
    const element = document.createElement('div')
    element.style.display = 'contents'
    return element
  })
  useLayoutEffect(() => {
    const target = targets.get(id)
    if (!host || !target || host.parentNode === target) return
    target.append(host)
    // 移出旧分格时浏览器会把已打开的浮窗移出顶层。
    for (const layer of host.querySelectorAll<HTMLElement>('[data-slot="floating-layer"]')) {
      if (!layer.matches(':popover-open')) layer.showPopover?.()
    }
  })
  useLayoutEffect(() => () => host?.remove(), [host])
  return host ? createPortal(children, host) : null
}

export function PaneLayout({
  tree,
  hiddenPanes,
  paneMinimum,
  onResize,
  renderPane,
}: {
  tree: SplitNode
  hiddenPanes: readonly PaneId[]
  paneMinimum?: (instanceId: string, axis: 'row' | 'column') => number
  onResize: (ratio: number, path: number[]) => void
  renderPane: (id: string) => ReactNode
}) {
  const [targets] = useState(() => new Map<PaneId, HTMLElement>())
  const [headerHeights, setHeaderHeights] = useState<ReadonlyMap<PaneId, number>>(() => new Map())
  useEffect(() => {
    if (tree.kind === 'pane') return
    const heads = new Map<Element, PaneId>()
    const observer = new ResizeObserver((entries) => {
      setHeaderHeights((previous) => {
        let next: Map<PaneId, number> | undefined
        for (const entry of entries) {
          const id = heads.get(entry.target)
          const height = entry.borderBoxSize[0]?.blockSize
          if (!id || !height || previous.get(id) === height) continue
          next ??= new Map(previous)
          next.set(id, height)
        }
        return next ?? previous
      })
    })
    for (const [id, target] of targets) {
      const head = target.querySelector('.kc-pane-head, .kc-panel-header')
      if (!head) continue
      heads.set(head, id)
      observer.observe(head, { box: 'border-box' })
    }
    return () => observer.disconnect()
  }, [tree, targets])
  const slot = (id: PaneId) => (
    <div
      className="kc-pane-target"
      style={{ display: 'contents' }}
      ref={(element) => {
        if (element) targets.set(id, element)
        else targets.delete(id)
      }}
    />
  )
  return (
    <>
      {tree.kind === 'pane' ? (
        slot(tree.instanceId)
      ) : (
        <SplitBranch
          node={tree}
          hiddenPanes={hiddenPanes}
          path={[]}
          paneMinimum={(id, axis) => {
            const minimum = paneMinimum?.(id, axis)
            if (axis === 'row') return minimum ?? splitterTuning.minWidthPx
            // 下单窗格保留止盈止损输入区，普通窗格允许拖到只露出表头。
            if (minimum !== undefined && minimum > splitterTuning.minHeightPx) return minimum
            return headerHeights.get(id) ?? 32
          }}
          onResize={onResize}
          renderPane={slot}
        />
      )}
      {splitLeaves(tree).map((id) => (
        <PanePortal key={id} id={id} targets={targets}>
          {renderPane(id)}
        </PanePortal>
      ))}
    </>
  )
}
