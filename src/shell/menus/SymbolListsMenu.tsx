// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ListPlus } from 'lucide-react'
import { useState } from 'react'
import { MenuEntries } from '../../panels/kit/toolbar/MenuEntries'
import type { MenuEntry } from '../../panels/kit/types'
import type { ListColor } from '../../panels/kit/symbol/watchlists'

// 品种搜索里一个品种同时勾进 / 勾出几个列表（TSP W09，照 TSP `frontend/src/components/WatchlistAddMenu.tsx` 的「按分组加入」，MIT，2026-12-04 读）：
// 行尾一个小按钮，点开是所有列表的复选，勾一个菜单不关，可以连着勾几个。按钮左边画这个品种在哪几个有颜色的列表里（小圆点，最多 3 个再写 +N），
// 不开菜单也看得出它在哪。TSP 的菜单只能选一个分组加入、选了就关；我们是复选、能加能去。

export type SymbolListsOption = { id: string; name: string; color: ListColor | null }

/** 圆点最多画几个：再多写 +N。3 是一行 14px 的格里放得下又不成一串彩条的数（我们定的，没有出处）。 */
const MAX_DOTS = 3

export function SymbolListsMenu({
  code,
  lists,
  member,
  onToggle,
}: {
  /** 品种的代码（读屏与提示用）。 */
  code: string
  lists: readonly SymbolListsOption[]
  /** 它在哪些列表里（列表 id）。 */
  member: ReadonlySet<string>
  onToggle: (list: string) => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const colored = lists.filter((list) => list.color && member.has(list.id))
  const entries: MenuEntry[] = lists.map((list) => ({
    type: 'item',
    label: list.name,
    checked: member.has(list.id),
    keep: true,
    icon: list.color ? <i className={`kc-list-dot is-flag-${list.color}`} aria-hidden="true" /> : undefined,
    onSelect: () => onToggle(list.id),
  }))
  const count = member.size
  const label = t`${code} 加进哪些列表（在 ${count} 个里）`
  return (
    // 行本身点一下是勾当前列表：这一格里的点击不往上冒
    <span className="kc-ss-lists" onClick={(event) => event.stopPropagation()}>
      {colored.length > 0 && (
        <span className="kc-ss-list-dots" aria-hidden="true">
          {colored.slice(0, MAX_DOTS).map((list) => (
            <i key={list.id} className={`kc-list-dot is-flag-${list.color}`} />
          ))}
          {colored.length > MAX_DOTS && <small>+{colored.length - MAX_DOTS}</small>}
        </span>
      )}
      <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          className={`kc-ss-lists-btn${count > 0 ? ' is-in' : ''}`}
          aria-label={label}
          title={t({ message: '加进几个列表：勾一个不关，可以连着勾', context: 'tooltip' })}
        >
          <ListPlus aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" sideOffset={2} aria-label={label}>
          <MenuEntries entries={entries} />
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
