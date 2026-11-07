// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { DirectoryFailure } from '../../connections/data-sources'
import { upstreamHint } from '../../connections/exchange-errors'
import { Button } from '../../ui/Button'

// 品种目录里没取到的数据源（#717，决策记录 0037「一格坏了只坏一格」）：别的源照常能搜，没取到的每个一行
// 「币安：品种目录没取到（原因）· 重试 · 去连接修」，重试只重拉这一个源。品种搜索窗与工具条的快速下拉都放在结果上面。

// 服务给了上游的结构化原因、又认得它：写成排障的那一句（与连接窗同一句，#1670）；认不出的才给服务的原文。
const reasonOf = (failure: DirectoryFailure): string =>
  upstreamHint(failure.source.replace(/^service:/, ''), failure.upstream)?.text ?? failure.message

export function DirectoryFailures({
  failures,
  onRetry,
  onFix,
}: {
  failures: readonly DirectoryFailure[]
  onRetry: (source: string) => void
  /** 给了就在每行末尾放「去连接修」，打开「连接」窗（#1652：出错的源有出路）。 */
  onFix?: () => void
}) {
  const { t } = useLingui()
  if (failures.length === 0) return null
  return (
    <div className="kc-dir-failures" role="status">
      {failures.map((failure) => (
        <p key={failure.source} className="kc-dir-failure">
          <span>{t`${failure.name}：品种目录没取到（${reasonOf(failure)}）`}</span>
          <span aria-hidden="true">·</span>
          <Button variant="link" size="sm" aria-label={t`重试${failure.name}`} onClick={() => onRetry(failure.source)}>
            {t`重试`}
          </Button>
          {onFix && (
            <>
              <span aria-hidden="true">·</span>
              <Button variant="link" size="sm" aria-label={t`去连接修${failure.name}`} onClick={onFix}>
                {t`去连接修`}
              </Button>
            </>
          )}
        </p>
      ))}
    </div>
  )
}
