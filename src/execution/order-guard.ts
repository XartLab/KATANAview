// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { currentReplay, replayTime, type Replay } from '../connections/sources/replay'

// 回放时拦下实时单：图停在过去，单却按现在的价成交。所有下单入口都经执行客户端（client.ts），所以只在那里问这一处，面板各自不写判断。
// 参照（2026-12-26 读）：
// - TradingView：回放交易是和模拟交易分开的一种模式（tradingview.com/support/solutions/43000691889）；回放时经券商或 Paper Trading 下的单按实时行情成交。
// - ATAS：回放里的单记在 Replay 账户，不发给券商（help.atas.net/en/support/solutions/articles/72000661942）；开着回放时不要在同一个窗口做实盘（72000661982）。
// 我们照 ATAS 默认进回放账户；TradingView 那种按实时成交的单，先拦下说清楚。

/** order、reverse：会加仓，只能改下到回放账户；close、protect：减风险，确认后照发。 */
export type GuardKind = 'order' | 'reverse' | 'close' | 'protect'

export type GuardIntent = {
  kind: GuardKind
  legs: readonly { account: string; instrument: string }[]
  /** 能不能换成回放账户再下（改单、接受待确认、一次平几个仓位不能）。 */
  toReplay: boolean
}

export type GuardVerdict = { go: 'live' } | { go: 'replay'; account: string } | { go: 'stop'; message: string }

export type GuardAsk = {
  id: number
  intent: GuardIntent
  /** 拦下那一刻回放到的时刻。 */
  time: number
  answer: (verdict: GuardVerdict) => void
}

export type OrderGuard = (intent: GuardIntent) => Promise<GuardVerdict>

/** 这个品种的图在不在回放：全部图表一起回放时都算；单图看发起的那张图，认不出那张图是什么品种时也算。 */
export const replayCovers = (replay: Replay | null, owned: string | null, instrument: string): boolean =>
  replay !== null && (replay.scope === 'all' || owned === null || owned === instrument)

export function createReplayGuard() {
  const store = createStore<{ ask: GuardAsk | null }>({ ask: null })
  let symbolOf: (panelId: string) => string | null = () => null
  let shown = 0
  let ids = 0

  const guard: OrderGuard = (intent) => {
    const replay = currentReplay()
    const owned = replay ? symbolOf(replay.owner) : null
    if (!replay || !intent.legs.some((leg) => replayCovers(replay, owned, leg.instrument)))
      return Promise.resolve({ go: 'live' })
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只有对话框没挂上时才用得到的回执，和执行客户端的拒绝说明同一类
    if (shown === 0) return Promise.resolve({ go: 'stop', message: '图在回放，这单会按现在的价成交，没有下' })
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    store.state.ask?.answer({ go: 'stop', message: '又来了一张单，前一张没有下' })
    return new Promise((resolve) => {
      ids += 1
      const id = ids
      store.setState(() => ({
        ask: {
          id,
          intent,
          time: replayTime(replay, Date.now()),
          answer: (verdict) => {
            if (store.state.ask?.id !== id) return
            store.setState(() => ({ ask: null }))
            resolve(verdict)
          },
        },
      }))
    })
  }

  return {
    store,
    guard,
    /** 工作台告诉这里面板现在是什么品种。 */
    bind(lookup: (panelId: string) => string | null) {
      symbolOf = lookup
    },
    /** 对话框挂上了；返回的函数在卸下时调。 */
    attach() {
      shown += 1
      return () => {
        shown -= 1
      }
    },
  }
}

export const replayGuard = createReplayGuard()
