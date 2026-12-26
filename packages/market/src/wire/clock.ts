// SPDX-License-Identifier: AGPL-3.0-only
import type { ReplayClockParams } from './protocol.ts'

// 服务里的时钟（形状同模拟市场的 SimClock，结构兼容）：数据源的「现在」和定时都从这里来，测试可以注入。

export type ServiceClock = {
  now(): number
  /** 每 ms 毫秒调一次 tick，返回停止函数。 */
  every(ms: number, tick: () => void): () => void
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

/**
 * 一段回放的时钟。settled 是界面这时肯定也走到了的那一刻：界面点暂停时停在它自己那一刻，消息到服务之前服务还在往前推算，
 * 所以放着时晚一拍（REPLAY_TICK_MS）；停着就是 now。收不回来的事（撮合）按它算，不会算到停住以后去。
 */
export type ReplaySessionClock = ServiceClock & { settled(): number }

/** 服务里的回放段：参数由前端经 replay.set 同步（rev 单调，只收更大的），每段一个时钟，同一段总是同一个对象。 */
export type ReplayRegistry = {
  /** 收下这份参数；rev 不比已有的大就忽略，返回是否收下。 */
  set(params: ReplayClockParams): boolean
  end(session: number): void
  /** 这一段回放的时钟（读的总是最新参数）；没有这一段返回 null。 */
  clockFor(session: number): ReplaySessionClock | null
  /**
   * 现在的这一段回放：最近一次收下参数的那一段（界面同一时刻只有一段回放在放），连同它回放到的时刻；它结束了、被挤掉了是 null。
   * 服务里的回放场所（交易，决策记录 0029）据此知道「现在在回放哪一段」。
   */
  current(): { session: number; time: number } | null
  /** 回放开始、换段、结束、参数变了（播放、暂停、前进、改速度）时通知；返回取消订阅函数。 */
  subscribe(listener: () => void): () => void
}

/**
 * 最多留 keep 段（按最近使用）：停了再开的回放编号一直往上数，旧的不会再被用。
 * 收下新的参数（播放、暂停、前进一根、改速度）时，这一段登记着的定时马上跑一遍：回放时刻变了，订阅不等下一次定时才推
 * （手动拨的测试时钟没有定时，不跑这一遍就永远不推）。
 */
export function createReplayRegistry(base: ServiceClock, keep = 8): ReplayRegistry {
  type Entry = { params: ReplayClockParams; clock: ReplaySessionClock; ticks: Set<() => void> }
  const sessions = new Map<number, Entry>()
  /** 最近结束的一段：页面从前进后退缓存里回来时还是它，图表的订阅手里还拿着它的时钟，要接着用同一个。 */
  let ended: { session: number; entry: Entry } | null = null
  const listeners = new Set<() => void>()
  let latest: number | null = null
  const notify = () => {
    for (const listener of listeners) listener()
  }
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
        latest = params.session
        notify()
        for (const tick of new Set(known.ticks)) tick()
        return true
      }
      const back = ended?.session === params.session ? ended.entry : null
      if (back) back.params = params
      const entry: Entry = back ?? {
        params,
        ticks: new Set(),
        clock: {
          now: () => replayTime(entry.params, base.now()),
          settled: () =>
            replayTime(
              entry.params,
              Math.max(entry.params.wall, base.now() - (entry.params.playing ? REPLAY_TICK_MS : 0)),
            ),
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
      latest = params.session
      ended = null
      notify()
      for (const tick of new Set(entry.ticks)) tick()
      return true
    },
    end(session) {
      const entry = sessions.get(session)
      if (!entry) return
      sessions.delete(session)
      ended = { session, entry }
      if (latest === session) latest = null
      notify()
    },
    clockFor: (session) => touch(session)?.clock ?? null,
    current() {
      const entry = latest === null ? undefined : sessions.get(latest)
      return entry && latest !== null ? { session: latest, time: Math.floor(entry.clock.now()) } : null
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
