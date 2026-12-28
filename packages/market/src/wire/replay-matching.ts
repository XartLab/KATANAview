// SPDX-License-Identifier: AGPL-3.0-only
import type { ServiceClock } from './clock.ts'

// 回放撮合跟着页面走（决策记录 0032）：服务只撮合到发起这段回放的那一页确认已经播到的那一刻，没收到确认就停在原处。
// 页面播放时定期报（replay.seen），暂停、换周期（replay.set）、下单撤单（命令前先报一次）、退出（replay.end）都带着自己的那一刻。
// 服务自己推算的回放时刻（ReplayRegistry.clockFor）只给图表取数用：消息晚到、两边时钟差多少，都不会撮合到页面停住以后去。
//
// 确认和命令按到达的先后排一队：命令要等撮合到它前面最后确认的那一刻才执行，它执行完以前，后来的确认不生效。

/** 一路撮合用的行情。 */
export type MatchLane = {
  /** 已经撮合到页面确认的那一刻，也知道这里有没有数据了。 */
  caughtUp: () => boolean
  /** 取不到，等也没用。 */
  failed: () => boolean
}

export type MatchClock = {
  /** 页面确认已经播到的那一刻。 */
  confirmed(): number
  /** 隔 ms 毫秒调一次，确认往前走了也马上调；返回停止函数。 */
  every(ms: number, tick: () => void): () => void
}

export type ReplayMatching = {
  /** 现在的这一段和页面确认播到的那一刻；没在回放是 null。 */
  current(): { session: number; time: number } | null
  /** 回放开始、换段、结束、参数变了时通知；返回取消订阅函数。 */
  subscribe(listener: () => void): () => void
  clockFor(session: number): MatchClock
  /** 登记一路行情；返回取消函数。 */
  join(session: number, lane: MatchLane): () => void
  /** 登记着的行情有了进展：等着的命令再看一眼。 */
  poke(): void
  /** 已经撮合到确认的那一刻，没有命令在排队：现在就能执行。 */
  settled(): boolean
  /** 排队执行一个命令：先撮合到前面最后确认的那一刻。等不到（取不到、太久）时 caughtUp 是 false。 */
  turn<T>(run: (caughtUp: boolean) => T | Promise<T>): Promise<T>
}

/** 命令最多等多久。 */
const TURN_WAIT_MS = 10_000
/** 退出最多等多久：没补完的进度存着，继续时接着补。 */
const END_WAIT_MS = 3_000
const LOOK_MS = 100

export function createReplayMatching(base: ServiceClock) {
  let now: { session: number; time: number } | null = null
  /** 刚结束的那一段：页面从前进后退缓存里回来时还是它，确认过的那一刻不往回退。 */
  let last: { session: number; time: number } | null = null
  const listeners = new Set<() => void>()
  const ticks = new Set<{ session: number; tick: () => void }>()
  const lanes = new Set<{ session: number; lane: MatchLane }>()
  const watchers = new Set<() => void>()
  const queue: (() => void | Promise<void>)[] = []
  let busy = false

  const notify = () => {
    for (const listener of new Set(listeners)) listener()
  }
  const poke = () => {
    for (const look of new Set(watchers)) look()
  }
  function drain() {
    while (!busy && queue.length > 0) {
      busy = true
      let running: void | Promise<void> = undefined
      try {
        running = queue.shift()!()
        if (running)
          return void running.finally(() => {
            busy = false
            drain()
          })
      } finally {
        if (!running) busy = false
      }
    }
  }
  const push = (job: () => void | Promise<void>) => {
    queue.push(job)
    drain()
  }

  const mine = () => [...lanes].filter((item) => item.session === now?.session).map((item) => item.lane)
  /** 撮合到现在确认的那一刻了没有：是、等不到，或还要等。 */
  function reach(limit: number): boolean | Promise<boolean> {
    const look = () =>
      mine().every((lane) => lane.caughtUp()) ? true : mine().some((lane) => lane.failed()) ? false : null
    const first = look()
    if (first !== null) return first
    const until = base.now() + limit
    return new Promise((resolve) => {
      const check = () => {
        const done = look() ?? (base.now() >= until ? false : null)
        if (done === null) return
        watchers.delete(check)
        stop()
        resolve(done)
      }
      watchers.add(check)
      const stop = base.every(LOOK_MS, check)
    })
  }
  const advance = (session: number, time: number) => {
    if (now?.session !== session || time <= now.time) return
    now.time = time
    for (const item of new Set(ticks)) if (item.session === session) item.tick()
  }

  const matching: ReplayMatching = {
    current: () => (now ? { session: now.session, time: Math.floor(now.time) } : null),
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    clockFor(session) {
      let time = now?.session === session ? now.time : last?.session === session ? last.time : 0
      return {
        confirmed: () => (time = now?.session === session ? now.time : time),
        every(ms, tick) {
          const item = { session, tick }
          ticks.add(item)
          const stop = base.every(ms, tick)
          return () => {
            ticks.delete(item)
            stop()
          }
        },
      }
    },
    join(session, lane) {
      const item = { session, lane }
      lanes.add(item)
      return () => {
        lanes.delete(item)
        poke()
      }
    },
    poke,
    settled: () => !busy && queue.length === 0 && mine().every((lane) => lane.caughtUp()),
    turn: (run) =>
      new Promise((resolve, reject) => {
        push(async () => {
          try {
            resolve(await run(await reach(TURN_WAIT_MS)))
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        })
      }),
  }
  return {
    matching,
    /** 页面开始了一段、或改了参数：time 是它对齐的那一刻，页面已经走到了。 */
    set: (session: number, time: number) =>
      push(() => {
        if (now?.session !== session) {
          // 同一段回来：播放参数里的 time 是上次对齐的那一刻，比确认过的早
          const back = last?.session === session ? last.time : time
          if (now) last = now
          now = { session, time: Math.max(back, time) }
          notify()
          return
        }
        advance(session, time)
        notify()
      }),
    seen: (session: number, time: number) => push(() => advance(session, time)),
    end: (session: number, time?: number) =>
      push(() => {
        if (now?.session !== session) return
        const close = () => {
          last = now
          now = null
          notify()
        }
        try {
          if (time !== undefined) advance(session, time)
        } catch (error) {
          close()
          throw error
        }
        const reached = reach(END_WAIT_MS)
        if (typeof reached === 'boolean') return close()
        return reached.then(close)
      }),
  }
}
