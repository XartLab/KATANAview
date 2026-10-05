import type { ReactNode } from 'react'

/** 面板标准状态块：未实装 / 未选品种 / 未连接 / 空 / 加载中，全部同一个形状，不画假数据。 */
export function PanelState({ title, children, actions, tone }: { title: string; children?: ReactNode; actions?: ReactNode; tone?: 'muted' }) {
  return <div className={`kc-panel-state${tone ? ` is-${tone}` : ''}`} role="status">
    <h3>{title}</h3>
    {children && <div className="kc-panel-state-text">{children}</div>}
    {actions && <div className="kc-panel-state-actions">{actions}</div>}
  </div>
}
