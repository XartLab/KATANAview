// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '../../ui/Button'

/** 组件里的按钮：动作只有本地的（联动、改参数）与「问 Agent」，没有下单（决策记录 0011）。 */
export function ButtonView({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button size="sm" className="kc-an-button" onClick={onClick}>
      {label}
    </Button>
  )
}
