import type { ReplayClockParams } from './protocol.ts'

// 服务里的时钟（形状同模拟市场的 SimClock，结构兼容）：数据源的「现在」和定时都从这里来，测试可以注入。

export type ServiceClock = {
  now(): number
  /** 每 ms 毫秒调一次 tick，返回停止函数。 */
  every(ms: number, tick: () => void): () => void
}

/** 回放时钟的参数里算回放时刻用到的那几项（前端的 Replay 比它多几项，也满足它）。 */
export type ReplayClockState = Pick<ReplayClockParams, 'step' | 'speed' | 'playing' | 'wall' | 'time'>

/** 现在是回放的哪一刻：放着时一步一步往前走，追上现在就停在现在。前端的回放（src/connections/replay.ts）与服务共用这一个函数。 */
export function replayTime(replay: ReplayClockState, wall: number): number {
  const steps = replay.playing ? Math.floor(((wall - replay.wall) * replay.speed) / 1000) : 0
  return Math.min(replay.time + steps * replay.step, wall)
}

/** 回放时最勤的定时：一步一步走时 K 线要及时跟上（实时行情的 250ms 太慢，每秒 10 步时会一次跳好几步）。 */
export const REPLAY_TICK_MS = 100

/** 服务里的回放段：参数由前端经 replay.set 同步（rev 单调，只收更大的），每段一个时钟，同一段总是同一个对象。 */
export type ReplayRegistry = {
  /** 收下这份参数；rev 不比已有的大就忽略，返回是否收下。 */
  set(params: ReplayClockParams): boolean
  end(session: number): void
  /** 这一段回放的时钟（读的总是最新参数）；没有这一段返回 null。 */
  clockFor(session: number): ServiceClock | null
}

/** 最多留 keep 段（按最近使用）：停了再开的回放编号一直往上数，旧的不会再被用。 */
export function createReplayRegistry(base: ServiceClock, keep = 8): ReplayRegistry {
  const sessions = new Map<number, { params: ReplayClockParams; clock: ServiceClock }>()
  const touch = (session: number) => {
    const entry = sessions.get(session)
    if (!entry) return null
    sessions.delete(session)
    sessions.set(session, entry)
    return entry
  }
  return {
    set(params) {
      const known = sessions.get(params.session)
      if (known && params.rev <= known.params.rev) return false
      if (known) {
        known.params = params
        touch(params.session)
        return true
      }
      const entry: { params: ReplayClockParams; clock: ServiceClock } = {
        params,
        clock: {
          now: () => replayTime(entry.params, base.now()),
          every: (ms, tick) => base.every(Math.min(ms, REPLAY_TICK_MS), tick),
        },
      }
      sessions.set(params.session, entry)
      while (sessions.size > keep) sessions.delete(sessions.keys().next().value as number)
      return true
    },
    end: (session) => void sessions.delete(session),
    clockFor: (session) => touch(session)?.clock ?? null,
  }
}
