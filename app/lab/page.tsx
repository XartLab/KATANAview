import type { Metadata } from 'next'
import { Lab } from '@/components/backtest/lab'
import '../backtest.css'

export const metadata: Metadata = {
  title: 'QUANT 回测组件库 — 量化策略回测与分析',
  description:
    '量化交易回测组件库：指标卡组、权益曲线与回撤、月度收益热力图、成交明细、策略对比排名与策略定义卡，内置示例数据，开箱即用。',
}

export default function LabPage() {
  return <Lab />
}
