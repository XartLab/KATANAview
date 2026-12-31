// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type Dispatch, type SetStateAction } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { parseReplayCsv, type ReplayConfig } from './merge-replay'
export function PortfolioIndexImport({
  symbols,
  config,
  setConfig,
  reset,
}: {
  symbols: string[]
  config: ReplayConfig
  setConfig: Dispatch<SetStateAction<ReplayConfig>>
  reset: () => void
}) {
  const { t } = useLingui()
  const [invalid, setInvalid] = useState(false)
  return (
    <details>
      <summary>{t`导入汇率或基准`} · CSV</summary>
      <div>{t`每行填带时区的生效时间、品种、权重或汇率。每个时点整组替换，剩余为现金。`}</div>
      <code>
        time,symbol,value
        <br />
        2026-01-01T00:00:00Z,USDT/CNY,7.2
        <br />
        2026-01-01T00:00:00Z,{symbols[0]},0.25
      </code>
      <input
        type="file"
        accept=".csv,text/csv"
        aria-label={t`导入汇率或基准`}
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (!file) return
          try {
            if (file.size > 2000000) throw Error()
            const next = parseReplayCsv(await file.text(), symbols)
            setConfig((prev) => ({
              rates: next.rates.size ? next.rates : prev.rates,
              schedules: next.schedules.length ? next.schedules : prev.schedules,
            }))
            setInvalid(false)
            reset()
          } catch {
            setInvalid(true)
          }
        }}
      />
      {invalid && <span role="alert">{t`导入失败，请检查生效时间、品种、重复行与权重合计`}</span>}
      {(config.rates.size > 0 || config.schedules.length > 0) && (
        <Button
          size="sm"
          onClick={() => {
            setConfig({ rates: new Map(), schedules: [] })
            setInvalid(false)
            reset()
          }}
        >{t`移除导入数据`}</Button>
      )}
    </details>
  )
}
