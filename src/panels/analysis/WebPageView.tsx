// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ExternalLink } from 'lucide-react'
import { useMemo, useState } from 'react'
import { webTarget, type WebEnv, type WebParams } from '../../analysis/web-page'
import { renderProblem } from '../../i18n/problem'
import { Button, buttonClass } from '../../ui/Button'
import { EXTERNAL_LINK } from './web-external'
import { WebPageBar } from './WebPageBar'
import { WebPageFrame } from './WebPageFrame'
import { WebPageNote } from './WebPageNote'
import '../../styles/web-page.css'

/**
 * 本机 http 收不收：只在开发构建里收（开发服务器与浏览器测试的打包产物，scripts/e2e-env-define.ts 把 DEV 写成开发值）；
 * 桌面版与网页版的正式构建只收 https。
 */
export const webEnv = (): WebEnv => ({ appOrigin: window.location.origin, loopbackHttp: import.meta.env.DEV })

/**
 * 嵌一个网页的整块画面：地址条、画面或说明。看板「网页」格（WebPageTile）和自建页面的 URL 嵌入页用同一个；
 * 输入值从哪来、缩放存到哪、点「改网址」去哪改，由调用方给。网址还是空的时候调用方自己处理。
 */
export function WebPageView({
  params,
  symbol,
  onZoom,
  onEdit,
}: {
  params: WebParams
  symbol: string | null
  onZoom: (zoom: number) => void
  onEdit: () => void
}) {
  const { t, i18n } = useLingui()
  const env = useMemo(() => webEnv(), [])
  const target = useMemo(() => webTarget(params, symbol, env), [params, symbol, env])
  /** 第几次刷新：画面按它换 key 重建 iframe（跨域的页面拿不到 contentWindow.location.reload）。 */
  const [reloads, setReloads] = useState(0)
  if (target.state === 'empty') return null
  if (target.state === 'invalid')
    return (
      <WebPageNote title={t`这个网址嵌不了`} reason={renderProblem(target.reason, i18n)} template={target.template}>
        <Button size="sm" onClick={onEdit}>
          {t`改网址`}
        </Button>
      </WebPageNote>
    )
  const ready = target.state === 'ready'
  return (
    <div className="kc-web">
      <WebPageBar
        host={target.host}
        url={ready ? target.url : null}
        zoom={params.zoom}
        onZoom={onZoom}
        onReload={ready && !target.refuses ? () => setReloads((count) => count + 1) : null}
        onEdit={onEdit}
      />
      {!ready ? (
        <WebPageNote
          title={target.state === 'no-symbol' ? t`还没选品种` : t`联动品种对不上`}
          reason={renderProblem(target.reason, i18n)}
          template={target.template}
        />
      ) : target.refuses ? (
        <WebPageNote
          title={t`${target.host} 不让别的网站嵌它的页面`}
          reason={t`对方的响应头只许它自己的域名嵌（frame-ancestors），格子里只会是浏览器的错误页。到浏览器里看：`}
        >
          <a className={buttonClass({ variant: 'primary', size: 'sm' })} href={target.url} {...EXTERNAL_LINK}>
            <ExternalLink aria-hidden="true" />
            {t`在浏览器打开`}
          </a>
        </WebPageNote>
      ) : (
        <WebPageFrame
          url={target.url}
          host={target.host}
          zoom={params.zoom}
          reloads={reloads}
          onRetry={() => setReloads((count) => count + 1)}
        />
      )}
    </div>
  )
}
