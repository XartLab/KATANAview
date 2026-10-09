import { History } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useReplay } from '../connections/data-sources'
import { caughtUp, replayTime } from '../connections/replay'

// 顶栏上的回放标识（#132）：回放开着时一直挂着，写回放时刻与速度，跟实时行情分得开（不能把回放当成实时看）。
// 停了就没有。控制在市场回放面板里。

export function ReplayBadge() {
  const replay = useReplay()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!replay) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [replay])
  if (!replay) return null
  const time = new Date(replayTime(replay, now)).toISOString().slice(0, 19).replace('T', ' ')
  const state = caughtUp(replay, now) ? '已追上' : replay.playing ? `×${replay.speed}` : '暂停'
  return (
    <span className="kc-replay-badge" role="status" title="市场回放开着：模拟市场的面板按回放时刻走，不是实时行情">
      <History aria-hidden="true" />
      回放 · {state} · <time>{time}</time> UTC
    </span>
  )
}
