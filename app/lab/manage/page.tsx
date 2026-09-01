import type { Metadata } from 'next'
import { RegistryManager } from '@/components/backtest/registry-manager'
import '../../backtest.css'
import './registry.css'

export const metadata: Metadata = {
  title: '因子与策略管理 · KATANAview',
  description: '管理可版本化的因子、策略和回测配置。',
}

export default function RegistryManagementPage() {
  return <RegistryManager />
}
