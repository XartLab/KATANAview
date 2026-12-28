// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ExternalLink, Globe, Pencil, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import { DEFAULT_ZOOM, stepZoom } from '../../analysis/web-page'
import { Tooltip } from '../../ui/Tooltip'
import { EXTERNAL_LINK } from './web-external'

/** 路径按人读的样子显示（%E5%85%AC 显示成「公」）；解不开的原样。只管显示，链接与 iframe 用的仍是编码后的网址。 */
function readable(path: string): string {
  try {
    return decodeURI(path)
  } catch {
    return path
  }
}

/**
 * 网页格的地址条（#2746）：域名常驻（来源行，完整网址悬停或聚焦看），「只做参考」，缩放、刷新、在浏览器打开、改网址。
 * 通用件，应搬到 KatanaUI（默认文案改英文、由调用方传中文）。
 */
export function WebPageBar({
  host,
  url,
  zoom,
  onZoom,
  onReload,
  onEdit,
}: {
  host: string
  /** 换好占位、能嵌的完整网址；还没有（没选品种、品种对不上）是 null，缩放与在浏览器打开不出。 */
  url: string | null
  zoom: number
  onZoom: (zoom: number) => void
  /** null：现在没有可刷新的画面（没选品种、拒嵌的预设），刷新不出。 */
  onReload: (() => void) | null
  onEdit: () => void
}) {
  const { t } = useLingui()
  const at = url ? url.indexOf(host) : -1
  const path = at >= 0 ? readable(url!.slice(at + host.length)) : ''
  const smaller = stepZoom(zoom, -1)
  const larger = stepZoom(zoom, 1)
  return (
    <div className="kc-web-bar">
      <Tooltip label={url ?? host}>
        {/* 地址能聚焦：键盘也看得到完整网址的提示。 */}
        <span className="kc-web-address" tabIndex={0} aria-label={t`网址：${url ?? host}`}>
          <Globe className="kc-web-globe" aria-hidden="true" />
          <b className="kc-web-host">{host}</b>
          {path && path !== '/' ? <span className="kc-web-path">{path}</span> : null}
        </span>
      </Tooltip>
      <span className="kc-web-tag">{t`只做参考`}</span>
      <span className="kc-web-ctls">
        {url ? (
          <>
            <button
              type="button"
              className="kc-board-ctl"
              aria-label={t`缩小`}
              disabled={smaller === zoom}
              onClick={() => onZoom(smaller)}
            >
              <ZoomOut aria-hidden="true" />
            </button>
            <Tooltip label={t`还原到 100%`}>
              <button
                type="button"
                className="kc-web-zoom"
                aria-label={t`缩放 ${zoom}%，点一下还原`}
                disabled={zoom === DEFAULT_ZOOM}
                onClick={() => onZoom(DEFAULT_ZOOM)}
              >
                {zoom}%
              </button>
            </Tooltip>
            <button
              type="button"
              className="kc-board-ctl"
              aria-label={t`放大`}
              disabled={larger === zoom}
              onClick={() => onZoom(larger)}
            >
              <ZoomIn aria-hidden="true" />
            </button>
          </>
        ) : null}
        {onReload ? (
          <button type="button" className="kc-board-ctl" aria-label={t`刷新`} onClick={onReload}>
            <RotateCw aria-hidden="true" />
          </button>
        ) : null}
        {url ? (
          // 拒嵌读不出来（浏览器照样触发 load，格子里是空白或错误页），所以出路常驻、带字，不只是一个图标。
          <Tooltip label={t`页面空白或报错，多半是对方不让别的网站嵌它：到浏览器里看`}>
            <a className="kc-web-open" href={url} {...EXTERNAL_LINK}>
              <ExternalLink aria-hidden="true" />
              <span>{t`在浏览器打开`}</span>
            </a>
          </Tooltip>
        ) : null}
        <button type="button" className="kc-board-ctl" aria-label={t`改网址`} onClick={onEdit}>
          <Pencil aria-hidden="true" />
        </button>
      </span>
    </div>
  )
}
