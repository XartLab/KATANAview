// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { motion } from 'motion/react'
import { useRef, useState, type PointerEvent } from 'react'
import { gentle } from '../../styles/motion'
import type { ActionResult } from '../kit/types'
import { WEIGHT_SNAP } from '../kit/order/targets'

// 双条的下条：目标空心框。权重模式下可以拖着改（#337 的第二个提交）：按下就跟着指针走（弹簧跟随），
// 松手才提交，吸附 0.5%，其他没锁的行按比例缩放、锁住的不动（规则在 applyTargetAction 的 reweight）。
// 这是指针的快捷方式；键盘和读屏走 Target 列的输入框，所以条本身不进无障碍树（父级 aria-hidden）。

const SNAP = Number(WEIGHT_SNAP)

/** 指针横坐标 → 吸附后的权重（百分数）。scale 是整条对应的权重（小数）。 */
export function weightAt(clientX: number, rect: { left: number; width: number }, scale: number): number {
  const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  const percent = fraction * scale * 100
  return Math.min(100, Math.round(percent / SNAP) * SNAP)
}

const width = (percent: number, scale: number): string =>
  `${Math.min(100, Math.max(0, (percent / (scale * 100)) * 100))}%`

export function TargetTrack({
  target,
  scale,
  drag,
}: {
  /** 目标权重（小数）；没设目标是 null。 */
  target: number | null
  scale: number
  /** 可拖时给：锁住的不能拖。 */
  drag?: { locked: boolean; onCommit: (percent: string) => ActionResult }
}) {
  const { t } = useLingui()
  const track = useRef<HTMLSpanElement>(null)
  const [live, setLive] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const draggable = drag !== undefined && !drag.locked && target !== null
  const percent = live ?? (target ?? 0) * 100

  const follow = (event: PointerEvent<HTMLSpanElement>) => {
    const rect = track.current?.getBoundingClientRect()
    if (rect && rect.width > 0) setLive(weightAt(event.clientX, rect, scale))
  }
  const onDown = (event: PointerEvent<HTMLSpanElement>) => {
    if (!draggable || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setError(null)
    follow(event)
  }
  const onUp = (event: PointerEvent<HTMLSpanElement>) => {
    if (live === null) return
    event.stopPropagation()
    const result = drag!.onCommit(String(live))
    setLive(null)
    setError(result.ok ? null : result.message)
  }

  return (
    <span
      ref={track}
      className={`kc-rb-track${draggable ? ' is-drag' : ''}${live !== null ? ' is-live' : ''}${error ? ' is-bad' : ''}`}
      title={
        error ??
        (drag?.locked
          ? t({ message: '锁住了：先解锁才能拖', context: 'tooltip' })
          : draggable
            ? t({ message: '拖着改目标权重，松手吸附 0.5%', context: 'tooltip' })
            : undefined)
      }
      onPointerDown={draggable ? onDown : undefined}
      onPointerMove={draggable && live !== null ? follow : undefined}
      onPointerUp={draggable ? onUp : undefined}
      onPointerCancel={draggable ? () => setLive(null) : undefined}
      onClick={draggable ? (event) => event.stopPropagation() : undefined}
    >
      {target !== null && (
        <motion.i
          className="kc-rb-hollow"
          initial={false}
          animate={{ width: width(percent, scale) }}
          transition={gentle}
        />
      )}
      {live !== null && <b className="kc-rb-live">{live}%</b>}
    </span>
  )
}
