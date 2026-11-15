// SPDX-License-Identifier: AGPL-3.0-only

// 画布改动写进存档的防抖：连续拖动、打字时合成一次写。flush 立刻写掉待写的（接受建议前、面板卸载时用）：
// 不先 flush，人刚改完画布 250 ms 内点「接受」，之后到点的旧快照（不含刚接受的元素）会整份覆盖存档，丢掉刚接受的元素。
// 250 ms 没有实测依据（取个比一次连续输入的间隔略长的值，免得每个按键都写一遍存档），待定：测量票 #2002。
export const PERSIST_DELAY_MS = 250

export function createDebouncedWriter<T>(emit: (value: T) => void, delayMs = PERSIST_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: { value: T } | null = null
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const next = pending
    pending = null
    if (next) emit(next.value)
  }
  return {
    schedule(value: T) {
      pending = { value }
      if (timer) clearTimeout(timer)
      timer = setTimeout(flush, delayMs)
    },
    flush,
    /** 丢掉待写的（存档那边已经换成别的内容，旧快照不能再写）。 */
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      pending = null
    },
  }
}
