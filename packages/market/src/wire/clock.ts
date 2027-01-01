// SPDX-License-Identifier: AGPL-3.0-only
import type { ReplayClockParams } from './protocol.ts'
import { createReplayMatching, type ReplayMatching } from './replay-matching.ts'

// 服务里的时钟（形状同模拟市场的 SimClock，结构兼容）：数据源的「现在」和定时都从这里来，测试可以注入。

export type ServiceClock = {
  now(): number
  /** 每 ms 毫秒调一次 tick，返回停止函数。 */
  every(ms: number, tick: () => void): () => void
  /** 回放的时钟（createReplayRegistry 造的）：按它打开的数据源只读存档，不定时采、不写盘，否则回放的日子会写进实盘那份。 */
  readonly replay?: true
}

/** 回放时钟的参数里算回放时刻用到的那几项（前端的 Replay 比它多几项，也满足它）。 */
export type ReplayClockState = Pick<ReplayClockParams, 'step' | 'speed' | 'playing' | 'wall' | 'time'>

/** 现在是回放的哪一刻：放着时一步一步往前走，追上现在就停在现在。前端的回放（src/connections/sources/replay.ts）与服务共用这一个函数。 */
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
  /** 页面播到了 time（播放时定期报，发命令以前也报）：撮合跟到这里。 */
  seen(session: number, time: number): void
  /** 这一段结束了；time 是页面停在的那一刻。 */
  end(session: number, time?: number): void
  /** 这一段回放的时钟（读的总是最新参数）；没有这一段返回 null。 */
  clockFor(session: number): ServiceClock | null
  /** 撮合和交易看到的回放：只走到页面确认过的那一刻。 */
  matching: ReplayMatching
}

/**
 * 最多留 keep 段（按最近使用）：停了再开的回放编号一直往上数，旧的不会再被用。
 * 收下新的参数（播放、暂停、前进一根、改速度）时，这一段登记着的定时马上跑一遍：回放时刻变了，订阅不等下一次定时才推
 * （手动拨的测试时钟没有定时，不跑这一遍就永远不推）。
 */
export function createReplayRegistry(base: ServiceClock, keep = 8): ReplayRegistry {
  type Entry = { params: ReplayClockParams; clock: ServiceClock; ticks: Set<() => void> }
  const sessions = new Map<number, Entry>()
  /** 最近结束的一段：页面从前进后退缓存里回来时还是它，图表的订阅手里还拿着它的时钟，要接着用同一个。 */
  let ended: { session: number; entry: Entry } | null = null
  const progress = createReplayMatching(base)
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
        progress.set(params.session, params.time)
        for (const tick of new Set(known.ticks)) tick()
        return true
      }
      const back = ended?.session === params.session ? ended.entry : null
      if (back) back.params = params
      const entry: Entry = back ?? {
        params,
        ticks: new Set(),
        clock: {
          replay: true,
          now: () => replayTime(entry.params, base.now()),
          every: (ms, tick) => {
            // 各登记各的：同一个函数登记两次，取消一个不影响另一个。
            const mine = () => tick()
            entry.ticks.add(mine)
            const stop = base.every(Math.min(ms, REPLAY_TICK_MS), tick)
            return () => {
              entry.ticks.delete(mine)
              stop()
            }
          },
        },
      }
      sessions.set(params.session, entry)
      while (sessions.size > keep) sessions.delete(sessions.keys().next().value as number)
      ended = null
      progress.set(params.session, params.time)
      for (const tick of new Set(entry.ticks)) tick()
      return true
    },
    seen: progress.seen,
    end(session, time) {
      const entry = sessions.get(session)
      if (!entry) return
      sessions.delete(session)
      ended = { session, entry }
      progress.end(session, time)
    },
    clockFor: (session) => touch(session)?.clock ?? null,
    matching: progress.matching,
  }
}
