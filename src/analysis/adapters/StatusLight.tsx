// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, Led, type LedState } from '@katana-ui/react'

/**
 * Badge 件的组件卡画法（给了 light，#669）：KatanaUI 的 Led（组件卡 StatusLED）加状态的字。
 * 卡的规则：只表达真实状态、默认熄（正常就不亮），灯必须配字；颜色只是附加，状态写在字里。
 */
export function StatusLight({ text, state }: { text: string; state: LedState }) {
  return (
    <Cluster className="kc-an-status" gap="space-2" align="center">
      <Led state={state} label={text} />
      <span>{text}</span>
    </Cluster>
  )
}
