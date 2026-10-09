import { Pause, Play, Square } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useReplay } from '../../connections/data-sources'
import {
  caughtUp,
  nextSession,
  playReplay,
  REPLAY_SPEEDS,
  replaySpeed,
  replayTime,
  setReplay,
  startReplay,
  type Replay,
} from '../../connections/replay'
import { REPLAY_AVAILABLE } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { Lcd } from '../../ui/Lcd'
import { Led } from '../../ui/Led'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { clockText, defaultStart, fromInput, progressOf, startProblem, toInput } from './replay-form'

// 市场回放面板（#132，照 ATAS 的 Replay）：没在回放时选起始时刻与速度、开始；回放时显示回放时刻、进度，播放 / 暂停、停止、换速度。
// 回放本身是全局的（connections/replay.ts）：同一时间只有一段，回放的交易所上所有面板都跟着走。面板只是它的遥控器。

const SPEEDS = REPLAY_SPEEDS.map((speed) => [String(speed), `×${speed}`] as const)

export function MarketReplayBody(_props: { ctx: PanelContext }) {
  const replay = useReplay()
  if (!REPLAY_AVAILABLE) {
    return (
      <PanelState tag="不支持" title="没有可回放的数据源">
        <p>先只能回放模拟市场；真实行情的回放要等后端给历史逐笔与盘口。</p>
      </PanelState>
    )
  }
  return <div className="kc-replay">{replay ? <Player replay={replay} /> : <Setup />}</div>
}

function Setup() {
  const [draft, setDraft] = useState(() => toInput(defaultStart(Date.now())))
  const [speed, setSpeed] = useState(10)
  const id = useId()
  const start = fromInput(draft)
  // 起始时刻对着「现在」查（不能晚于现在、不能早于能回放的最早时刻）：现在取改时刻那一下的，提交时再按当下查一遍。
  const [editedAt, setEditedAt] = useState(Date.now)
  const problem = startProblem(start, editedAt)
  return (
    <form
      className="kc-replay-setup"
      onSubmit={(event) => {
        event.preventDefault()
        const now = Date.now()
        if (start !== null && !startProblem(start, now)) setReplay(startReplay(nextSession(), start, speed, now))
      }}
    >
      <label className="kc-replay-field" htmlFor={`${id}start`}>
        起始时刻（UTC）
      </label>
      <TextInput
        id={`${id}start`}
        type="datetime-local"
        step={60}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setEditedAt(Date.now())
        }}
        aria-invalid={problem !== null}
        aria-describedby={`${id}note`}
      />
      <span className="kc-replay-field">速度</span>
      <Segmented
        size="sm"
        label="回放速度"
        value={String(speed)}
        options={SPEEDS}
        onValue={(value) => setSpeed(Number(value))}
      />
      <p id={`${id}note`} className={`kc-replay-note${problem ? ' is-error' : ''}`}>
        {problem ?? '回放时模拟市场的面板都按回放时刻走，实时行情先停；停止后回到实时。'}
      </p>
      <div className="kc-replay-actions">
        <Button variant="primary" type="submit" disabled={problem !== null}>
          <Play />
          开始回放
        </Button>
      </div>
    </form>
  )
}

function Player({ replay }: { replay: Replay }) {
  // 回放时刻每秒走好几格，读数与进度每 250ms 刷一次。
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const time = replayTime(replay, now)
  const done = caughtUp(replay, now)
  const state = done ? '已追上现在' : replay.playing ? `回放中 ×${replay.speed}` : '已暂停'
  const progress = progressOf(replay.start, time, now)
  return (
    <div className="kc-replay-player">
      <div className="kc-replay-status">
        <Led state={done ? 'ok' : replay.playing ? 'warn' : 'off'} label={state} />
        <span role="status">{state}</span>
      </div>
      <Lcd label="回放时刻（UTC）" value={clockText(time)} />
      <div
        className="kc-replay-progress"
        role="progressbar"
        aria-label="回放进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        aria-valuetext={`从 ${clockText(replay.start)} 到现在，走了 ${Math.round(progress * 100)}%`}
      >
        <span style={{ width: `${progress * 100}%` }} />
      </div>
      <div className="kc-replay-range">
        <span>{clockText(replay.start)}</span>
        <span>现在</span>
      </div>
      <div className="kc-replay-actions">
        <Button onClick={() => setReplay(playReplay(replay, !replay.playing, Date.now()))} disabled={done}>
          {replay.playing ? (
            <>
              <Pause />
              暂停
            </>
          ) : (
            <>
              <Play />
              播放
            </>
          )}
        </Button>
        <Button onClick={() => setReplay(null)}>
          <Square />
          停止
        </Button>
        <Segmented
          size="sm"
          label="回放速度"
          value={String(replay.speed)}
          options={SPEEDS}
          onValue={(value) => setReplay(replaySpeed(replay, Number(value), Date.now()))}
        />
      </div>
    </div>
  )
}
