// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { hotkeyKeys } from '../hotkeys/match'
import { Keys } from '../ui/Keys'

// 底栏左边的 GO Bar（组件卡 CommandLine 的外观）：一个 LCD 窗样子的按钮，点它等于按 Ctrl+K，打开同一个居中的命令搜索（QuickSearch）。
// 用户 2026-11-11 定：Ctrl+K 的交互与键位照 TradingView 不动，只换样子，所以这里不是输入框、也没有从底栏升起的建议列表。
export function GoBarButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useLingui()
  const keys = hotkeyKeys('quickSearch.open')
  return (
    <button type="button" className="kc-gobar" aria-haspopup="dialog" aria-keyshortcuts={keys} onClick={onOpen}>
      <span className="kc-gobar-prompt" aria-hidden="true">
        &gt;
      </span>
      <span className="kc-gobar-label">{t`搜索命令`}</span>
      {keys && <Keys combo={keys} />}
    </button>
  )
}
