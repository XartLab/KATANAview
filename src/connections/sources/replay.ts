// SPDX-License-Identifier: AGPL-3.0-only
// 行情回放（#251，照 TradingView 的 Bar Replay，2026-10-11 读自其帮助中心 support/solutions/43000712747）：选一个过去的起点，
// 行情从那一刻起一步一步重放，每一步推进「回放周期」那么多市场时间，每秒走几步由速度定。
// 不碰 React 与 DOM：主线程、画图 Worker、订单流 Worker 各有一份这里的模块状态，主线程改了经消息发给两个 Worker（main.tsx），
// 各自按同一组参数算「现在是回放的哪一刻」。数据源怎么换成回放的在 sources.ts。
// - 同一时间只有一段回放；每段一个编号，换起点、退出再开都换一段，面板按编号重接数据，不接着旧的往下画。
// - 回放有范围：单图只有发起的那张图跟着走，全部图表时所有图（含市场深度、磁带、热力图，照 ATAS）一起走。
// - 回放时刻 = 对齐那一刻的回放时刻 + 走过的整步数 × 回放周期；暂停时不走。播放、暂停、换速度时重新对齐，回放时刻连续、不跳。
// - 不设终点，一直放到追上现在，追上了就停在现在。

import { symbolFits } from '@katanaview/market/formula'
import { replayTime } from '@katanaview/market/wire/clock'

export type ReplayScope = 'single' | 'all'

export type Replay = {
  /** 第几段回放。 */
  session: number
  scope: ReplayScope
  /** 发起回放的图表面板 id：单图时只有它跟着回放走；全部图表时控制条也在它上面。 */
  owner: string
  /** 起点（回放的时刻，毫秒 epoch）。 */
  start: number
  /** 回放周期：每一步推进多少市场时间（毫秒）。 */
  step: number
  /** 速度：每秒走几步。 */
  speed: number
  playing: boolean
  /** 上一次对齐：那一刻的墙上时间与回放时刻。 */
  wall: number
  time: number
  /** 第几次改动（开始时是 1，播放、暂停、换速度、换周期、单步都加一）：同步给本机服务时当 rev，几个线程发同一组参数，服务只收更大的，所以重发无害。 */
  rev: number
}

/**
 * 速度档（每秒走几步）。TradingView 界面上的速度档帮助中心没写（2026-10-11 读），没法核对；ATAS 的回放是 ×1 到 ×1000（帮助中心 Replay 页）。
 * 数据源每 100ms 取一次回放时刻，一次可以走过好几步。×100 以上只给步子很小的回放（见 panels/chart/replay/replay.ts 的 speedChoices）。
 */
export const REPLAY_SPEEDS = [1, 2, 5, 10, 30, 60, 100, 300, 1000] as const

/** 主线程发给 Worker 的消息：回放变了（null 是停了）。 */
export type ReplayMessage = { type: 'replay'; replay: Replay | null }

/** 现在是回放的哪一刻：放着时一步一步往前走，追上现在就停在现在。前端与本机服务共用这一个函数（市场包的 wire，#324）。 */
export { replayTime }

/** 追上现在了没有。 */
export const caughtUp = (replay: Replay, wall: number) => replayTime(replay, wall) >= wall

/** 面板跟不跟这段回放走：全部图表时都跟，单图时只有发起的那张图。panelId 不给的（深度、磁带这类）只在全部图表时跟。 */
export const replayFollows = (replay: Replay | null, panelId?: string): replay is Replay =>
  replay !== null && (replay.scope === 'all' || (panelId !== undefined && replay.owner === panelId))

export type ReplayStart = Pick<Replay, 'session' | 'scope' | 'owner' | 'start' | 'step' | 'speed'> & {
  /** 默认暂停着开始（照 TradingView：选好起点后自己按播放）。 */
  playing?: boolean
  /** 继续存下的会话时用：回放时刻不在起点，在上次看到的那一刻。 */
  time?: number
}

export const startReplay = (init: ReplayStart, wall: number): Replay => ({
  ...init,
  playing: init.playing ?? false,
  rev: 1,
  wall,
  time: Math.min(init.time ?? init.start, wall),
})

/** 播放或暂停：先按旧的走到现在再对齐，回放时刻不跳。 */
export const playReplay = (replay: Replay, playing: boolean, wall: number): Replay => ({
  ...replay,
  playing,
  rev: replay.rev + 1,
  wall,
  time: replayTime(replay, wall),
})

/** 前进一步（一个回放周期）：停在新的一刻，不追过现在。 */
export const stepReplay = (replay: Replay, wall: number): Replay => ({
  ...replay,
  playing: false,
  rev: replay.rev + 1,
  wall,
  time: Math.min(replayTime(replay, wall) + replay.step, wall),
})

/** 换速度：同上，对齐以后按新的速度走。 */
export const replaySpeed = (replay: Replay, speed: number, wall: number): Replay => ({
  ...replay,
  speed,
  rev: replay.rev + 1,
  wall,
  time: replayTime(replay, wall),
})

/** 换回放周期：对齐以后每一步按新的周期走。 */
export const replayStep = (replay: Replay, step: number, wall: number): Replay => ({
  ...replay,
  step,
  rev: replay.rev + 1,
  wall,
  time: replayTime(replay, wall),
})

/**
 * 回放会话（退出时存进工作区，照 TradingView 退出时保存会话、下次可以继续）：回放的范围、品种、图表周期、
 * 看到的最后一根（回放时刻）、回放周期（null 是自动选择）与速度。继续时发起回放的是点「继续」的那张图，暂停着。
 */
export type ReplaySave = {
  scope: ReplayScope
  symbol: string
  timeframe: string
  start: number
  time: number
  step: number | null
  speed: number
  /** 全部图表时参与回放的其他图表的品种与周期（照 TradingView，继续时每张图都回到当时的）；单图时是空的。 */
  peers: ReplayPeer[]
}

export type ReplayPeer = { id: string; symbol: string; timeframe: string }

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

// 从加载页面的毫秒时刻起数：本机服务按编号区分页面的回放（replay.set 的 rev 只在同一编号内单调），刷新页面后从 0 重数会撞上服务里还留着的旧编号。
let sessions = Date.now()
/** 下一段回放的编号（主线程用）：一直往上数，停了再开也不重用旧编号（旧编号的品种目录、数据源缓存都不能接着用）。 */
export const nextSession = () => ++sessions

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** 存档里读回来的会话：形状不对的整个丢掉（不写迁移，旧样子的存档读不出会话就没有会话）。 */
export function decodeReplaySave(value: unknown): ReplaySave | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const save = value as Partial<Record<keyof ReplaySave, unknown>>
  if (save.scope !== 'single' && save.scope !== 'all') return null
  if (typeof save.symbol !== 'string' || !symbolFits(save.symbol)) return null
  if (typeof save.timeframe !== 'string' || save.timeframe.length < 1 || save.timeframe.length > 32) return null
  if (!isNumber(save.start) || !isNumber(save.time) || save.time < save.start) return null
  if (save.step !== null && !(isNumber(save.step) && save.step > 0)) return null
  if (!isNumber(save.speed) || save.speed <= 0) return null
  if (!Array.isArray(save.peers) || save.peers.length > 64) return null
  const peers: ReplayPeer[] = []
  for (const item of save.peers) {
    const peer = item as Partial<Record<keyof ReplayPeer, unknown>> | null
    if (!peer || typeof peer !== 'object') return null
    const { id, symbol, timeframe } = peer
    if (typeof id !== 'string' || id.length < 1 || id.length > 64) return null
    if (typeof symbol !== 'string' || !symbolFits(symbol)) return null
    if (typeof timeframe !== 'string' || timeframe.length < 1 || timeframe.length > 32) return null
    peers.push({ id, symbol, timeframe })
  }
  return {
    scope: save.scope,
    symbol: save.symbol,
    timeframe: save.timeframe,
    start: save.start,
    time: save.time,
    step: save.step,
    speed: save.speed,
    peers,
  }
}

/** 偏好里最多存多少个回放模板。 */
export const MAX_REPLAY_TEMPLATES = 50
export const MAX_TEMPLATE_NAME = 60

/**
 * 回放模板（照 ATAS Market Replay 的模板：把一段回放的设置存下来，以后点一下从头再练；ATAS 的原文未读到，待核对）：
 * 名字加一段回放的范围、品种、图表周期、起点、回放周期与速度。跟会话（ReplaySave）不同的是不记看到哪一根，每次都从起点开始，
 * 跟账户走（存在个人偏好里），不属于哪个工作区。
 */
export type ReplayTemplate = Omit<ReplaySave, 'time'> & { name: string }

/** 偏好里读回来的模板：形状不对的那一个丢掉，名字重复的留第一个。 */
export function decodeReplayTemplates(value: unknown): ReplayTemplate[] {
  if (!Array.isArray(value)) return []
  const out: ReplayTemplate[] = []
  for (const item of value.slice(0, MAX_REPLAY_TEMPLATES)) {
    if (!item || typeof item !== 'object') continue
    const { name } = item as { name?: unknown }
    if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_TEMPLATE_NAME) continue
    if (out.some((template) => template.name === name)) continue
    const save = decodeReplaySave({ ...item, time: (item as { start?: unknown }).start })
    if (!save) continue
    out.push({
      name,
      scope: save.scope,
      symbol: save.symbol,
      timeframe: save.timeframe,
      start: save.start,
      step: save.step,
      speed: save.speed,
      peers: save.peers,
    })
  }
  return out
}

/** 存一个模板：同名的原地替换，新名字加在最后；满了（又是新名字）回 null。 */
export function upsertReplayTemplate(
  list: readonly ReplayTemplate[],
  template: ReplayTemplate,
): ReplayTemplate[] | null {
  const index = list.findIndex((item) => item.name === template.name)
  if (index >= 0) return list.map((item, at) => (at === index ? template : item))
  if (list.length >= MAX_REPLAY_TEMPLATES) return null
  return [...list, template]
}
