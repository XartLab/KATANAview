import { Menu } from '@base-ui/react/menu'
import { Pin } from 'lucide-react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import { isBuilt } from '../panels/registry'

/** 新小部件目录 → 菜单项。「+ → 新小部件」、空格子「选择一个小部件」、右键「替换小部件」共用。 */
export function CatalogItems({ entries, onPick, pinned, onPin }: {
  entries: readonly CatalogEntry[]
  onPick: (kind: PanelKind) => void
  pinned?: readonly PanelKind[]
  onPin?: (kind: PanelKind) => void
}) {
  return <>{entries.map((entry, index) => {
    if (entry.type === 'separator') return <Menu.Separator key={`sep-${index}`} className="kc-menu-separator" />
    if (entry.type === 'group') return <Menu.SubmenuRoot key={entry.name}>
      <Menu.SubmenuTrigger className="kc-action-item">{entry.name}<span aria-hidden="true">›</span></Menu.SubmenuTrigger>
      <Menu.Portal><Menu.Positioner className="kc-menu-positioner" side="right" align="start" sideOffset={2}>
        <Menu.Popup className="console-mode kc-action-popup" aria-label={entry.name}>
          <CatalogItems entries={entry.entries} onPick={onPick} pinned={pinned} onPin={onPin} />
        </Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.SubmenuRoot>
    const { item } = entry
    const isPinned = pinned?.includes(item.kind) ?? false
    return <div className="kc-tool-menu-row" key={item.kind}>
      <Menu.Item className="kc-action-item" onClick={() => onPick(item.kind)}>
        <span className="kc-item-label">{item.name}</span>{!isBuilt(item.kind) && <span className="kc-item-hint">未实装</span>}
      </Menu.Item>
      {onPin && <Menu.CheckboxItem className="kc-pin-item" checked={isPinned} onCheckedChange={() => onPin(item.kind)} closeOnClick={false}
        aria-label={`${isPinned ? '取消固定' : '固定到工具栏'}：${item.name}`} title={isPinned ? '取消固定' : '固定到工具栏'}><Pin /></Menu.CheckboxItem>}
    </div>
  })}</>
}
