// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { DEFAULT_SNAP_POINTS, Splitter } from '@katana-ui/react'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { splitterTuning } from '../../styles/motion'
import type { PaneId } from '../model'
import {
  clampSplitRatio,
  crossingBranches,
  minimumSpan,
  splitLeaves,
  type SplitNode,
  type SplitSegment,
} from './split-tree'

const GAP = splitterTuning.gapPx
type SplitBranchNode = Extract<SplitNode, { kind: 'split' }>

/** 读屏读的值：只念数字「50」不知道是哪一边，所以说明第一格占几成（WAI-ARIA 1.2 aria-valuetext，2026-10-22 读）。 */
const splitText = (row: boolean, value: number) => {
  const percent = Math.round(value * 100)
  return row ? t`左侧窗格占 ${percent}%` : t`上方窗格占 ${percent}%`
}

// 按下时一次性把其他分支中平行的线投影到当前轨道。子树会跟着本次拖动变形，不能作参照。
function peerSnaps(root: HTMLElement, axis: SplitBranchNode['axis']) {
  const canvas = root.closest('.kc-workspace-canvas') ?? root.closest('main')
  const box = root.getBoundingClientRect()
  const row = axis === 'row'
  const span = (row ? box.width : box.height) - GAP
  const points = new Set<number>()
  for (const line of canvas?.querySelectorAll<HTMLElement>(`.kc-splitter[data-axis="${axis}"]`) ?? []) {
    if (root.contains(line) || line.parentElement?.contains(root)) continue
    const rect = line.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    const peer = line.parentElement!
    const parent = peer.getBoundingClientRect()
    const sameTrack = row
      ? parent.left === box.left && parent.width === box.width
      : parent.top === box.top && parent.height === box.height
    const point = sameTrack ? Number(peer.dataset.splitRatio) : (row ? rect.left - box.left : rect.top - box.top) / span
    if (point > 0 && point < 1) points.add(point)
  }
  return [...points, ...DEFAULT_SNAP_POINTS]
}

// 预览时只伸缩交点一侧的两个格子，不移动面板的挂载点。松手或取消时清掉临时尺寸。
function segmentPreview(root: HTMLElement, row: boolean, index: 0 | 1) {
  const side = index === 0 ? 'firstElementChild' : 'lastElementChild'
  const first = root.firstElementChild as HTMLElement
  const last = root.lastElementChild as HTMLElement
  const a = first.firstElementChild?.[side] as HTMLElement
  const b = last.firstElementChild?.[side] as HTMLElement
  const handle = root.children[index + 1] as HTMLElement
  return (shift: number) => {
    first.style.overflow = last.style.overflow = shift ? 'visible' : ''
    a.style[row ? 'marginRight' : 'marginBottom'] = shift ? `${-shift}px` : ''
    b.style[row ? 'marginLeft' : 'marginTop'] = shift ? `${shift}px` : ''
    handle.style.transform = shift ? `translate${row ? 'X' : 'Y'}(${shift}px)` : ''
  }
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
  onResize: (ratio: number, path: number[], segment?: SplitSegment) => void
  renderPane: (id: string) => ReactNode
}) {
  const { t } = useLingui()
  const ref = useRef<HTMLDivElement>(null)
  const [snapPoints, setSnapPoints] = useState(DEFAULT_SNAP_POINTS)
  const shift = useRef<((px: number) => void) | null>(null)
  const [size, setSize] = useState({ axis: node.axis, span: 0, cross: 0 })
  const { span, cross: crossSpan } = size.axis === node.axis ? size : { span: size.cross, cross: size.span }
  const crossing = crossingBranches(node)
  const canCross = !!crossing && !hiddenPanes.some((id) => splitLeaves(node).includes(id))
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
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      const next = (row ? width : height) - GAP
      const cross = canCross ? (row ? height : width) - GAP : 0
      setSize((old) =>
        old.axis === node.axis && next === old.span && cross === old.cross
          ? old
          : { axis: node.axis, span: next, cross },
      )
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [row, canCross, node.axis])

  const preview = (value: number) => {
    if (!ref.current) return
    if (row) ref.current.style.gridTemplateColumns = tracks(value)
    else ref.current.style.gridTemplateRows = tracks(value)
  }
  const hidden = (child: SplitNode) =>
    hiddenPanes.length > 0 && splitLeaves(child).every((id) => hiddenPanes.includes(id))
  // 旧布局的两条横线可能只差一两个像素。沿用组件吸附范围，但不能压过任何一侧的最小尺寸。
  const alignedRatio = () => {
    if (!canCross || crossSpan <= 0) return
    const [a, b] = crossing
    const clamp = (branch: SplitBranchNode, value: number) =>
      clampSplitRatio(
        value,
        crossSpan,
        minimumSpan(branch.children[0], branch.axis, GAP, paneMinimum),
        minimumSpan(branch.children[1], branch.axis, GAP, paneMinimum),
      )
    const first = clamp(a, a.ratio)
    if (Math.abs(first - clamp(b, b.ratio)) * crossSpan > splitterTuning.snapThresholdPx) return
    const common = clamp(b, first)
    if (clamp(a, common) === common) return common
  }
  const joint = alignedRatio()
  const render = (child: SplitNode, index: number) =>
    child.kind === 'pane' ? (
      renderPane(child.instanceId)
    ) : (
      <SplitBranch
        node={joint === undefined ? child : { ...child, ratio: joint }}
        hiddenPanes={hiddenPanes}
        path={[...path, index]}
        paneMinimum={paneMinimum}
        onResize={onResize}
        renderPane={renderPane}
      />
    )

  const handle = (segment?: SplitSegment) => {
    const length = `calc((100% - ${GAP}px) * ${segment?.index === 0 ? segment.joint : 1 - (segment?.joint ?? 0)})`
    const align = segment?.index === 0 ? 'start' : 'end'
    const segmentStyle =
      segment === undefined
        ? undefined
        : row
          ? { height: length, alignSelf: align }
          : { width: length, justifySelf: align }
    return (
      <Splitter
        key={segment?.index ?? 'full'}
        axis={node.axis}
        style={segmentStyle}
        snapPoints={snapPoints}
        ratio={ratio}
        defaultRatio={node.defaultRatio}
        minFirst={
          segment !== undefined && crossing
            ? minimumSpan(crossing[0].children[segment.index], node.axis, GAP, paneMinimum)
            : firstMinimum
        }
        minSecond={
          segment !== undefined && crossing
            ? minimumSpan(crossing[1].children[segment.index], node.axis, GAP, paneMinimum)
            : secondMinimum
        }
        snapThresholdPx={splitterTuning.snapThresholdPx}
        keyStepPx={splitterTuning.keyboardStepPx}
        fastStepPx={splitterTuning.keyboardFastStepPx}
        onPreview={segment === undefined ? preview : (value) => shift.current?.((value - ratio) * span)}
        onChange={(value) => {
          if (value !== ratio) onResize(value, path, segment)
        }}
        onDraggingChange={(dragging) => {
          const root = ref.current
          if (!root) return
          root.classList.toggle('is-resizing', dragging)
          if (dragging) {
            const points = peerSnaps(root, node.axis)
            setSnapPoints(segment === undefined ? points : [ratio, ...points])
            if (segment !== undefined) shift.current = segmentPreview(root, row, segment.index)
          } else {
            shift.current?.(0)
            shift.current = null
          }
        }}
        label={row ? t`调整左右分割线` : t`调整上下分割线`}
        valueText={(value) => splitText(row, value)}
        className="kc-splitter"
        gripClassName="kc-splitter-grip"
      />
    )
  }

  return (
    <div
      ref={ref}
      className={`kc-split-branch kc-split-${node.axis}`}
      data-split-ratio={ratio}
      data-default-split={node.ratio === node.defaultRatio || undefined}
      style={style}
    >
      <div className="kc-split-child" data-collapsed={hidden(node.children[0]) || undefined}>
        {render(node.children[0], 0)}
      </div>
      {joint === undefined
        ? handle()
        : [handle({ index: 0, start: ratio, joint }), handle({ index: 1, start: ratio, joint })]}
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
    // 交点换向只改挂载位置。保持节点连接，避免自选和图表重新播放入场动画。
    if (host.isConnected && target.isConnected && typeof target.moveBefore === 'function') {
      target.moveBefore(host, null)
      return
    }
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
  onResize: (ratio: number, path: number[], segment?: SplitSegment) => void
  renderPane: (id: string) => ReactNode
}) {
  const [targets] = useState(() => new Map<PaneId, HTMLElement>())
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
          paneMinimum={paneMinimum}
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
