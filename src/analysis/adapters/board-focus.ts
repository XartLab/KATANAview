// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, use, useEffect, useEffectEvent } from 'react'
import { sameTheme } from '../theme-focus'

/**
 * 这一格一行一个题材（或板块）时，看板告诉它现在选中了哪个（#3124）：件据此描边、变暗，点一行就选它。
 * 不在看板里、这一格不是按题材列的，都是 null，件照旧。
 */
export type BoardFocus = {
  /** 选中的题材；没选是空串。 */
  name: string
  /** 表里题材（板块）的名字在哪一列。 */
  field: string
  /** 选这个题材；空串是取消。 */
  pick: (name: string) => void
}

export const BoardFocusContext = createContext<BoardFocus | null>(null)
export const useBoardFocus = (): BoardFocus | null => use(BoardFocusContext)

/**
 * 自己记着点中了哪个板块的件（钱往哪走、板块强弱图）跟看板对齐：names 里有选中的题材就点中它，没有或取消了就收起。
 * names 到了、选中的变了才对一次，件里自己的点击不受影响。
 */
export function useFollowFocus(names: readonly string[], picked: string, pick: (name: string) => void): void {
  const focus = use(BoardFocusContext)
  const wanted = focus === null ? null : (names.find((name) => sameTheme(name, focus.name)) ?? '')
  const ready = names.length > 0
  const follow = useEffectEvent(() => {
    if (wanted !== null && wanted !== picked) pick(wanted)
  })
  useEffect(() => {
    if (ready) follow()
  }, [wanted, ready])
}
