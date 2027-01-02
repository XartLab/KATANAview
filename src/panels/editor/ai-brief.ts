// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

/** 「复制给 AI」放进剪贴板的那一段：要求、报错、回测结果、代码。代码不带行号，改完能整段贴回来。 */
export function aiBrief({
  code,
  problems,
  result,
}: {
  code: string
  problems: readonly { line: number; message: string }[]
  result?: { symbol: string; net: string; trades: number; drawdown: string }
}): string {
  const parts = [
    t`下面是一份 TradingView Pine Script v6 脚本。按我说的改，只回一整段改好的代码，不要省略。`,
    t`我想改的：`,
  ]
  if (problems.length > 0)
    parts.push(
      [t`现在的报错：`, ...problems.map(({ line, message }) => `- ${t`第 ${line} 行：${message}`}`)].join('\n'),
    )
  if (result)
    parts.push(
      t`现在的回测（${result.symbol}）：净盈亏 ${result.net}，${result.trades} 笔，最大回撤 ${result.drawdown}。`,
    )
  parts.push('```pine\n' + code.trimEnd() + '\n```')
  return parts.join('\n\n')
}

/** 从 AI 那边整段贴回来：外面那层 ``` 去掉，只留代码。不是整段代码块就原样。 */
export const withoutFence = (text: string): string =>
  /^\s*```[\w-]*\r?\n([\s\S]*?)\r?\n?```\s*$/.exec(text)?.[1] ?? text
