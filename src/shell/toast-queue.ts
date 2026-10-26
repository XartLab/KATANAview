// SPDX-License-Identifier: AGPL-3.0-only

// 弹出提示的去留（#747）：照 ATAS 桌面通知的 Duration 与 Max. Count（Common Settings，2026-10-26 读自其知识库）。
// 哪几条该收起由这个纯函数算，时钟从外面传进来（单测拨时间，不真等）；AlertToasts 定时问一次，把要收的交给 Base UI 收起（带收起动画）。
// 告警面板的触发记录不经这里，收起提示不删记录。

export type QueuedToast = {
  id: string
  /** 弹出的时刻（毫秒）。 */
  shownAt: number
  /** 一直留着、不按时长收（关了自动收起的告警提示）；超出条数照样收。 */
  sticky: boolean
}

export type ToastLimits = {
  /** 同时最多几条。 */
  max: number
  /** 显示多久（毫秒）。 */
  durationMs: number
}

/**
 * 该收起的提示：先收到时的（弹出满时长、不是一直留着的），剩下的超过条数时从最旧的收起，只留最新的 max 条。
 * toasts 按弹出先后排（旧的在前），返回要收起的 id（同样旧的在前）。
 */
export function toastsToClose(toasts: readonly QueuedToast[], now: number, limits: ToastLimits): string[] {
  const expired = (toast: QueuedToast) => !toast.sticky && now - toast.shownAt >= limits.durationMs
  const left = toasts.filter((toast) => !expired(toast))
  const overflow = new Set(left.slice(0, Math.max(0, left.length - limits.max)).map((toast) => toast.id))
  return toasts.filter((toast) => expired(toast) || overflow.has(toast.id)).map((toast) => toast.id)
}

/**
 * 暂停（指针停着、焦点在里面、窗口没在前台）结束后续上剩下的时间：弹出时刻往后挪暂停了的那段，
 * 暂停中弹出的从结束时起算满时长（照 Base UI toast 的 pauseTimers / resumeTimers）。
 */
export function resumeAfterPause(toasts: readonly QueuedToast[], pausedAt: number, now: number): QueuedToast[] {
  return toasts.map((toast) => ({ ...toast, shownAt: toast.shownAt + now - Math.max(toast.shownAt, pausedAt) }))
}
