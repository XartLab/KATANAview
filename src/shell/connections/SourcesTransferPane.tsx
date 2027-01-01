// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Download, Upload } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from '../../ui/Button'
import type { ConsoleController } from '../../workspace/store'
import { useLocalService } from './LocalServiceStatus'
import { probeClient, useCustomSources } from './use-custom-sources'

// 「设置 › 数据源」里「按配置接的数据源」一节（#3015，TSP X17）：一次导出多份成一个 ZIP（不含密钥），导入 ZIP 时逐份预览、只新建。
// 配置与 token 在本机服务那边，没连上服务写一行字。
// 导出与导入两块按需载入：读写 YAML 的库只在点开时才下载，不进首屏（首屏预算见 scripts/first-screen-budget.json）。

const SourcesExport = lazy(() => import('./SourcesExport').then((module) => ({ default: module.SourcesExport })))
const SourcesImport = lazy(() => import('./SourcesImport').then((module) => ({ default: module.SourcesImport })))

type Mode = 'export' | 'import' | null

export function SourcesTransferPane({ controller }: { controller: ConsoleController }) {
  const { t } = useLingui()
  const service = useLocalService()
  // 设置窗里没有连接表，清单在这里取。
  const { summaries } = useCustomSources(controller)
  const [mode, setMode] = useState<Mode>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const client = probeClient(service.status === 'connected')
  if (!client || summaries === null)
    return (
      <section className="kc-src-section" aria-label={t`按配置接的数据源`}>
        <h4>{t`按配置接的数据源`}</h4>
        <p className="k-help">{t`连上本机服务以后才能导出、导入。`}</p>
      </section>
    )
  const sources = [...summaries].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id))
  const open = (next: Mode) => {
    setNotice(null)
    setMode(next)
  }
  return (
    <section className="kc-custom kc-src" aria-label={t`按配置接的数据源`}>
      <header className="kc-custom-head">
        <h4>
          {t`按配置接的数据源`}
          <small>{t`${sources.length} 份`}</small>
        </h4>
        <span className="kc-src-actions">
          <Button
            size="sm"
            disabled={sources.length === 0}
            aria-pressed={mode === 'export'}
            onClick={() => open(mode === 'export' ? null : 'export')}
          >
            <Download aria-hidden="true" />
            {t`导出…`}
          </Button>
          <Button size="sm" aria-pressed={mode === 'import'} onClick={() => open(mode === 'import' ? null : 'import')}>
            <Upload aria-hidden="true" />
            {t`导入…`}
          </Button>
        </span>
      </header>
      {mode === null && (
        <p className="k-help">
          {sources.length === 0 ? t`还没有数据源，去添加或导入配置包` : t`勾选导出 ZIP，去掉凭据并预览导入`}
        </p>
      )}
      {notice && (
        <p className="kc-okx-note is-ok" role="status">
          {notice}
        </p>
      )}
      <Suspense
        fallback={
          <p className="k-help">
            <Skeleton shape="inline" label={t`正在载入…`} />
          </p>
        }
      >
        {mode === 'export' && (
          <SourcesExport
            sources={sources}
            onClose={(message) => {
              setMode(null)
              setNotice(message)
            }}
          />
        )}
        {mode === 'import' && <SourcesImport client={client} controller={controller} onClose={() => setMode(null)} />}
      </Suspense>
    </section>
  )
}
