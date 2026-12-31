// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type Dispatch, type SetStateAction } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { downloadText } from '../../kit/download'
import { memberSample, parseMembersCsv } from './benchmark-members'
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
  const [members, setMembers] = useState<ReturnType<typeof parseMembersCsv>>([])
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
      <div className="kc-cost-chips">
        <code>time,symbol,action</code>
        <span>{t`指数成分用 add 纳入、remove 剔除。首批从空仓开始，变更时等权调仓。`}</span>
        <Button
          size="sm"
          disabled={!symbols.length}
          onClick={() => downloadText(memberSample(symbols, Date.now()), 'index-members.csv')}
        >{t`下载成分样例`}</Button>
      </div>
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
            const text = await file.text()
            const changes = /^time\s*,\s*symbol\s*,\s*action\s*$/m.test(text.trim())
              ? parseMembersCsv(text, symbols)
              : null
            const next: ReplayConfig = changes
              ? { rates: new Map(), schedules: changes }
              : parseReplayCsv(text, symbols)
            if (next.schedules.length) setMembers(changes ?? [])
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
            setMembers([])
            setConfig({ rates: new Map(), schedules: [] })
            setInvalid(false)
            reset()
          }}
        >{t`移除导入数据`}</Button>
      )}
      {members.length > 0 && members === config.schedules && (
        <div className="kc-exec-scroll">
          <table aria-label={t`指数成分变更`}>
            <thead>
              <tr>
                <th>{t`生效时间`} · UTC</th>
                <th>{t`纳入`}</th>
                <th>{t`剔除`}</th>
                <th>{t`成分数`}</th>
                <th>{t`单项权重`}</th>
              </tr>
            </thead>
            <tbody>
              {members.map(({ time, added, removed, weights }) => (
                <tr key={time}>
                  <td>{new Date(time).toISOString()}</td>
                  <td>{added.join(' · ') || '—'}</td>
                  <td>{removed.join(' · ') || '—'}</td>
                  <td>{weights.size}</td>
                  <td>{weights.size ? (100 / weights.size).toFixed(2) + '%' : t`现金`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}
