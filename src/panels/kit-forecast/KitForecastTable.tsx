import type { KitRow } from '../../connections/kit-monitor'
import '../../styles/analysis.css'

const periods = ['3d', '1d', '12h', '4h', '1h', '15m', '5m', '3m', '1m']
const labels: Record<KitRow['status'], string> = {
  pending: '待启动',
  loading: '正在补齐历史',
  ready: '已更新',
  insufficient_forecast_coverage: '预测范围不足',
  error: '不可用',
  stale: '已过期',
}
const utc = (timestamp: number | undefined) =>
  timestamp === undefined ? '—' : `${new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ')} UTC`
const price = (value: number | undefined) =>
  value === undefined ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 2 })

export function KitForecastTable({ rows }: { rows: readonly KitRow[] }) {
  const ordered = [...rows].sort(
    (a, b) => a.symbol.localeCompare(b.symbol) || periods.indexOf(a.scale) - periods.indexOf(b.scale),
  )
  return (
    <div className="kc-an-table-wrap">
      <table className="kc-an-table">
        <caption>KiT 多周期预测：OKX 永续，时间 UTC</caption>
        <thead>
          <tr>
            <th scope="col">合约</th>
            <th scope="col">周期</th>
            <th scope="col">状态</th>
            <th scope="col">模型来源</th>
            <th scope="col">输入收盘</th>
            <th scope="col">输入价格</th>
            <th scope="col">目标区间</th>
            <th scope="col">推理时间</th>
            <th scope="col">模型收盘 5% / 中位 / 95%</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((row) => {
            const ready = row.status === 'ready' && row.close !== undefined
            return (
              <tr key={`${row.symbol}-${row.scale}`}>
                <td>{row.symbol}</td>
                <td>{row.scale}</td>
                <td>
                  {labels[row.status]}
                  {row.message ? `：${row.message}` : ''}
                </td>
                <td>{row.scale === row.nativeScale ? '原生' : `${row.nativeScale} 推导`}</td>
                <td>{utc(row.inputEnd)}</td>
                <td>{ready ? price(row.inputClose) : '—'}</td>
                <td>{ready ? `${utc(row.targetStart)} → ${utc(row.targetEnd)}` : '—'}</td>
                <td>{ready ? utc(row.generatedAt) : '—'}</td>
                <td>
                  {ready ? `${price(row.close?.q05)} / ${price(row.close?.q50)} / ${price(row.close?.q95)}` : '—'}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
