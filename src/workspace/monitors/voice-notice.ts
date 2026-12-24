// SPDX-License-Identifier: AGPL-3.0-only

// 语音播报给提示（AlertToasts）的话（#3048）：一句合并了几条时告诉提示是哪几条；还没解锁就来了要念的事时说一声怎么办。
// 一个发（follow-voice.ts）、一个收（AlertToasts 的 VoiceFeed），同 shell/connections/connected-notice.ts 的写法，不进偏好、不存记录。
// 合并了怎么显示（主会话评审 #3051）：本来就有自己提示的条目（价格告警）不另弹，只在它们的提示上加「合并念」标记；
// 只有合并里含没有自己提示的条目（A 股异动只进收件箱）时才弹一条，而且同一时刻最多一条，后来的合并更新这一条、计数累加。
// 这个取舍是纯函数 foldMerge，AlertToasts 只照它做。

/** 合并进一句的一条：事件 id（价格告警是触发记录的 id，就是它提示的键）、有没有自己的提示、给人看的一行。 */
export type MergedItem = { id: string; own: boolean; label: string }

export type VoiceNotice =
  | {
      kind: 'merged'
      /** 念出来的那一句。 */
      spoken: string
      /** 这一句里的每一条，先念的那条在最前。 */
      items: readonly MergedItem[]
    }
  | { kind: 'locked'; count: number }

type Listener = (notice: VoiceNotice) => void
const listeners = new Set<Listener>()

export function announceVoice(notice: VoiceNotice): void {
  for (const listener of listeners) listener(notice)
}

/** 订阅；返回取消订阅。 */
export function onVoiceNotice(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 那一条「合并念」提示现在写着什么：累计合并念了几条、最近一句、列哪几行（没有自己提示的，最新的在前）。 */
export type MergeToast = { count: number; spoken: string; labels: readonly string[] }

/**
 * 一次合并之后该做什么：marks 是要加「合并念」标记的提示（条目 id → 这条和另外几条合成的那一句）；
 * toast 是那一条合并提示的新内容（null 是这次不用弹也不用改）。previous 是那一条提示还开着时它现在的内容，收起了传 null（从头数）。
 */
export function foldMerge(
  previous: MergeToast | null,
  notice: Extract<VoiceNotice, { kind: 'merged' }>,
): { marks: ReadonlyMap<string, { others: number; spoken: string }>; toast: MergeToast | null } {
  const others = notice.items.length - 1
  const marks = new Map(
    notice.items.filter((item) => item.own).map((item) => [item.id, { others, spoken: notice.spoken }] as const),
  )
  const loose = notice.items.filter((item) => !item.own)
  if (loose.length === 0) return { marks, toast: null }
  return {
    marks,
    toast: {
      count: (previous?.count ?? 0) + notice.items.length,
      spoken: notice.spoken,
      labels: [...loose.map((item) => item.label), ...(previous?.labels ?? [])],
    },
  }
}
