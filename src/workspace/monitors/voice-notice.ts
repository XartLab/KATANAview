// SPDX-License-Identifier: AGPL-3.0-only

// 语音播报给提示（AlertToasts）的话（#3048）：一句合并了几条时列出是哪几条；还没解锁就来了要念的事时说一声怎么办。
// 一个发（follow-voice.ts）、一个收（AlertToasts 的 VoiceFeed），同 shell/connections/connected-notice.ts 的写法，不进偏好、不存记录。

export type VoiceNotice =
  | {
      kind: 'merged'
      /** 念出来的那一句。 */
      spoken: string
      /** 这一句里的每一条的短说法，先念的那条在最前。 */
      items: readonly string[]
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
