// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Sparkles } from 'lucide-react'
import type { FinAiProps } from '../../../analysis/fin-brief/slot'
import { Button } from '../../../ui/Button'
import { usePanelHost } from '../host'

// 财务分析工具条右端的「AI 财务分析」（#3009）：开合工具条下面那一块。这只票有还没处理的草稿时按钮上带个点，提醒去接受或退回。

export function FinAiButton({ symbol }: FinAiProps) {
  const { t } = useLingui()
  const host = usePanelHost()
  const book = host.briefs.financials
  const open = useSelector(book.store, (state) => state.open[symbol] === true)
  const drafts = useSelector(
    host.briefs.financials.store,
    (state) => state.entries.filter((entry) => entry.symbol === symbol && entry.state === 'draft').length,
  )
  return (
    <Button
      size="sm"
      className="kc-finai-toggle"
      aria-expanded={open}
      aria-label={drafts > 0 ? t`AI 财务分析（有 ${drafts} 份草稿待处理）` : t`AI 财务分析`}
      onClick={() => book.act({ type: 'open', symbol, open: !open })}
    >
      <Sparkles aria-hidden="true" />
      {t`AI 财务分析`}
      {drafts > 0 && <span className="kc-finai-dot" aria-hidden="true" />}
    </Button>
  )
}
