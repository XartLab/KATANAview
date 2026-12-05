// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { RecapDay, RecapSession, RecapSessionId, RecapShape } from '@katanaview/market/cn-recap-sessions'

// 复盘四段（#2704）的句子：由市场包给的结构化结论拼，走翻译；同一份结论永远拼出同一句话，不依赖 Agent。
// 写法例：「成交占全天 28%（每分钟 0.93%），比昨天同段放量 25%，创业板领跌，涨停 3 家、炸板 6 家」。
// 「成交最密」按每分钟占比比（段长 30 / 90 / 90 / 30 分钟不一样），卡上同时写占比与每分钟占比，总结写明「按每分钟算」，同屏一个口径（#2704 评审）。
// 同一个数一屏只出现一次（docs/agents/invariants.md「版式」）：段内各指数的涨跌在卡上的读数里，句子只说谁领涨领跌、不再写数；
// 全天的涨跌在看板报头（市场状态），一句话总结只说形态与强弱，不写数。成交占比与比昨天、涨停炸板只在句子里写。

/** 小数（0.28）写成不带正负号的整数百分比。 */
const share = (ratio: number) => `${Math.round(ratio * 100)}%`

/** 指数的简称（按品种编号；不认得的原样写编号）。 */
export function indexName(symbol: string): string {
  if (symbol === '000001.XSHG') return t`上证`
  if (symbol === '399001.XSHE') return t`深成`
  if (symbol === '399006.XSHE') return t`创业板`
  return symbol
}

/** 时段名与钟点。 */
export function sessionName(id: RecapSessionId): string {
  if (id === 'open') return t`开盘`
  if (id === 'morning') return t`上午`
  if (id === 'afternoon') return t`午后`
  return t`尾盘`
}
export const SESSION_CLOCK: Readonly<Record<RecapSessionId, string>> = {
  open: '09:30–10:00',
  morning: '10:00–11:30',
  afternoon: '13:00–14:30',
  close: '14:30–15:00',
}

/** 句子里说这一段的说法（「开盘半小时」比「开盘」读着顺）。 */
function sessionPhrase(id: RecapSessionId): string {
  if (id === 'open') return t`开盘半小时`
  if (id === 'morning') return t`上午`
  if (id === 'afternoon') return t`午后`
  return t`尾盘半小时`
}

const SHAPE = (shape: RecapShape): string =>
  shape === 'rally'
    ? t`单边上行`
    : shape === 'slide'
      ? t`单边下行`
      : shape === 'fade'
        ? t`冲高回落`
        : shape === 'recover'
          ? t`探底回升`
          : t`区间震荡`

/** 一段的解读（一句，句号结尾）；没到或缺分时的写原因。complete：全天走完了没有（占比写「占全天」还是「占至今」）。 */
export function sessionSentence(session: RecapSession, complete: boolean): string {
  if (session.state === 'pending') return t`还没到这一段。`
  if (session.state === 'gap') return t`这一段没有分时（上游缺了），不解读。`
  const parts: string[] = []
  if (session.share !== null) {
    const value = share(session.share)
    const rate = session.shareRate === null ? null : `${(session.shareRate * 100).toFixed(2)}%`
    parts.push(
      rate === null
        ? complete
          ? t`成交占全天 ${value}`
          : t`成交占至今 ${value}`
        : complete
          ? t`成交占全天 ${value}（每分钟 ${rate}）`
          : t`成交占至今 ${value}（每分钟 ${rate}）`,
    )
  } else if (session.state === 'done' || session.state === 'partial') parts.push(t`成交额取不到`)
  if (session.volume !== null && session.vsPrev !== null) {
    const value = share(Math.abs(session.vsPrev))
    parts.push(
      session.volume === 'heavier'
        ? t`比昨天同段放量 ${value}`
        : session.volume === 'lighter'
          ? t`比昨天同段缩量 ${value}`
          : t`与昨天同段持平`,
    )
  }
  if (session.leader) {
    const name = indexName(session.leader.symbol)
    parts.push(session.leader.role === 'up' ? t`${name}领涨` : t`${name}领跌`)
  } else if (session.indices.some((item) => item.change !== null)) parts.push(t`指数窄幅横盘`)
  if (session.split) parts.push(t`指数分化`)
  if (session.limitUps !== null && session.broken !== null && (session.limitUps > 0 || session.broken > 0)) {
    const ups = session.limitUps
    const broken = session.broken
    // 是 0 的那一项不写（「涨停 0 家」读着像缺数）；两项都是 0 整句不写。
    parts.push(
      ups === 0 ? t`炸板 ${broken} 家` : broken === 0 ? t`涨停 ${ups} 家` : t`涨停 ${ups} 家、炸板 ${broken} 家`,
    )
  }
  if (session.state === 'partial') parts.push(t`这段还在走`)
  if (parts.length === 0) return t`这一段没有可解读的数。`
  return `${parts.join(t({ message: '，', context: '句内分隔' }))}${t({ message: '。', context: '句末' })}`
}

/** 一句话总结：由四段的结论合成；没有一点分时是 null。 */
export function daySentence(day: RecapDay): string | null {
  if (day.through === null) return null
  const parts: string[] = []
  const main = day.day[0]
  if (day.shape !== null && main) {
    const shape = SHAPE(day.shape)
    const name = indexName(main.symbol)
    parts.push(t`${name}${shape}`)
  } else if (main) {
    const through = sessionName(day.through)
    parts.push(t`盘中，走到${through}`)
  }
  if (day.strongest && day.weakest && day.strongest.symbol !== day.weakest.symbol) {
    const strong = indexName(day.strongest.symbol)
    const weak = indexName(day.weakest.symbol)
    parts.push(t`${strong}最强、${weak}最弱`)
  }
  if (day.busiest) {
    const busiest = sessionPhrase(day.busiest)
    parts.push(t`按每分钟算成交最密在${busiest}`)
  }
  if (day.brokenPeak) {
    const peak = sessionPhrase(day.brokenPeak)
    parts.push(t`炸板多在${peak}`)
  }
  if (parts.length === 0) return null
  return `${parts.join(t({ message: '，', context: '句内分隔' }))}${t({ message: '。', context: '句末' })}`
}
