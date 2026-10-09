// 市场回放（#132，照 ATAS 的 Replay，2026-10-09 读自 help.atas.net）：选一个过去的时刻，行情从那一刻起按选的速度重放。
// 不碰 React 与 DOM：主线程、画图 Worker、订单流 Worker 各有一份这里的模块状态，主线程改了经消息发给两个 Worker（main.tsx），
// 各自按同一组参数算「现在是回放的哪一刻」。数据源怎么换成回放的在 sources.ts。
// - 同一时间只有一段回放（#132 决定 1）；每段一个编号，换起点、停了再开都换一段，面板按编号重接数据，不接着旧的往下画。
// - 回放时刻 = 对齐那一刻的回放时刻 + 墙上时间流逝 × 速度；暂停时不走。播放、暂停、换速度时重新对齐，回放时刻连续、不跳。
// - 不设终点，一直放到追上现在，追上了就停在现在（#132 决定 2）。

export type Replay = {
  /** 第几段回放。 */
  session: number
  /** 起点（回放的时刻，毫秒 epoch）。 */
  start: number
  /** 回放一秒走几秒。 */
  speed: number
  playing: boolean
  /** 上一次对齐：那一刻的墙上时间与回放时刻。 */
  wall: number
  time: number
}

/** 速度六档（#132 决定 3）。 */
export const REPLAY_SPEEDS = [1, 2, 5, 10, 30, 60] as const

/** 主线程发给 Worker 的消息：回放变了（null 是停了）。 */
export type ReplayMessage = { type: 'replay'; replay: Replay | null }

/** 现在是回放的哪一刻：放着时按速度往前走，追上现在就停在现在。 */
export function replayTime(replay: Replay, wall: number): number {
  const time = replay.playing ? replay.time + (wall - replay.wall) * replay.speed : replay.time
  return Math.min(time, wall)
}

/** 追上现在了没有。 */
export const caughtUp = (replay: Replay, wall: number) => replayTime(replay, wall) >= wall

export const startReplay = (session: number, start: number, speed: number, wall: number): Replay => ({
  session,
  start,
  speed,
  playing: true,
  wall,
  time: Math.min(start, wall),
})

/** 播放或暂停：先按旧的走到现在再对齐，回放时刻不跳。 */
export const playReplay = (replay: Replay, playing: boolean, wall: number): Replay => ({
  ...replay,
  playing,
  wall,
  time: replayTime(replay, wall),
})

/** 换速度：同上，对齐以后按新的速度走。 */
export const replaySpeed = (replay: Replay, speed: number, wall: number): Replay => ({
  ...replay,
  speed,
  wall,
  time: replayTime(replay, wall),
})

// 这个线程里现在的回放。

let current: Replay | null = null
const listeners = new Set<() => void>()

export const currentReplay = (): Replay | null => current

export function setReplay(next: Replay | null): void {
  if (next === current) return
  current = next
  for (const listener of listeners) listener()
}

export function subscribeReplay(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

let sessions = 0
/** 下一段回放的编号（主线程用）：一直往上数，停了再开也不重用旧编号（旧编号的品种目录、数据源缓存都不能接着用）。 */
export const nextSession = () => ++sessions
