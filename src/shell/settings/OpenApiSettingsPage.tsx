// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { localService } from '../../connections/service/local-service'
import { IconButton } from '../../ui/IconButton'
import { useLocalService } from '../connections/LocalServiceStatus'
import { McpTokens } from './McpTokens'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 开放接口」：外部程序（Claude Code、Codex 等）经本机服务的 MCP 用 KATANA 的工具。令牌（名字、事件范围、近一分钟用量）与接口文档的地址。
// 令牌、限流、事件流、契约都在本机服务里：没连上服务就只写这一句，不画空表单。设置项的 id 在 settings-pages.ts 的登记表里。
export function OpenApiSettingsPage({ show }: SettingsPageProps) {
  const { t } = useLingui()
  const service = useLocalService()
  const connected = service.status === 'connected'
  return (
    <div className="kc-settings-rows kc-openapi">
      {show('tokens') && (
        <section className="kc-openapi-group" aria-label={t`令牌`}>
          <h5>{t`令牌`}</h5>
          <McpTokens connected={connected} />
        </section>
      )}
      {show('docs') && (
        <section className="kc-openapi-group" aria-label={t`接口文档`}>
          <h5>{t`接口文档`}</h5>
          <DocsAddress connected={connected} />
        </section>
      )}
    </div>
  )
}

function DocsAddress({ connected }: { connected: boolean }) {
  const { t } = useLingui()
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')
  useEffect(() => {
    if (copied === 'idle') return
    const timer = setTimeout(() => setCopied('idle'), 2400)
    return () => clearTimeout(timer)
  }, [copied])
  const base = connected ? localService.endpoint()?.url : undefined
  if (!base)
    return (
      <p className="kc-mcp-note" role="status">
        {t`本机服务没连上。`}
      </p>
    )
  const address = `${base}/openapi.json`
  const copy = () => {
    const write = navigator.clipboard?.writeText(address)
    if (!write) return setCopied('failed')
    write.then(
      () => setCopied('done'),
      () => setCopied('failed'),
    )
  }
  return (
    <>
      <div className="kc-invite-box">
        <p className="kc-invite-text" data-testid="openapi-url">
          {address}
        </p>
        <IconButton label={copied === 'done' ? t`已复制` : t`复制地址`} onClick={copy}>
          {copied === 'done' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </IconButton>
      </div>
      <p className="k-help">
        {copied === 'failed' ? t`没复制上，点一下上面的文字全选后手动复制。` : t`OpenAPI 3.1，带令牌访问。`}
      </p>
    </>
  )
}
