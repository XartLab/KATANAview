// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { downloadText } from '../../kit/download'
import { factorAttribution, parseFactorCsv, type FactorCsv, type FactorPoint } from './portfolio-factors'

const pct = (x: number) => (x * 100).toFixed(2) + '%'
type Props = { points: readonly FactorPoint[]; currency: string; focus?: string; scope?: string }

export function PortfolioFactors({ points, currency, focus, scope: subject }: Props) {
  const { t } = useLingui()
  const [csv, setCsv] = useState<FactorCsv>()
  const [invalid, setInvalid] = useState(false)
  const [loading, setLoading] = useState(false)
  const result = csv && factorAttribution(points, csv, focus)
  const label = t`导入自定义因子`
  const scope = subject ?? t`组合`
  return (
    <details>
      <summary>
        {label} · CSV {result && ' · ' + scope + ' · ' + result.count + '/' + result.total}
      </summary>
      <div>{t`按选区每段结束时间填写 1 至 8 个因子的区间收益率。时间用带时区的 ISO 格式或毫秒时间戳，0.01 和 1% 等价。`}</div>
      <div className="kc-cost-chips">
        <Button
          size="sm"
          onClick={() =>
            downloadText(
              [
                'time,Market,Size,Value',
                ...points.slice(1).map((p) => new Date(p.snapshot.time).toISOString() + ',,,'),
              ].join('\r\n'),
              'factor-returns.csv',
            )
          }
        >{t`下载选区模板`}</Button>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label={label}
          disabled={loading}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file) return
            setLoading(true)
            setInvalid(false)
            setCsv(undefined)
            try {
              if (file.size > 2000000) throw Error()
              setCsv(parseFactorCsv(await file.text()))
            } catch {
              setInvalid(true)
            } finally {
              setLoading(false)
            }
          }}
        />
        {csv && <Button size="sm" onClick={() => setCsv(undefined)}>{t`清除自定义因子`}</Button>}
      </div>
      {invalid && <span role="alert">{t`检查 time 列、因子名称、重复时间和收益率。文件最大 2 MB。`}</span>}
      {result && (
        <div role="status">
          {t`选区覆盖`} · {result.count}/{result.total} · {scope} · {currency}
          {result.status === 'missing' && (
            <>
              {' '}
              · {t`缺少区间收益`} · {result.missing !== undefined && new Date(result.missing).toISOString()}
            </>
          )}
          {result.status === 'short' && <> · {t`同步区间数至少比因子数多两个`}</>}
          {result.status === 'singular' && <> · {t`因子共线或没有波动，请更换因子`}</>}
          {result.status === 'flat' && <> · {t`选区盈亏无波动，无法分解风险`}</>}
        </div>
      )}
      {result?.status === 'ok' && (
        <div className="kc-exec-scroll">
          <table aria-label={t`自定义因子归因`}>
            <thead>
              <tr>
                <th>{t`因子`}</th>
                <th>{t`因子上涨 1% 的损益`}</th>
                <th>
                  {t`收益贡献`} · {currency}
                </th>
                <th>{t`方差贡献`}</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => (
                <tr key={row.name}>
                  <td>{row.name}</td>
                  <td>{(row.beta / 100).toFixed(2)}</td>
                  <td>{row.gain.toFixed(2)}</td>
                  <td>{pct(row.share)}</td>
                </tr>
              ))}
              <tr>
                <td>{t`截距及剩余贡献`}</td>
                <td>—</td>
                <td>{result.remaining.toFixed(2)}</td>
                <td>{pct(1 - result.explained)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}
