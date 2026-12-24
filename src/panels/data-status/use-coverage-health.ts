// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { dataHealthClient, type CoverageHealth } from '../../connections/sources/data-health'

// 覆盖与停更（#2859）的数据：跟体检同一个节拍（切到这一页、换品种、点「重新体检」、批量重取完时 round 加一）各跑一次，不轮询。
// 单独一个请求：选了品种时要问来源（滞后、财务），慢的那一半不拖住上面的日 K 体检。读不到时留着最后一次的结果。

export type CoverageState = { coverage: CoverageHealth | null; running: boolean; failed: boolean }

export function useCoverageHealth(instrument: string | null, round: number): CoverageState {
  const [coverage, setCoverage] = useState<{ instrument: string | null; value: CoverageHealth } | null>(null)
  const [answered, setAnswered] = useState<{ key: string; failed: boolean } | null>(null)
  const key = `${instrument ?? ''}|${round}`

  useEffect(() => {
    let stopped = false
    void dataHealthClient.coverage(instrument ? { instrument } : {}).then((next) => {
      if (stopped) return
      if (next) setCoverage({ instrument, value: next })
      setAnswered({ key, failed: next === null })
    })
    return () => {
      stopped = true
    }
  }, [instrument, key])

  // 换了品种：上一只的结果不留（不把别的品种的滞后、财务画在这一只下面），等这一只的回来
  const shown = coverage?.instrument === instrument ? coverage.value : null
  return { coverage: shown, running: answered?.key !== key, failed: answered?.failed ?? false }
}
