// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { LINK_GROUPS } from '@katana-ui/react'
import { LinkMark } from '../../../ui/LinkMark'
import { DropdownTool } from './MenuEntries'
import { useContext } from 'react'
import { LinkMembersContext, LinkMainContext, SymbolYieldedContext } from '../link-main'
import { symbolCode } from '../symbol/symbol-identity'
import { SymbolFlash, useSymbolFlash } from '../symbol/SymbolFlash'
import type { MenuEntry, PanelContext } from '../types'

/**
 * 工具条上的联动组：色点 + 组字母，点开换组。这一格没画品种框时，悬停提示里写当前品种：这一格只留色点与组名，要看它跟着哪个品种，
 * 悬停就知道（#2357）。画布上只有组里的主面板画品种框（link-main.ts）；组里一个看得见的面板都画不出（映射里没有这个组，
 * 例如最大化了品种详情）时，这一格也没画，照样写（#2365 审查）。画布外（LinkMainContext 为 null）不写。
 */
export function GroupTool({
  ctx,
  paired,
  entries,
}: {
  ctx: PanelContext
  /** 没进联动组，但和同一只股票的另一张图一起换品种。 */
  paired: boolean
  entries: readonly MenuEntry[]
}) {
  const { t } = useLingui()
  const { group, symbol } = ctx.instance
  const members = useContext(LinkMembersContext)
  const summaries = LINK_GROUPS.map((target) => {
    const groupMembers = members.filter((m) => m.widget.group === target)
    const others = groupMembers.filter((m) => m.widget.id !== ctx.instance.id)
    const names = others.map((m) => m.label).join(' / ')
    const lead = groupMembers[0]?.widget.symbol
    const action = target !== group && lead ? t`切到 ${lead}` : t`一起换品种`
    const noChart = ctx.instance.kind !== 'chart' && !others.some((m) => m.widget.kind === 'chart')
    return [names ? action + ' · ' + names : '', noChart ? t`当前没有图表跟随` : !names ? t`没有其他面板` : '']
      .filter(Boolean)
      .join(' · ')
  })
  const main = useContext(LinkMainContext)
  // 这一格没画品种框，换品种的闪烁就落在组标记上；画了品种框的格子由品种框闪，这里不重复。
  const yielded = useContext(SymbolYieldedContext)
  const flash = useSymbolFlash(symbol)
  const code =
    main !== null && group !== null && main.get(group) !== ctx.instance.id && symbol !== null
      ? symbolCode(symbol)
      : null
  return (
    <DropdownTool
      className="kc-tool-group"
      title={
        group
          ? code
            ? t({ message: `联动组 ${group} · ${code}`, context: 'tooltip' })
            : t({ message: `联动组 ${group}`, context: 'tooltip' })
          : paired
            ? t({ message: `联动组：同一只的两张一起换`, context: 'tooltip' })
            : t({ message: `联动组：不联动`, context: 'tooltip' })
      }
      hint={
        group && members.length
          ? summaries[LINK_GROUPS.indexOf(group)]
          : group
            ? code
              ? t({
                  message: `联动组 ${group}，当前品种 ${code}：同组的面板一起换品种，在这里点开换组`,
                  context: 'tooltip',
                })
              : t({
                  message: `联动组 ${group}：同组的面板一起换品种，在这里点开换组`,
                  context: 'tooltip',
                })
            : paired
              ? t({ message: `同一只股票的日 K 和分时一起换品种，点开选「不联动」各换各的`, context: 'tooltip' })
              : t({ message: `不联动：这个面板自己换品种，不带动别的面板；点开选联动组`, context: 'tooltip' })
      }
      label={
        <>
          <SymbolFlash count={yielded ? flash : 0} group={group} />
          <LinkMark group={group} label={group ? t`联动组 ${group}` : t`不联动`} />
          {/* 组字母跟颜色一起写出来：只靠颜色分组，色弱的人分不出 A 与 C，看别的面板时也不知道是哪一组（#1647）。 */}
          <span className="kc-group-letter" aria-hidden="true">
            {group ?? '–'}
          </span>
        </>
      }
      entries={
        members.length
          ? entries.map((entry, i) => {
              const index = i - (paired ? 2 : 1)
              if (entry.type !== 'item' || !summaries[index]) return entry
              return { ...entry, label: t`联动组 ${LINK_GROUPS[index]} · ${summaries[index]}` }
            })
          : entries
      }
    />
  )
}
