import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Select } from '@katanaview/ui'
import { localService } from '../../connections/local-service'
import { useServiceSources } from '../../connections/data-sources'
import { requestKit, type KitSnapshot } from '../../connections/kit-monitor'
import { KitForecastChart } from './KitForecastChart'
import { KitForecastTable } from './KitForecastTable'

const labels: Record<KitSnapshot['status'], string> = {
  idle: '已停止',
  starting: '正在启动模型',
  running: '运行中',
  error: '模型不可用',
}
const symbols = [
  ['BTC-USDT-SWAP', 'BTC-USDT-SWAP'],
  ['ETH-USDT-SWAP', 'ETH-USDT-SWAP'],
] as const
const periods = ['3d', '1d', '12h', '4h', '1h', '15m', '5m', '3m', '1m'].map((value) => [value, value] as const)
const utc = (time: number) => `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`

export function KitForecastBody() {
  const service = useSyncExternalStore(localService.subscribe, localService.get)
  const [snapshot, setSnapshot] = useState<KitSnapshot | null>(null)
  const [symbol, setSymbol] = useState('BTC-USDT-SWAP')
  const [period, setPeriod] = useState('1h')
  const [showPaths, setShowPaths] = useState(true)
  const sources = useServiceSources()
  const [error, setError] = useState<string | null>(null)
  const desired = useRef(true)
  const revision = useRef(0)

  useEffect(() => {
    if (service.status !== 'connected') return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let first = desired.current
    const poll = async () => {
      const endpoint = localService.endpoint()
      if (!endpoint) {
        timer = setTimeout(() => void poll(), 3000)
        return
      }
      const current = revision.current
      try {
        const value = await requestKit(endpoint, first ? 'start' : 'status', fetch, controller.signal)
        first = false
        if (controller.signal.aborted) return
        if (current !== revision.current) {
          timer = setTimeout(() => void poll(), 3000)
          return
        }
        setSnapshot(value)
        setError(null)
      } catch (cause) {
        if (controller.signal.aborted) return
        if (current !== revision.current) {
          timer = setTimeout(() => void poll(), 3000)
          return
        }
        first = false
        setError(cause instanceof Error ? cause.message : '无法读取 KiT 状态')
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 3000)
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [service.status])

  const command = async (action: 'start' | 'stop') => {
    const endpoint = localService.endpoint()
    desired.current = action === 'start'
    const current = ++revision.current
    if (!endpoint) return
    try {
      const value = await requestKit(endpoint, action)
      if (current !== revision.current) return
      setSnapshot(value)
      setError(null)
    } catch (cause) {
      if (current !== revision.current) return
      setError(cause instanceof Error ? cause.message : 'KiT 操作失败')
    }
  }
  const source = service.status === 'connected' ? sources.find((item) => item.id === 'service:okx') : undefined
  const selected =
    error || service.status !== 'connected'
      ? undefined
      : snapshot?.rows.find((row) => row.symbol === symbol && row.scale === period)
  return (
    <div className="kc-an kc-kit-workspace">
      <div className="kc-kit-forecast-controls">
        <Select label="合约" width={150} value={symbol} options={symbols} onValue={setSymbol} />
        <Select label="周期" width={72} value={period} options={periods} onValue={setPeriod} />
        <Button aria-pressed={showPaths} onClick={() => setShowPaths((value) => !value)}>
          {showPaths ? '隐藏预测' : '显示预测'}
        </Button>
      </div>
      <KitForecastChart
        key={`${symbol}:${period}:${source?.id ?? 'none'}`}
        source={source}
        symbol={symbol}
        period={period}
        row={selected}
        showPaths={showPaths}
      />
      <div className="kc-kit-model-status" role="status">
        {error ?? (snapshot ? labels[snapshot.status] : '正在连接 KiT')}
        {snapshot?.message ? `：${snapshot.message}` : ''}
        {showPaths &&
        selected?.status === 'ready' &&
        selected.inputEnd !== undefined &&
        selected.generatedAt !== undefined
          ? ` · ${selected.scale === selected.nativeScale ? '原生预测' : `${selected.scale} 由 ${selected.nativeScale} 推导`} · 输入截至 ${utc(selected.inputEnd)} · 生成 ${utc(selected.generatedAt)}`
          : showPaths
            ? ` · ${selected?.message ?? (selected?.status === 'stale' ? '预测已过期' : selected?.status === 'insufficient_forecast_coverage' ? '预测范围不足' : '等待预测')}`
            : ' · 预测已隐藏'}
      </div>
      <p className="kc-kit-note">行情包含未收盘 K 线；KiT 使用已收盘 K 线。分位线为逐时刻样本统计，不保证价格范围。</p>
      <details>
        <summary>模型控制与多周期状态</summary>
        <div>
          <Button onClick={() => void command('start')}>启动 KiT</Button>{' '}
          <Button onClick={() => void command('stop')}>停止 KiT</Button>
        </div>
        {snapshot && <KitForecastTable rows={snapshot.rows} />}
      </details>
    </div>
  )
}
