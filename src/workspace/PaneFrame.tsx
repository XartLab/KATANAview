import { ContextMenu } from '@base-ui/react/context-menu'
import { Menu } from '@base-ui/react/menu'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import type { PanelInstance } from '../panels/kit/types'
import { panelName } from '../panels/registry'
import { CatalogItems } from '../panels/CatalogItems'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { TextInput } from '../ui/TextInput'
import { ConsoleDialog } from '../ui/ConsoleDialog'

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

export function PaneFrame({ widgets, activeWidgetIndex, position, toolbar, catalog, focused, maximized, canMaximize, canClose, canClone, canOpen, hasOtherPanes, actions, children }: {
  widgets: readonly PanelInstance[]
  activeWidgetIndex: number
  /** 格子在工作区里的序号（从 1 起），让同名格子（两个空白区域、两张同品种图表）在读屏里分得开。 */
  position: number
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

  return <section className={`kc-panel kc-pane${focused ? ' is-focused' : ''}${widget ? '' : ' is-empty'}`} aria-label={`${title}（窗格 ${position}）`} onPointerDown={actions.onFocus}>
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<header />} className={`kc-panel-header${toolbar ? ' has-toolbar' : ''}`} title={title}
        onDoubleClick={(event) => { if (canMaximize && !isControl(event.target)) actions.onMaximize() }}>
        {/* 格子一直有自己的二级标题，空态的三级标题才不跳级（axe heading-order）；工具条占着头部、又没改过名时看不见，读屏照样能按标题跳到格子。 */}
        {widget && <h2 className={toolbar && !widget.title ? 'kc-visually-hidden' : 'kc-pane-title'}>{title}</h2>}
        {toolbar}
        <div className="kc-pane-actions">
          <IconButton label={maximized ? '还原' : '最大化'} onClick={actions.onMaximize} disabled={!canMaximize}>{maximized ? <Minimize2 /> : <Maximize2 />}</IconButton>
          <IconButton label="关闭" onClick={actions.onClose} disabled={!canClose}><X /></IconButton>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal><ContextMenu.Positioner className="kc-menu-positioner"><ContextMenu.Popup className="k-pop" aria-label="窗口菜单">
        <ContextMenu.Item className="k-pop-item" disabled={!widget} onClick={() => { setDraftName(widget?.title ?? title); setRenaming(true) }}>重命名</ContextMenu.Item>
        <ContextMenu.SubmenuRoot>
          <ContextMenu.SubmenuTrigger className="k-pop-item">替换小部件<span aria-hidden="true">›</span></ContextMenu.SubmenuTrigger>
          <ContextMenu.Portal><ContextMenu.Positioner className="kc-menu-positioner" sideOffset={2}><ContextMenu.Popup className="k-pop" aria-label="替换小部件">
            <CatalogItems entries={catalog} onPick={actions.onReplace} />
          </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
        </ContextMenu.SubmenuRoot>
        <ContextMenu.Item className="k-pop-item" onClick={actions.onClone} disabled={!canClone}>克隆</ContextMenu.Item>
        <ContextMenu.Separator className="k-pop-sep" />
        <ContextMenu.Item className="k-pop-item" onClick={() => actions.onOpen(true)} disabled={!canOpen}>在新窗口中打开</ContextMenu.Item>
        <ContextMenu.Item className="k-pop-item" onClick={() => actions.onOpen(false)} disabled={!canOpen}>在新标签页中打开</ContextMenu.Item>
        <ContextMenu.Separator className="k-pop-sep" />
        <ContextMenu.Item className="k-pop-item" onClick={actions.onClose} disabled={!canClose}>关闭</ContextMenu.Item>
        <ContextMenu.Item className="k-pop-item" onClick={actions.onCloseOthers} disabled={!hasOtherPanes}>关闭其他</ContextMenu.Item>
        <ContextMenu.Item className="k-pop-item" onClick={actions.onCloseAll} disabled={!widget && !hasOtherPanes}>关闭所有</ContextMenu.Item>
      </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
    </ContextMenu.Root>

    {widget ? <div className="kc-pane-content">{children}</div> : <div className="kc-pane-empty">
      <h2>设置您的工作区</h2>
      <p>将图表、订单簿、时间和销售或任何其他小部件添加到此区域。</p>
      <Menu.Root modal={false}>
        <Menu.Trigger className="k-btn kc-empty-choose">选择一个小部件</Menu.Trigger>
        <Menu.Portal><Menu.Positioner side="bottom" align="center" sideOffset={4} className="kc-menu-positioner">
          <Menu.Popup className="k-pop" aria-label="选择一个小部件"><CatalogItems entries={catalog} onPick={actions.onChoose} /></Menu.Popup>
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

    <ConsoleDialog open={renaming} onOpenChange={setRenaming} title="重命名" description="修改此面板的名称，留空恢复默认名称。" width={340}
      footer={<><Button onClick={() => setRenaming(false)}>取消</Button><Button variant="primary" onClick={() => { actions.onRename(draftName); setRenaming(false) }}>确定 ⏎</Button></>}>
      <form className="k-dlg-body" onSubmit={(event) => { event.preventDefault(); actions.onRename(draftName); setRenaming(false) }}>
        <TextInput aria-label="面板名称" value={draftName} maxLength={64} autoFocus onChange={(event) => setDraftName(event.target.value)} />
      </form>
    </ConsoleDialog>
  </section>
}
