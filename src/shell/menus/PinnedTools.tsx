// SPDX-License-Identifier: AGPL-3.0-only
import { CountBadge, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { panelName } from '../../panels/registry'
import { MENU_BADGE_SOURCES, useBadgeCounts, type BadgeSource } from './menu-badges'
import { visibleTopMenu, type TopMenuRow } from './top-menu'
import { useTopMenu } from './top-menu-store'

// 顶栏上固定的面板（「顶栏钉住目录项」）：点一下在当前格子里开这个面板，右键取消固定。哪些显示、什么顺序、带不带数字徽标，
// 照「设置 › 菜单」（#2784，top-menu.ts 的 visibleTopMenu）。设置页右边的实时预览也画这一个（preview：不响应点击、不进 Tab 顺序）。

export function PinnedTools({
  pinned,
  onOpen,
  onUnpin,
  preview = false,
}: {
  pinned: readonly string[]
  onOpen?: (kind: string) => void
  onUnpin?: (kind: string) => void
  preview?: boolean
}) {
  const { t } = useLingui()
  const prefs = useTopMenu()
  const rows = visibleTopMenu(pinned, prefs)
  const wanted = new Set<BadgeSource>()
  for (const row of rows) {
    const source = MENU_BADGE_SOURCES[row.kind]?.source
    if (row.badge !== 'off' && source) wanted.add(source)
  }
  const counts = useBadgeCounts(wanted)
  if (rows.length === 0) return null
  const badgeOf = (row: TopMenuRow) => {
    const source = MENU_BADGE_SOURCES[row.kind]?.source
    return row.badge === 'off' || !source ? null : { count: counts[source], mode: row.badge }
  }
  const tool = (row: TopMenuRow) => {
    const badge = badgeOf(row)
    const name = panelName(row.kind)
    const count = badge?.count ?? null
    // 读屏：开着（不是静音）的徽标把数读出来；静音的只读名字。
    const label = badge && badge.mode === 'on' && count !== null && count > 0 ? t`${name}，${count} 条` : name
    return (
      <button
        type="button"
        className="kc-pinned-tool"
        data-kind={row.kind}
        aria-label={label}
        title={preview ? undefined : t({ message: `添加${name}`, context: 'tooltip' })}
        tabIndex={preview ? -1 : undefined}
        onClick={preview ? undefined : () => onOpen?.(row.kind)}
      >
        {name}
        {badge && (
          <CountBadge
            variant="inline"
            count={badge.count ?? 0}
            status={badge.mode === 'muted' ? 'neutral' : undefined}
          />
        )}
      </button>
    )
  }
  if (preview)
    return (
      <div className="kc-pinned-tools" aria-hidden="true" inert>
        {rows.map((row) => (
          <span key={row.kind}>{tool(row)}</span>
        ))}
      </div>
    )
  return (
    <nav className="kc-pinned-tools" aria-label={t`固定的面板`}>
      {rows.map((row) => (
        <ContextMenu key={row.kind}>
          <ContextMenuTrigger asChild>{tool(row)}</ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onSelect={() => onUnpin?.(row.kind)}>{t`取消固定`}</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
    </nav>
  )
}
