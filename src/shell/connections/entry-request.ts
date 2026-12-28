// SPDX-License-Identifier: AGPL-3.0-only

// 交班清单里点「待确认」：要进工作台以后顶栏的待确认对话框自己打开（#2353）。待确认没有面板，入口是顶栏的按钮（PendingQueue），
// 开屏页和顶栏隔着一次路由切换，所以先记一个「想开」，顶栏挂上来时取走。过了 TTL 就当没这回事（进工作区没成功、过很久才挂上来，不弹）。

/** 请求的有效期：进工作区加挂载一般在一秒内；10 秒是宽限，没有实测，量法与结论见 #2360。 */
export const OPEN_PENDING_TTL_MS = 10_000

let requestedAt: number | null = null

export function requestOpenPending(now: number = Date.now()): void {
  requestedAt = now
}

/** 有没有有效的请求（只看，不清）。 */
export function peekOpenPending(now: number = Date.now()): boolean {
  return requestedAt !== null && now - requestedAt <= OPEN_PENDING_TTL_MS
}

/** 取走请求：有效就返回 true，并清掉。 */
export function takeOpenPending(now: number = Date.now()): boolean {
  const fresh = peekOpenPending(now)
  requestedAt = null
  return fresh
}
