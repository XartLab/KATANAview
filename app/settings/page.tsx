import type { Metadata } from 'next'
import { DataManagementPage } from '@/components/settings/data-management-page'
import './settings.css'

export const metadata: Metadata = {
  title: '数据管理 · KATANAview',
  description: '管理本地市场数据、同步调度、扩展数据与存储状态。',
}

export default function SettingsPage() {
  return <DataManagementPage />
}
