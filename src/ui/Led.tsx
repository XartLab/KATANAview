// SPDX-License-Identifier: AGPL-3.0-only
// 组件卡 StatusLED。LED 默认 off；只表达真实状态，必须配文字或 aria-label。

export type LedState = 'off' | 'on' | 'ok' | 'warn' | 'danger'

/** 联动组：同组的面板跟着同一个品种走。组的颜色在组件卡里（ui.css 的 link-a…d），所以组名定义在这里。 */
export type LinkGroup = 'A' | 'B' | 'C' | 'D'
export const LINK_GROUPS: readonly LinkGroup[] = ['A', 'B', 'C', 'D']

export function Led({
  state = 'off',
  group,
  hollow,
  label,
}: {
  state?: LedState
  group?: LinkGroup | null
  hollow?: boolean
  label: string
}) {
  const tone = group ? `link-${group.toLowerCase()}` : state === 'off' ? '' : state
  return <span className={`k-led${tone ? ` ${tone}` : ''}${hollow ? ' hollow' : ''}`} role="img" aria-label={label} />
}
