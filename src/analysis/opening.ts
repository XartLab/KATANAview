// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { scheduleAnimationFrame } from '../time/ui-clock'
import type { FetchRegistry } from './fetching'

/** 第一次打开最多等多久再亮相（毫秒）：跟加载件同一个值，不到半秒的等待什么也不画（KatanaUI loading-gate.ts 的 LOADING_DELAY_MS）。 */
export const OPENING_MS = 500

/** 数据到齐、或过了半秒，叫一声 open（只叫一次）。返回的函数是不等了。 */
export function whenOpened(fetching: Pick<FetchRegistry, 'list' | 'subscribe'>, open: () => void): () => void {
  let cancel = () => {}
  const done = () => {
    stop()
    open()
  }
  // 取完以后隔两帧：第一帧画上结果，靠这份结果再去取的那几个查询也在这时登记，还有在取的就接着等。
  const check = () => {
    cancel()
    if (fetching.list().length === 0)
      cancel = scheduleAnimationFrame(() => {
        cancel = scheduleAnimationFrame(done)
      })
  }
  const timer = setTimeout(done, OPENING_MS)
  const unsubscribe = fetching.subscribe(check)
  const stop = () => {
    clearTimeout(timer)
    cancel()
    unsubscribe()
  }
  check()
  return stop
}

/**
 * 一张 surface 是不是还在开场：数据还在路上、又没过半秒。到齐就一起亮相，不先画一列「—」再被真数据一块块顶开；
 * 过了半秒照样画出来，各块显示自己的加载态。只管第一次：开场以后换参数、定时重取都不再藏。
 */
export function useOpening(fetching: FetchRegistry | undefined): boolean {
  const [opened, setOpened] = useState<FetchRegistry>()
  useEffect(() => (fetching ? whenOpened(fetching, () => setOpened(fetching)) : undefined), [fetching])
  return fetching !== undefined && opened !== fetching
}
