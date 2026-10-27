// SPDX-License-Identifier: AGPL-3.0-only
import { Keys } from './Keys'

/** 提示框里的字：名字，有快捷键时右边跟键帽（照 TradingView 工具栏的提示：名字 + 快捷键）。 */
export function TooltipText({ label, keys }: { label: string; keys?: string }) {
  return (
    <>
      <span>{label}</span>
      {keys && <Keys combo={keys} />}
    </>
  )
}
