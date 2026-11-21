// SPDX-License-Identifier: AGPL-3.0-only
import type { ServiceEndpoint } from './local-service'
import { localService } from './local-service'

// 情境上报（决策记录 0057、#2209 第 2 步）：注意力路由要知道用户此刻在干什么才能选渠道，这里把「页面可见性、窗口焦点、最近一次输入、下单面板有没有焦点」
// 折成四种状态报给本机服务（POST /attention/context，接口形状见 docs/architecture/local-service.md）：
//   background  页面不可见，或窗口不在前；
//   ordering    窗口在前、下单面板（orderTicket）有焦点；
//   active      窗口在前、最近有输入；
//   idle        窗口在前、IDLE_AFTER_MS 没有输入。
// away（离开）由服务按「最后一次上报超过 5 分钟」推断，前端不报。状态变了才报；同一状态最多每 HEARTBEAT_MS 重报一次，当心跳让服务知道人还在。
// 没连本机服务就不报（服务不在，没有谁要这个）。不碰 React；只在这个文件里碰 window 与 document，测试里换成假的。

export type ReportedActivity = 'ordering' | 'active' | 'idle' | 'background'

/** 窗口在前、这么久没有输入就算 idle。起步值，待定（#2209）。 */
export const IDLE_AFTER_MS = 60_000
/** 同一状态最多隔这么久重报一次，当心跳。起步值，待定（#2209）。 */
export const HEARTBEAT_MS = 30_000
/** 没有事件时多久自己看一眼（发现 idle、到点发心跳）。起步值，待定（#2209）。 */
export const CHECK_MS = 5_000

export type ActivityInputs = {
  /** 页面可见（document.visibilityState）。 */
  visible: boolean
  /** 窗口在前（document.hasFocus()）。 */
  focused: boolean
  /** 下单面板有焦点：当前工作区里有焦点的格子，它显示的面板是下单面板。 */
  ordering: boolean
  /** 最近一次输入的时刻（毫秒）；开始监听时记作现在。 */
  lastInputAt: number
}

export function activityOf(inputs: ActivityInputs, now: number): ReportedActivity {
  if (!inputs.visible || !inputs.focused) return 'background'
  if (inputs.ordering) return 'ordering'
  return now - inputs.lastInputAt < IDLE_AFTER_MS ? 'active' : 'idle'
}

/**
 * 报不报：状态跟上次报的不同就报；相同的话，离上次报满 HEARTBEAT_MS 才再报一次。
 * send 返回 false 是没送出去（没连服务）：不记，下一次检查接着试。
 */
export function createActivityReporter(options: { now: () => number; send: (activity: ReportedActivity) => boolean }) {
  let sent: { activity: ReportedActivity; at: number } | null = null
  return {
    update(inputs: ActivityInputs): void {
      const now = options.now()
      const activity = activityOf(inputs, now)
      if (sent && sent.activity === activity && now - sent.at < HEARTBEAT_MS) return
      if (options.send(activity)) sent = { activity, at: now }
    },
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** 往本机服务报一次；没有服务地址是 false。结果不等：报失败了，下一次心跳再报。 */
export function sendActivity(
  endpoint: () => ServiceEndpoint | null,
  activity: ReportedActivity,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): boolean {
  const at = endpoint()
  if (!at) return false
  fetchImpl(`${at.url}/attention/context`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ activity }),
  }).catch(() => {})
  return true
}

/** 输入事件：有这些就当用户在操作。 */
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

export type ReportingEnvironment = {
  window: EventTarget
  document: EventTarget & { visibilityState: string; hasFocus(): boolean }
  now: () => number
  /** 起一个定时器，返回取消函数。 */
  every: (ms: number, run: () => void) => () => void
}

const browser = (): ReportingEnvironment => ({
  window,
  document,
  now: () => Date.now(),
  every: (ms, run) => {
    const id = setInterval(run, ms)
    return () => clearInterval(id)
  },
})

/** 开始上报；返回停止函数。ordering 每次检查时问一遍（下单面板有没有焦点由外壳按工作区状态答）。 */
export function startAttentionReporting(options: {
  ordering: () => boolean
  endpoint?: () => ServiceEndpoint | null
  fetch?: Fetch
  environment?: ReportingEnvironment
}): () => void {
  const env = options.environment ?? browser()
  const endpoint = options.endpoint ?? (() => localService.endpoint())
  // 本机服务监视器只在有人订阅时才检查：订上，才有地址可用。
  const unwatch = localService.subscribe(() => {})
  let lastInputAt = env.now()
  const reporter = createActivityReporter({
    now: env.now,
    send: (activity) => sendActivity(endpoint, activity, options.fetch),
  })
  const check = () =>
    reporter.update({
      visible: env.document.visibilityState === 'visible',
      focused: env.document.hasFocus(),
      ordering: options.ordering(),
      lastInputAt,
    })
  const onInput = () => {
    lastInputAt = env.now()
    check()
  }
  for (const name of INPUT_EVENTS) env.window.addEventListener(name, onInput, { passive: true })
  env.window.addEventListener('focus', check)
  env.window.addEventListener('blur', check)
  env.document.addEventListener('visibilitychange', check)
  const stopTimer = env.every(CHECK_MS, check)
  check()
  return () => {
    for (const name of INPUT_EVENTS) env.window.removeEventListener(name, onInput)
    env.window.removeEventListener('focus', check)
    env.window.removeEventListener('blur', check)
    env.document.removeEventListener('visibilitychange', check)
    stopTimer()
    unwatch()
  }
}
