// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistGroups } from '../kit/symbol/watchlists'
import { watchlistName } from '../kit/symbol/watchlist-name'

/** 工具条上选「看列表里的哪个分组」（设置 section；空是整个列表）。分组在自选面板里建。 */
export function SectionPicker({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const list = resolveWatchlist(lists, ctx.settings.list)
  const sections = watchlistGroups(list).flatMap((group) => (group.section ? [group.section] : []))
  const chosen = sections.find((section) => section.id === ctx.settings.section)
  const all = t`全部品种`
  const entries: MenuEntry[] = [
    {
      type: 'item',
      label: all,
      checked: chosen === undefined,
      onSelect: () => ctx.dispatch({ type: 'set', key: 'section', value: '' }),
    },
    ...sections.map((section): MenuEntry => ({
      type: 'item',
      label: watchlistName(section),
      checked: section.id === chosen?.id,
      onSelect: () => ctx.dispatch({ type: 'set', key: 'section', value: section.id }),
    })),
  ]
  const label = chosen ? watchlistName(chosen) : all
  return (
    <DropdownTool
      className="kc-tool-text"
      title={t({ message: `分组：${label}`, context: 'tooltip' })}
      label={
        <>
          <b>{label}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={entries}
    />
  )
}
