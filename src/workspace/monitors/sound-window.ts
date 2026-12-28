// SPDX-License-Identifier: AGPL-3.0-only
// 几个窗口、标签页只有一个出声：价格提醒、订单、连接的提示音都认它。用 Web Locks 选，它关掉后轮到下一个；
// 浏览器没有 Web Locks 时每个窗口都出声。

let held = false

/** 这个窗口现在是不是出声的那个。 */
export const holdsSoundWindow = () => held

/** 轮到这个窗口时调 start，它返回的停止函数在关掉时调。返回关掉的函数。 */
export function runInSoundWindow(
  start: () => () => void,
  locks: LockManager | undefined = globalThis.navigator?.locks,
): () => void {
  const release = new AbortController()
  let stop: (() => void) | null = null
  const enter = () => {
    held = true
    stop = start()
  }
  const leave = () => {
    held = false
    stop?.()
    stop = null
  }
  if (locks) {
    const released = new Promise<void>((resolve) => release.signal.addEventListener('abort', () => resolve()))
    locks
      .request('katana.console.alert-voice', { signal: release.signal }, async () => {
        if (release.signal.aborted) return
        enter()
        await released
        leave()
      })
      .catch((error: unknown) => {
        if (!release.signal.aborted) console.error('提醒的提示音与通知停了', error)
      })
  } else enter()
  return () => {
    release.abort()
    leave()
  }
}
