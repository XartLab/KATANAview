// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { CleanEntry, CleanReason, CleanStats } from '../../connections/sources/custom-sources'

// 「清洗了什么」小卡（#3034）：试取一张自定义扩展表时，服务清洗统计（tables.ts 的 CleanStats）写成人看得懂的几行：
// 上游几行、留下几行；每类原因（丢掉的、改写的、只记一句的）几行，点开看前几条原样；按日的序列补一句休市日。
// 跟 TSP 的扩展数据不同，那边认不出的行没有交代；这里丢了什么、为什么都摆在用户眼前。
// 通用的件（任何「上游 → 清洗 → 留下」的流程都能用），先放在应用里，PR 里列进「应搬到 KatanaUI 的件」。

/** 原样一条最多显示多少字：上游一行常带几十个字段，整行铺开会把卡撑成一屏；200 字能看出是哪种写法。起步值，待定（#3034）。 */
const SAMPLE_CHARS = 200

const sampleText = (value: unknown): string => {
  let text: string
  try {
    text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))
  } catch {
    text = String(value)
  }
  return text.length > SAMPLE_CHARS ? `${text.slice(0, SAMPLE_CHARS)}…` : text
}

export function CleaningCard({ stats }: { stats: CleanStats }) {
  const { t } = useLingui()
  const reasonName: Record<CleanReason, string> = {
    symbol_unrecognized: t`代码认不出`,
    time_unparsed: t`时间解析失败`,
    value_unparsed: t`数值或布尔值认不出`,
    not_object: t`行不是对象`,
    symbol_normalized: t`代码换成「代码.场所」`,
    unit_converted: t`单位换算`,
    closed_day: t`落在休市日`,
  }
  const actionName = (entry: CleanEntry) =>
    entry.action === 'dropped' ? t`丢掉` : entry.action === 'rewritten' ? t`改写` : t`照留`
  const dropped = stats.input - stats.output
  const closed = stats.closedDays
  const holidays = closed?.holidays.join(' ') ?? ''
  return (
    <section className="kc-clean" aria-label={t`清洗了什么`}>
      <header className="kc-clean-head">
        <b>{t`清洗了什么`}</b>
        <span className="kc-clean-flow">
          {t`上游 ${stats.input} 行`}
          <span aria-hidden="true"> → </span>
          {t`留下 ${stats.output} 行`}
          {dropped > 0 && <span className="kc-clean-dropped">{t`（丢了 ${dropped} 行）`}</span>}
        </span>
      </header>
      {stats.entries.length === 0 ? (
        <p className="kc-clean-empty">{t`没有要清洗的：每一行都原样对上了配置。`}</p>
      ) : (
        <ul className="kc-clean-list">
          {stats.entries.map((entry) => (
            <li key={entry.reason} data-reason={entry.reason} data-action={entry.action}>
              <details>
                <summary>
                  <span className="kc-clean-tag" data-action={entry.action}>
                    {actionName(entry)}
                  </span>
                  <span className="kc-clean-reason">{reasonName[entry.reason]}</span>
                  <span className="kc-clean-rows">{plural(entry.rows, { other: '# 行' })}</span>
                </summary>
                {entry.samples.length > 0 && (
                  <ol className="kc-clean-samples" aria-label={t`前 ${entry.samples.length} 条原样`}>
                    {entry.samples.map((sample, index) => (
                      <li key={index}>
                        {sample.field !== null && (
                          <span className="kc-clean-cell">
                            {t`列 ${sample.field}：`}
                            {sample.value === '' || sample.value === null || sample.value === undefined ? (
                              <span className="kc-clean-blank">{t`（空）`}</span>
                            ) : (
                              <code>{sampleText(sample.value)}</code>
                            )}
                          </span>
                        )}
                        <code className="kc-clean-raw">{sampleText(sample.row)}</code>
                      </li>
                    ))}
                  </ol>
                )}
              </details>
            </li>
          ))}
        </ul>
      )}
      {closed && closed.count > 0 && (
        <p className="kc-clean-note">
          {t`${closed.from} 至 ${closed.to} 之间有 ${closed.count} 个休市日（周末与节假日），这些天没有行是正常的，没有插空行。`}
          {holidays !== '' && <span className="kc-clean-holidays">{t`节假日：${holidays}`}</span>}
        </p>
      )}
    </section>
  )
}
