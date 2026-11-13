// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { inputClass } from '../ui/TextInput'
import { Pin } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import type { Settings } from './kit/types'
import { type CatalogEntry, type PanelKind } from './catalog'
import { catalogSettings } from './catalog-settings'
import { isBuilt } from './registry'

/**
 * 新面板目录 → 一张平铺的、带搜索的列表（#1832）。「+ → 新面板」、空格子「选择一个面板」、右键「替换面板」共用，所以最多两层菜单。
 * 顶上一个搜索框（打字过滤，↑↓ 走列表，Enter 选中），分组用 .k-pop-group 小标题，过滤到整组都没有时标题也收起，列表超高由弹层滚动。
 * 过滤与键盘走 Base UI 1.9.0 的 Menu.FilterProvider / Input / List / Empty（输入框的焦点留在输入框里，高亮用虚拟焦点；
 * 2026-11-13 读 node_modules/@base-ui/react/menu 的类型与源码）。调用方要把自己的 Menu.Root / Menu.SubmenuRoot 包进 Menu.FilterProvider。
 * 搜索框的占位与「没有匹配」的文案照 TradingView 指标对话框的搜索（占位 Search、无结果 No results，2026-11-13 凭记忆，待核对）。
 */
export function CatalogItems({
  entries,
  onPick,
  pinned,
  onPin,
}: {
  entries: readonly CatalogEntry[]
  /** 选中一项：面板种类，和（内置分析工具入口才有的）初始设置。 */
  onPick: (kind: PanelKind, settings?: Settings) => void
  pinned?: readonly PanelKind[]
  onPin?: (kind: PanelKind) => void
}) {
  const { t } = useLingui()
  const input = useRef<HTMLInputElement>(null)
  // 悬停打开子菜单时焦点还在父项上，不抢过来用户就得再点一下搜索框才能打字；目录一打开（弹层挂载）就把焦点给搜索框。
  useEffect(() => input.current?.focus({ preventScroll: true }), [])
  const row = (entry: Extract<CatalogEntry, { type: 'item' }>): ReactNode => {
    const { item } = entry
    const isPinned = pinned?.includes(item.kind) ?? false
    const pinTip = isPinned
      ? t({ message: '取消固定', context: 'tooltip' })
      : t({ message: '固定到工具栏', context: 'tooltip' })
    return (
      <div className="kc-tool-menu-row" key={item.tool ? `${item.kind}:${item.tool}` : item.kind}>
        <Menu.Item className="k-pop-item" label={item.name} onClick={() => onPick(item.kind, catalogSettings(item))}>
          <span className="k-pop-label">{item.name}</span>
          {!isBuilt(item.kind) && <span className="k-pop-hint">{t`未实装`}</span>}
        </Menu.Item>
        {onPin && !item.tool && (
          <Menu.CheckboxItem
            className="kc-pin-item"
            label={item.name}
            checked={isPinned}
            onCheckedChange={() => onPin(item.kind)}
            closeOnClick={false}
            aria-label={isPinned ? t`取消固定：${item.name}` : t`固定到工具栏：${item.name}`}
            title={pinTip}
          >
            <Pin />
          </Menu.CheckboxItem>
        )}
      </div>
    )
  }
  const render = (list: readonly CatalogEntry[]): ReactNode[] =>
    list.map((entry, index) => {
      if (entry.type === 'separator') return <Menu.Separator key={`sep-${index}`} className="k-pop-sep" />
      if (entry.type === 'group')
        return (
          <Menu.Group key={entry.name}>
            <Menu.GroupLabel className="k-pop-group">{entry.name}</Menu.GroupLabel>
            {render(entry.entries)}
          </Menu.Group>
        )
      return row(entry)
    })
  return (
    <div className="kc-catalog">
      <div className="kc-catalog-search">
        <Menu.Input
          ref={input}
          className={inputClass({ size: 'sm' })}
          placeholder={t`搜索面板`}
          aria-label={t`搜索面板`}
        />
      </div>
      <Menu.List>{render(entries)}</Menu.List>
      <Menu.Empty className="kc-catalog-empty">{t`没有匹配的面板`}</Menu.Empty>
    </div>
  )
}
