// SPDX-License-Identifier: AGPL-3.0-only

// 「离开多久」的依据（#2353）：工作台开着、看得见的时候，每隔一会儿把时刻写进本机存储；页面藏起来或关掉时再写一次。
// 开屏页读它算「离开 7 小时」。单独一个键，不进个人偏好：偏好对象是整份读写的，多一个每分钟都变的字段会让每次写偏好都带上它；
// 崩溃、断电没有「关掉」那一下，所以靠定时写，最多差一个 SEEN_BEAT_MS。

export const LAST_SEEN_KEY = 'katana.console.last-seen.v1'
/** 多久写一次：起步值 30 秒（离开时长以分钟计，差半分钟不影响「离开多久」的读数），没有实测，量法与结论见 #2360。 */
export const SEEN_BEAT_MS = 30_000

export function readLastSeen(storage: Pick<Storage, 'getItem'> = localStorage): number | null {
  try {
    const value = Number(storage.getItem(LAST_SEEN_KEY))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function writeLastSeen(now: number, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(LAST_SEEN_KEY, String(now))
  } catch {
    /* 存储不可用：没有记录，开屏页就不写时长 */
  }
}

/** 在工作台里调用：开着就记，藏起来或关掉再记一次。返回停止函数。 */
export function trackLastSeen(now: () => number = Date.now): () => void {
  const mark = () => writeLastSeen(now())
  const onVisibility = () => mark()
  mark()
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') mark()
  }, SEEN_BEAT_MS)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', mark)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', mark)
    mark()
  }
}
