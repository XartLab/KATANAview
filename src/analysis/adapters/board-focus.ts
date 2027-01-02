// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, use, useEffect, useEffectEvent, useLayoutEffect, useMemo, type RefObject } from 'react'
import { sameTheme } from '@katanaview/market/cn-themes'
import { relatedRow } from '../theme-focus'

export type ThemeOverview = { name: string; day: string; symbols: readonly string[] }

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
  pick: (name: string, overview?: ThemeOverview) => void
}

export const BoardFocusContext = createContext<BoardFocus | null>(null)
export const useBoardFocus = (): BoardFocus | null => use(BoardFocusContext)

/**
 * 自己记着点中了哪个板块的件（资金轮动、板块强弱图）跟看板对齐：names 里有选中的题材就点中它，没有或取消了就收起。
 * names 到了、选中的变了才对一次，件里自己的点击不受影响。
 */
export function useFollowFocus(
  names: readonly string[],
  picked: string,
  pick: (name: string, overview?: ThemeOverview) => void,
): void {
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

/** 这一格按股票（或快讯）列、看板选中了题材时：题材的名字与名单。没选、认不出、不在看板里都是 null，件照旧。 */
/** 右栏显示的那只票（带交易所后缀，跟看板的 `symbol` 动作同一写法）：认得的件点亮它；右栏关着是空串，不在带右栏的看板里是 null。 */
export const BoardStockContext = createContext<string | null>(null)
export const useBoardStock = (): string | null => use(BoardStockContext)

export type BoardRelated = { name: string; members: ReadonlySet<string> }

export const BoardRelatedContext = createContext<BoardRelated | null>(null)

/** 看板选中的题材名；没选、认不出是空串。 */
export const useRelatedName = (): string => use(BoardRelatedContext)?.name ?? ''

type Row = Readonly<Record<string, unknown>>

export type Related = {
  /** 代码或一行跟选中的题材无关：要变暗。没选题材、说不上的是 false。 */
  dim: (item: string | Row) => boolean
  /** 有关的排到前面，其余次序不动。没选题材时原样返回。 */
  first: <T>(items: readonly T[], of: (item: T) => string | Row) => readonly T[]
  /** 摊在元素上的标记：有关的带 data-related，无关的带 data-dim（theme-focus.css）。 */
  mark: (item: string | Row) => { 'data-related'?: true; 'data-dim'?: true }
}

/** 选中题材后，一格里的票谁亮谁暗、谁在前（#3124）：一只票都不去掉。 */
export function useRelated(): Related {
  const related = use(BoardRelatedContext)
  return useMemo(() => {
    const has = (item: string | Row) =>
      related === null
        ? null
        : typeof item === 'string'
          ? related.members.has(item)
          : relatedRow(item, related.name, related.members)
    return {
      dim: (item) => has(item) === false,
      first: (items, of) =>
        related === null
          ? items
          : [...items.filter((item) => has(of(item)) !== false), ...items.filter((item) => has(of(item)) === false)],
      mark: (item) => {
        const on = has(item)
        return on === null ? {} : on ? { 'data-related': true } : { 'data-dim': true }
      },
    }
  }, [related])
}

/** 组件库的件不让往它的行上挂属性：画完照元素上的编号补标记。selector 选出行，of 从行上读代码。 */
export function useRelatedMarks(
  root: RefObject<HTMLElement | null>,
  selector: string,
  of: (element: HTMLElement) => string | undefined,
): void {
  const { mark } = useRelated()
  useLayoutEffect(() => {
    for (const element of root.current?.querySelectorAll<HTMLElement>(selector) ?? []) {
      const on = mark(of(element) ?? {})
      element.toggleAttribute('data-related', on['data-related'] === true)
      element.toggleAttribute('data-dim', on['data-dim'] === true)
    }
  })
}
