import { useState } from 'react'

// 数字逐位滚动（照 OpenMarket 的价格滚动）：只有变了的那几位动，旧字滚出、新字滚入；涨往上滚，跌往下滚。
// animate 为 false（比如十字线在看历史 K 线）时直接换字，不滚。

type Roll = { text: string; value: number; from: string; direction: 'up' | 'down' | null; generation: number }

export function RollingText({ text, value, animate }: { text: string; value: number; animate: boolean }) {
  const [roll, setRoll] = useState<Roll>({ text, value, from: text, direction: null, generation: 0 })
  if (text !== roll.text) {
    // 由 props 推导的状态，照 React 文档在渲染时调整（不走 effect，避免先闪一帧旧字）。
    const direction = animate && text.length === roll.text.length ? (value >= roll.value ? 'up' : 'down') : null
    setRoll({ text, value, from: roll.text, direction, generation: roll.generation + 1 })
  }
  const { from, direction, generation } = roll
  return <span className="k-roll" data-direction={direction ?? undefined}>
    {[...text].map((char, index) => {
      const changed = direction !== null && from[index] !== char
      return <span className="k-roll-slot" key={index}>
        {changed && <span className="k-roll-out" key={`out-${generation}`} aria-hidden="true">{from[index]}</span>}
        <span className={changed ? 'k-roll-in' : undefined} key={changed ? `in-${generation}` : 'still'}>{char}</span>
      </span>
    })}
  </span>
}
