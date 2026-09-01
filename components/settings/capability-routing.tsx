'use client'

import type { DataCapability, DataCapabilityMatrix, DataProviderPreferenceKey } from '@/lib/data-management'
import { DataSelect, DataTable } from './data-management-primitives'

type CapabilityRoutingProps = {
  matrix: DataCapabilityMatrix | null
  loading: boolean
  error: string
  pending: boolean
  onRetry: () => void
  onRoute: (field: DataProviderPreferenceKey, provider: string) => void
}

const ROUTABLE_FIELDS: readonly DataProviderPreferenceKey[] = [
  'daily_data_provider',
  'adj_factor_provider',
  'minute_data_provider',
  'depth5_data_provider',
  'realtime_data_provider',
  'financial_data_provider',
]

function isRoutableField(field: string): field is DataProviderPreferenceKey {
  return ROUTABLE_FIELDS.includes(field as DataProviderPreferenceKey)
}

function statusLabel(capability: DataCapability): string {
  if (capability.usable) return '可用'
  if (capability.candidates.length === 0 && capability.pending.length === 0) return '无可用源'
  return '当前源不可用'
}

function sourceLabel(name: string, display: string): string {
  return name === display ? display : `${display} · ${name}`
}

function CandidateList({ capability }: { capability: DataCapability }) {
  if (capability.pending.length === 0) return <span className="dm-inline-note">—</span>
  return (
    <ul className="dm-routing-pending">
      {capability.pending.map((source) => (
        <li key={source.name}>
          <span>{sourceLabel(source.name, source.display)}</span>
          <small>{(source.note ?? source.status) || '未就绪'}</small>
        </li>
      ))}
    </ul>
  )
}

function ProviderSelect({
  capability,
  pending,
  onRoute,
}: {
  capability: DataCapability
  pending: boolean
  onRoute: (field: DataProviderPreferenceKey, provider: string) => void
}) {
  if (capability.field === null || !isRoutableField(capability.field)) return <span className="dm-inline-note">固定能力</span>

  const field = capability.field
  const currentListed = capability.candidates.some((source) => source.name === capability.effective)
  return (
    <DataSelect
      label={`路由${capability.label}`}
      value={capability.effective}
      disabled={pending || capability.candidates.length === 0}
      onChange={(event) => {
        const selected = capability.candidates.find((source) => source.name === event.currentTarget.value)
        if (selected) onRoute(field, selected.name)
      }}
    >
      {!currentListed && <option value={capability.effective} disabled>{capability.effective_display} · 当前不可用</option>}
      {capability.candidates.map((source) => (
        <option key={source.name} value={source.name}>{sourceLabel(source.name, source.display)}</option>
      ))}
    </DataSelect>
  )
}

export function CapabilityRouting({ matrix, loading, error, pending, onRetry, onRoute }: CapabilityRoutingProps) {
  if (loading && matrix === null) return <div className="dm-empty" role="status"><strong>LOADING · 正在读取能力路由</strong><span>正在读取数据集与可用数据源的独立路由矩阵。</span></div>
  if (error && matrix === null) {
    return (
      <div className="dm-empty" role="alert">
        <strong>UNAVAILABLE · 能力路由不可用</strong>
        <span>{error}</span>
        <button className="dm-button dm-button--quiet" type="button" onClick={onRetry}>重试</button>
      </div>
    )
  }
  if (matrix === null) return <div className="dm-empty" role="status"><strong>EMPTY · 暂无能力矩阵</strong><span>数据服务未返回可路由的数据集。</span></div>

  return (
    <div className="dm-routing">
      <div className="dm-routing-summary">
        <span>TickFlow 档位：<strong>{matrix.tickflow_tier}</strong></span>
        <span>每个数据集独立选择提供方</span>
        {error ? <span className="dm-routing-error" role="status">刷新失败，显示最近一次矩阵：{error}</span> : null}
      </div>
      <DataTable label="能力路由矩阵，可横向滚动">
        <thead>
          <tr><th scope="col">数据集</th><th scope="col">生效源</th><th scope="col">路由</th><th scope="col">待就绪源</th></tr>
        </thead>
        <tbody>
          {matrix.capabilities.map((capability) => (
            <tr key={capability.id}>
              <th scope="row">
                <strong>{capability.label}</strong>
                <span>{capability.desc}</span>
                <code>{capability.id}</code>
              </th>
              <td>
                <strong>{capability.effective_display}</strong>
                <span className={capability.usable ? 'dm-routing-usable' : 'dm-routing-unusable'}>{statusLabel(capability)}</span>
              </td>
              <td>
                <ProviderSelect capability={capability} pending={pending} onRoute={onRoute} />
                {capability.field !== null && isRoutableField(capability.field) ? (
                  <span className="dm-routing-current">当前：{capability.current_display}</span>
                ) : null}
              </td>
              <td><CandidateList capability={capability} /></td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      <p className="dm-inline-note">路由更新会立即写入数据服务；不可用或未就绪源不会被伪装成可用。</p>
    </div>
  )
}
