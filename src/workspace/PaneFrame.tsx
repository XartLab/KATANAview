import { ContextMenu } from '@base-ui/react/context-menu'
import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import type { PanelInstance } from '../panels/kit/types'
import { panelName } from '../panels/registry'
import { CatalogItems } from '../shell/CatalogItems'

// 格子外壳照 ATAS X：一行薄头（工具条或标题 + 最大化 + 关闭），头部右键是窗口操作菜单，
// 空格子是「设置您的工作区」引导，格子内多于一个面板时底部出现 Tab 条。

export function widgetLabel(widget: PanelInstance): string {
  return widget.title ?? `${panelName(widget.kind)}${widget.symbol ? ` ${widget.symbol}` : ''}`
}

export type PaneFrameActions = {
  onFocus: () => void
  onChoose: (kind: PanelKind) => void
  onSelectTab: (index: number) => void
  onCloseTab: (index: number) => void
  onMaximize: () => void
  onClose: () => void
  onRename: (name: string) => void
  onReplace: (kind: PanelKind) => void
  onClone: () => void
  onOpen: (newWindow: boolean) => void
  onCloseOthers: () => void
  onCloseAll: () => void
}

export function PaneFrame({ widgets, activeWidgetIndex, toolbar, catalog, focused, maximized, canMaximize, canClose, canClone, canOpen, hasOtherPanes, actions, children }: {
  widgets: readonly PanelInstance[]
  activeWidgetIndex: number
  toolbar?: ReactNode
  catalog: readonly CatalogEntry[]
  focused: boolean
  maximized: boolean
  canMaximize: boolean
  canClose: boolean
  canClone: boolean
  canOpen: boolean
  hasOtherPanes: boolean
  actions: PaneFrameActions
  children?: ReactNode
}) {
  const widget = widgets[activeWidgetIndex] ?? null
  const title = widget ? widgetLabel(widget) : '空白区域'
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState('')
  const isControl = (target: EventTarget) => target instanceof Element && !!target.closest('button,input,select,textarea,[role="button"]')

  return <section className={`kc-panel kc-pane${focused ? ' is-focused' : ''}${widget ? '' : ' is-empty'}`} aria-label={title} onPointerDown={actions.onFocus}>
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<header />} className={`kc-panel-header${toolbar ? ' has-toolbar' : ''}`} aria-label={`${title}：右键打开窗口菜单`} title={title}
        onDoubleClick={(event) => { if (canMaximize && !isControl(event.target)) actions.onMaximize() }}>
        {widget && (!toolbar || widget.title) && <h2 className="kc-pane-title">{title}</h2>}
        {toolbar}
        <div className="kc-pane-actions">
          <button type="button" className="kc-icon-button" onClick={actions.onMaximize} disabled={!canMaximize} aria-label={maximized ? '还原' : '最大化'} title={maximized ? '还原' : '最大化'}>{maximized ? <Minimize2 /> : <Maximize2 />}</button>
          <button type="button" className="kc-icon-button" onClick={actions.onClose} disabled={!canClose} aria-label="关闭" title="关闭"><X /></button>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal><ContextMenu.Positioner className="kc-menu-positioner"><ContextMenu.Popup className="console-mode kc-action-popup" aria-label="窗口菜单">
        <ContextMenu.Item className="kc-action-item" disabled={!widget} onClick={() => { setDraftName(widget?.title ?? title); setRenaming(true) }}>重命名</ContextMenu.Item>
        <ContextMenu.SubmenuRoot>
          <ContextMenu.SubmenuTrigger className="kc-action-item">替换小部件<span aria-hidden="true">›</span></ContextMenu.SubmenuTrigger>
          <ContextMenu.Portal><ContextMenu.Positioner className="kc-menu-positioner" sideOffset={2}><ContextMenu.Popup className="console-mode kc-action-popup" aria-label="替换小部件">
            <CatalogItems entries={catalog} onPick={actions.onReplace} />
          </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
        </ContextMenu.SubmenuRoot>
        <ContextMenu.Item className="kc-action-item" onClick={actions.onClone} disabled={!canClone}>克隆</ContextMenu.Item>
        <ContextMenu.Separator className="kc-menu-separator" />
        <ContextMenu.Item className="kc-action-item" onClick={() => actions.onOpen(true)} disabled={!canOpen}>在新窗口中打开</ContextMenu.Item>
        <ContextMenu.Item className="kc-action-item" onClick={() => actions.onOpen(false)} disabled={!canOpen}>在新标签页中打开</ContextMenu.Item>
        <ContextMenu.Separator className="kc-menu-separator" />
        <ContextMenu.Item className="kc-action-item" onClick={actions.onClose} disabled={!canClose}>关闭</ContextMenu.Item>
        <ContextMenu.Item className="kc-action-item" onClick={actions.onCloseOthers} disabled={!hasOtherPanes}>关闭其他</ContextMenu.Item>
        <ContextMenu.Item className="kc-action-item" onClick={actions.onCloseAll} disabled={!widget && !hasOtherPanes}>关闭所有</ContextMenu.Item>
      </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
    </ContextMenu.Root>

    {widget ? <div className="kc-pane-content">{children}</div> : <div className="kc-pane-empty">
      <h3>设置您的工作区</h3>
      <p>将图表、订单簿、时间和销售或任何其他小部件添加到此区域。</p>
      <Menu.Root modal={false}>
        <Menu.Trigger className="kc-empty-choose">选择一个小部件</Menu.Trigger>
        <Menu.Portal><Menu.Positioner side="bottom" align="center" sideOffset={4} className="kc-menu-positioner">
          <Menu.Popup className="console-mode kc-action-popup" aria-label="选择一个小部件"><CatalogItems entries={catalog} onPick={actions.onChoose} /></Menu.Popup>
        </Menu.Positioner></Menu.Portal>
      </Menu.Root>
    </div>}

    {widgets.length > 1 && <nav className="kc-widget-tabs" aria-label="格子内的面板">
      {widgets.map((item, index) => <div key={item.id} className={`kc-widget-tab${index === activeWidgetIndex ? ' active' : ''}`}>
        <span role="tab" tabIndex={0} className="kc-widget-tab-label" aria-selected={index === activeWidgetIndex} title={widgetLabel(item)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); actions.onSelectTab(index) } }}>{widgetLabel(item)}</span>
        <button type="button" className="kc-widget-tab-close" onClick={() => actions.onCloseTab(index)} aria-label={`关闭 ${widgetLabel(item)}`}>×</button>
      </div>)}
    </nav>}
    {focused && <span className="kc-pane-brackets" aria-hidden="true"><i /><i /><i /><i /></span>}

    <Dialog.Root open={renaming} onOpenChange={setRenaming}><Dialog.Portal><Dialog.Backdrop className="console-mode kc-dialog-backdrop" /><Dialog.Popup className="console-mode kc-dialog kc-rename">
      <Dialog.Title>重命名</Dialog.Title><Dialog.Description className="kc-visually-hidden">修改此面板的名称，留空恢复默认名称。</Dialog.Description>
      <form onSubmit={(event) => { event.preventDefault(); actions.onRename(draftName); setRenaming(false) }}>
        <input aria-label="面板名称" value={draftName} maxLength={64} autoFocus onChange={(event) => setDraftName(event.target.value)} />
        <footer><Dialog.Close type="button" className="kc-button">取消</Dialog.Close><button type="submit" className="kc-button is-primary">确定</button></footer>
      </form>
    </Dialog.Popup></Dialog.Portal></Dialog.Root>
  </section>
}
