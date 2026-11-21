// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 宿主窗口上算用户手势的事件。跨源 iframe 里的点击与按键不会派发到宿主文档，所以宿主在捕获阶段收到它们，就说明手势发生在宿主页上、不在部件里
 * （pointerup 是为触屏：Chromium 的触屏手势在抬起时才激活）。
 */
export const HOST_GESTURE_EVENTS = ['pointerdown', 'pointerup', 'keydown'] as const

/**
 * 回看窗口（毫秒）：浏览器的瞬时用户激活能撑多久，再加一点余量。HTML 规范把 transient activation duration 留给实现定，Chromium 是 5 s
 * （2026-11-21 读自 Chromium 的实现与 MDN，没在本机量过：待核对，测量票 #2250）。取 5000 加 500 的余量，余量也没有依据，同挂 #2250。
 */
export const HOST_GESTURE_LOOKBACK_MS = 5500

/**
 * 用户此刻在部件里操作吗（#2237 独立安全审 S1）：指针在这一格上，窗口有一次未过期的用户手势，并且宿主页自己最近没收到过手势——
 * 最后一条让这次激活只可能来自部件：宿主页上最后一次手势已经过了回看窗口，还没过期的激活就不是它留下的。
 * 没有最后一条时，用户在同组的图表上点一下、指针再掠过部件，部件就能借这一下换掉品种（审阅者在浏览器里复现过）。
 * 代价：用户在宿主别处点过、窗口时长之内再点部件的行，这一次会被拒，再点一下就行。
 */
export function userOperatingWidget(input: {
  hovered: boolean
  activationActive: boolean
  /** 距宿主页上最近一次手势多久（毫秒），从没有过是 Infinity。 */
  sinceHostGestureMs: number
}): boolean {
  return input.hovered && input.activationActive && input.sinceHostGestureMs > HOST_GESTURE_LOOKBACK_MS
}
