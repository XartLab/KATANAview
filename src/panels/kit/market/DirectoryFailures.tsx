// SPDX-License-Identifier: AGPL-3.0-only
import { retryReference } from '../../../connections/sources/search-directory'
import { useLingui } from '@lingui/react/macro'
import type { DirectoryFailure } from '../../../connections/sources/data-sources'
import { sourceShortName } from '../../../connections/connect/connection-view'
import { upstreamHint } from '../../../connections/service/exchange-errors'
import { sourceById } from '../../../connections/sources/sources'
import { Button } from '../../../ui/Button'

// 品种目录里没取到的数据源（#717，决策记录 0037「一格坏了只坏一格」）：别的源照常能搜，没取到的每个一行
// 「币安：品种目录没取到（原因）· 重试 · 去连接修」，重试只重拉这一个源。品种搜索窗与工具条的快速下拉都放在结果上面。

// 服务给了上游的结构化原因、又认得它：写成排障的那一句（与连接窗同一句，#1670）；认不出的才给服务的原文。
// 服务给了上游原因、却认不出它：写一句通用的话，原文放进折叠里（不直接摊在横幅上）；服务没给上游原因的（超时、断线）照旧写原文。
const hintOf = (failure: DirectoryFailure): string | undefined =>
  upstreamHint(failure.source.replace(/^service:/, ''), failure.upstream)?.text

// 数据源的名字按现在的界面语言取（失败记下来时的名字是那一刻的语言，切了语言会过时，#1670）；清单里找不到才用记下的。
const nameOf = (failure: DirectoryFailure): string => {
  const source = sourceById(failure.source)
  return source ? sourceShortName(source) : failure.name
}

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
      {failures.map((failure) => {
        const name = nameOf(failure)
        const hint = hintOf(failure)
        const folded = hint === undefined && failure.upstream !== undefined
        const reason = hint ?? (folded ? t`交易所拒绝了这次请求` : failure.message)
        const raw = folded ? failure.message : undefined
        return (
          <div key={failure.source} className="kc-dir-failure-item">
            <p className="kc-dir-failure">
              <span>{t`${name}：品种目录没取到（${reason}）`}</span>
              <span aria-hidden="true">·</span>
              <Button
                variant="link"
                size="sm"
                aria-label={t`重试${name}`}
                onClick={() => {
                  if (!retryReference(failure.source)) onRetry(failure.source)
                }}
              >
                {t`重试`}
              </Button>
              {onFix && !failure.source.startsWith('reference:') && (
                <>
                  <span aria-hidden="true">·</span>
                  <Button variant="link" size="sm" aria-label={t`去连接修${name}`} onClick={onFix}>
                    {t`去连接修`}
                  </Button>
                </>
              )}
            </p>
            {raw && (
              <details className="kc-dir-failure-raw">
                <summary>{t`交易所的原话`}</summary>
                {raw}
              </details>
            )}
          </div>
        )
      })}
    </div>
  )
}
