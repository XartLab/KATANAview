// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 通知正文这一版只有中文（同 alerts/webhook.ts 的说明） */
// 按 K 线判定的提醒「没在监控」时说一声（#1991）：持续超过一个周期（至少一分钟）才说，好了再说一次，同一个原因的合成一条。
// 够久了、还没来得及说就好了的，断和好合成一条说。
// 脚本坏了、线走到头这类要人去改的不等，马上说。两样都要推手机：以为有人看着、其实没有，比错过一条提醒更糟。

import type { WatchFault, WatchFaultCode } from '@katanaview/alerts'
import type { Tier } from './events.ts'
import type { WatchedAlert } from './watch-alerts.ts'

const MIN_WAIT_MS = 60_000
/** 同一个原因的几条先后几秒内出现，等一等合着说（起步值）。 */
export const GATHER_MS = 3000

/** 定时每秒一次，隔了这么久才来就是机器睡过（起步值）。 */
const JUMP_MS = 10_000

/** 要人去改才会好的。 */
const BROKEN: ReadonlySet<WatchFaultCode> = new Set(['script', 'study', 'novalue', 'ended', 'anchor'])
const TEXT: Record<WatchFaultCode, string> = {
  source: '没有连上的数据源',
  loading: 'K 线一直没取到',
  offline: '行情断了',
  history: 'K 线取不到',
  stale: '该来的 K 线没来',
  polling: '推送断了，靠定时取数',
  gap: '中间缺了 K 线',
  behind: '盘中来得太快没跟上',
  changing: '图上正在改',
  settling: '等最后一次判定',
  script: '脚本跑不起来',
  study: '本机服务算不了这个指标',
  novalue: '算不出值',
  anchor: '画线的起点太早，取不到那时的 K 线',
  ended: '画的线已经走到头',
  noprice: '还没收到这个品种的行情价',
  stalled: '行情价停了',
  lasttrade: '最后成交是早先的',
  noexright: '今天除权除息查不成',
}

type State = {
  alert: WatchedAlert
  fault: WatchFault
  since: number
  /** 说过了没有：说的那件事的键。 */
  told: string | null
  backAt: number | null
}

export type WatchNoticesOptions = {
  now: () => number
  /** 一个周期多长，毫秒。 */
  stepOf: (alert: WatchedAlert) => number
  append: (event: { tier: Tier; code: string; subject: string; key: string; detail: string }) => void
  resolve: (key: string) => void
}

const listed = (items: readonly string[]) => {
  const names = [...new Set(items)]
  return names.slice(0, 5).join('；') + (names.length > 5 ? ` 等 ${names.length} 条` : '')
}
const named = ({ alert }: State) => `${alert.symbol} ${alert.watch.label}`
const symbols = (states: readonly State[]) =>
  [...new Set(states.map(({ alert }) => alert.symbol))].slice(0, 5).join('、')
const clock = (time: number) => new Date(time).toISOString()

export function createWatchNotices({ now, stepOf, append, resolve }: WatchNoticesOptions) {
  const states = new Map<string, State>()
  /** 还没好的那几条用的事件键；一条都不剩就解除。 */
  const release = (key: string) => {
    if (![...states.values()].some((state) => state.told === key)) resolve(key)
  }

  /** 从这一刻起算「持续了多久」：机器睡过去又醒来，钟一下跳了很远，先给它一个周期去补，不急着说。 */
  let from = -Infinity
  let last = now()
  const readyAt = ({ alert, fault, since }: State) =>
    BROKEN.has(fault.code) ? since : Math.max(since, from) + Math.max(MIN_WAIT_MS, stepOf(alert))

  return {
    /** 每秒一次：alerts 是生效中的，faultOf 是现在为什么没在看。 */
    tick(alerts: readonly WatchedAlert[], faultOf: (alert: WatchedAlert) => WatchFault | null) {
      const at = now()
      if (at - last > JUMP_MS) from = at
      last = at
      const active = new Map(alerts.map((alert) => [alert.id, alert]))
      for (const [id, { told }] of states)
        if (!active.has(id)) {
          states.delete(id)
          if (told !== null) release(told)
        }
      for (const alert of alerts) {
        const fault = faultOf(alert)
        const state = states.get(alert.id)
        // 图上正在改，几秒就好：不算坏，也不算好了。到期了等最后一次判定的也不用说。
        if (fault?.code === 'changing' || fault?.code === 'settling') continue
        if (fault && state) Object.assign(state, { alert, fault, backAt: null })
        else if (fault) states.set(alert.id, { alert, fault, since: fault.since ?? at, told: null, backAt: null })
        else if (state?.told === null && state.backAt === null && (BROKEN.has(state.fault.code) || at < readyAt(state)))
          states.delete(alert.id)
        else if (state) state.backAt ??= at
      }

      const due = [...states.values()].filter(
        (state) => state.told === null && state.backAt === null && at >= readyAt(state),
      )
      for (const code of new Set(due.map(({ fault }) => fault.code))) {
        const group = due.filter(({ fault }) => fault.code === code)
        // 头一条到点以后再等几秒，后面跟着到点的一起说。
        const first = Math.min(...group.map(readyAt))
        if (at - first < GATHER_MS) continue
        const key = `alert.unwatched:${code}:${at}`
        for (const state of group) state.told = key
        const details = [...new Set(group.flatMap(({ fault }) => (fault.detail ? [fault.detail.slice(0, 200)] : [])))]
        append({
          tier: 'action',
          code: 'alert.unwatched',
          subject: symbols(group),
          key,
          detail: `${group.length} 条提醒没在监控：${TEXT[code]}${details.length > 0 ? `（${details.slice(0, 3).join('；')}）` : ''}，从 ${clock(Math.min(...group.map(({ since }) => since)))} 起。${listed(group.map(named))}`,
        })
      }

      const back = [...states.values()].filter(({ backAt }) => backAt !== null)
      if (back.length === 0 || back.some(({ backAt }) => at - backAt! < GATHER_MS)) return
      for (const { alert } of back) states.delete(alert.id)
      for (const key of new Set(back.map(({ told }) => told))) if (key !== null) release(key)
      const done = `alert.watching:${at}`
      const untold = back.filter(({ told }) => told === null)
      const spans = untold.map(({ since, backAt }) => backAt! - since)
      const after = [
        ...(back.some(({ alert }) => alert.watch.timing === 'close') ? ['收盘后判的把没看着的那段补判'] : []),
        ...(back.some(({ alert }) => alert.watch.timing === 'live') ? ['盘中实时的从现在看起，断着的不补'] : []),
      ].join('，')
      const head =
        untold.length === back.length
          ? `${back.length} 条提醒断过 ${Math.round(Math.max(...spans) / 1000)} 秒，已恢复（${[...new Set(untold.map(({ fault }) => TEXT[fault.code]))].join('；')}）`
          : `${back.length} 条提醒恢复监控`
      append({
        tier: 'action',
        code: 'alert.watching',
        subject: symbols(back),
        key: done,
        detail: `${head}，${after}：${listed(back.map(named))}`,
      })
      // 没什么要处理的：推出去就算完。
      resolve(done)
    },
  }
}
