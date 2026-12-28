// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineAiAnswer } from '@katanaview/market/wire/engine'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

// 问模型的实例（k-atana#4180）：它最近的回答。引擎给的是从旧到新，这里新的在前。why 是引擎的原话，原样写。
export function AiAnswers({ answers }: { answers: readonly EngineAiAnswer[] }) {
  const { t } = useLingui()
  // 跟旁边订单表的时刻同一个时区，对得上
  const zone = useDisplayZone()
  const at = (ms: number) => formatDateTime(ms, zone)
  const said = { buy: t`AI 说买`, sell: t`AI 说卖`, hold: t`AI 说观望`, none: t`没拿到回答` }
  return (
    <>
      <small>{t`以下由 AI 模型给出，不是系统的判断。引擎重启后清空。`}</small>
      {answers.length === 0 ? (
        <p>{t`还没有回答。`}</p>
      ) : (
        <ol className="kc-ins-ai" aria-label={t`AI 的回答`}>
          {[...answers].reverse().map((answer) => {
            const bar = at(answer.barTs)
            return (
              <li key={`${answer.time}-${answer.barTs}`}>
                <p>
                  <time>{at(answer.time)}</time>
                  <strong>{said[answer.action ?? 'none']}</strong>
                  <span>
                    {answer.ordered === null
                      ? t`等在途订单处理完，发不发还没定`
                      : answer.ordered
                        ? t`已发单（成交看订单）`
                        : t`没发单`}
                  </span>
                </p>
                <small>{t`看到的最后一根 K 线：${bar}`}</small>
                {answer.why && <p className="kc-ins-ai-why">{answer.why}</p>}
              </li>
            )
          })}
        </ol>
      )}
    </>
  )
}
