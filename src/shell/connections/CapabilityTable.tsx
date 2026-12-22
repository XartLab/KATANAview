// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { CustomSourceSummary } from '../../connections/sources/custom-sources'

// 连接详情里逐个 schema 列能力与登记时的一致性检查结果（#2258）：数据从哪来（HTTP 或哪种文件）、实时是不是轮询（间隔）、
// 历史与实时各自过没过、没过的写哪条规则、哪一行；没核对的事（提示）也列出来，不假装全核对过。
export function CapabilityTable({ source }: { source: CustomSourceSummary }) {
  const { t } = useLingui()
  const admission = source.admission ?? null
  const verdict = (schema: string, mode: 'history' | 'live') => {
    const found = admission?.schemas.find((item) => item.schema === schema && item.mode === mode)
    return found === undefined ? '—' : found.ok ? t`通过` : t`不合格`
  }
  return (
    <div className="kc-custom-caps">
      <table aria-label={t`能力与一致性检查`}>
        <thead>
          <tr>
            <th scope="col">{t`数据`}</th>
            <th scope="col">{t`来自`}</th>
            <th scope="col">{t`实时`}</th>
            <th scope="col">{t`历史检查`}</th>
            <th scope="col">{t`实时检查`}</th>
          </tr>
        </thead>
        <tbody>
          {(source.schemas ?? []).map((item) => (
            <tr key={item.schema}>
              <th scope="row">{item.schema}</th>
              <td>{item.file ? t`本地文件（${item.file}）` : 'HTTP'}</td>
              <td>{item.poll === null ? t`无` : t`轮询，间隔 ${item.poll} 秒`}</td>
              <td>{verdict(item.schema, 'history')}</td>
              <td>{item.poll === null ? '—' : verdict(item.schema, 'live')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {admission && admission.notes.length > 0 && (
        <ul className="kc-custom-notes">
          {admission.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
