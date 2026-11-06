import type { ReactNode } from 'react'

// states.md 五态的「空」形：点阵标签 + 一行说明 + 一个动作。不画假数据。
// 点阵字体（Doto / Ark Pixel）未打包时按 tokens 的字体栈回退到等宽字体。
// 只吃 props：不知道面板、宿主与目录，样式在 ui.css 的 .k-panel-state 一族。

export function PanelState({
  tag,
  title,
  children,
  actions,
}: {
  tag?: string
  title: string
  children?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="k-panel-state" role="status">
      {tag && <span className="k-state-tag">{tag}</span>}
      <h3>{title}</h3>
      {children && <div className="k-panel-state-text">{children}</div>}
      {actions && <div className="k-panel-state-actions">{actions}</div>}
    </div>
  )
}
