// SPDX-License-Identifier: AGPL-3.0-only
import type { LedState } from '../../ui/Led'
import type { AttentionSignal, AttentionTopic, PanelInstance } from './types'

// 看不见的页签有事时点灯（#2291，KatanaUI#107「注意力」）：面板在 spec.attention 里说哪些事算它的，这里是两种常用的说法，
// 以及一个页签上记着的事怎么换成灯色。照 tmux 的 monitor-activity：「Windows with activity are highlighted in the status line」
// （man7.org tmux(1)，2026-11-23 读）——看不见的有动静就标出来，不打断。

/** 同品种的这几类事才算：图表、盘口、磁带这类看一个品种的面板。 */
export const sameSymbol =
  (...topics: readonly AttentionTopic[]) =>
  (signal: AttentionSignal, instance: PanelInstance): boolean =>
    topics.includes(signal.topic) && signal.topic !== 'fill' && signal.symbol === instance.symbol

/** 这几类事不论品种都算：账户级的表（订单、成交、仓位）、告警面板。 */
export const anyOf =
  (...topics: readonly AttentionTopic[]) =>
  (signal: AttentionSignal): boolean =>
    topics.includes(signal.topic)

/** 一个页签上记着的事：每类几次（断线只记有没有，是 1）。 */
export type TabMark = Partial<Record<AttentionTopic, number>>

/** 由重到轻：数据断了最要紧（看着的东西已经不对了），告警次之，成交只是有动静。 */
export const TOPIC_ORDER: readonly AttentionTopic[] = ['feed', 'alert', 'fill']

// 灯色照组件卡 StatusLED（design/katana-console/project/components/StatusLED）：danger 是出错，warn 是需要人处理，on 是命中。
const TONE: Record<AttentionTopic, LedState> = { feed: 'danger', alert: 'warn', fill: 'on' }

/** 页签上的灯：取最重的那一类；什么都没记是 null（不画灯，LED 默认熄）。 */
export function markTone(mark: TabMark | undefined): LedState | null {
  const top = TOPIC_ORDER.find((topic) => (mark?.[topic] ?? 0) > 0)
  return top ? TONE[top] : null
}

/** 几个页签的记号合成一份（收进「…N」的那些合起来点一盏灯，#2357）。 */
export const mergeMarks = (marks: readonly TabMark[]): TabMark =>
  Object.fromEntries(TOPIC_ORDER.map((topic) => [topic, marks.reduce((sum, mark) => sum + (mark[topic] ?? 0), 0)]))
