// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'

// 数字逐位滚动，照 OpenMarket 图例的价格滚动（2026-10-06 读自其图表引擎）：
// 变了的那几位旧字滚出、新字滚入，120ms ease-out，涨往上滚、跌往下滚；同时整串数字闪 150ms 涨色或跌色。
// 距上一次滚动不到 1 秒的变化直接换字不滚（行情密的时候不晃眼）；animate 为 false（十字线在看历史）时也直接换。

const ROLL_QUIET_MS = 1000

type Roll = {
  text: string
  value: number
  from: string
  direction: 'up' | 'down' | null
  generation: number
  rolledAt: number
}

export function RollingText({ text, value, animate }: { text: string; value: number; animate: boolean }) {
  const [roll, setRoll] = useState<Roll>({
    text,
    value,
    from: text,
    direction: null,
    generation: 0,
    rolledAt: -Infinity,
  })
  if (text !== roll.text) {
    // 由 props 推导的状态，照 React 文档在渲染时调整（不走 effect，避免先闪一帧旧字）。
    // 节流要看真实时间（距上一次滚动够不够 1 秒）。渲染被丢弃重来时最多多滚或少滚一次，看不出来。
    // oxlint-disable-next-line react/purity
    const now = performance.now()
    const rolls = animate && text.length === roll.text.length && now - roll.rolledAt >= ROLL_QUIET_MS
    setRoll({
      text,
      value,
      from: roll.text,
      direction: rolls ? (value >= roll.value ? 'up' : 'down') : null,
      generation: roll.generation + 1,
      rolledAt: rolls ? now : roll.rolledAt,
    })
  }
  const { from, direction, generation } = roll
  // 每次变化换一个 key，滚动与闪色的 CSS 动画从头播。
  return (
    <span className="k-roll" data-direction={direction ?? undefined} key={generation}>
      {Array.from(text).map((char, index) => {
        const changed = direction !== null && from[index] !== char
        return (
          <span className="k-roll-slot" key={index}>
            {changed && (
              <span className="k-roll-out" aria-hidden="true">
                {from[index]}
              </span>
            )}
            <span className={changed ? 'k-roll-in' : undefined}>{char}</span>
          </span>
        )
      })}
    </span>
  )
}
