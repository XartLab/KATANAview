// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button, buttonClass } from '../../ui/Button'
import { LOADING_TIMEOUT_MS } from './tile-status'
import { EXTERNAL_LINK } from './web-external'

/**
 * iframe 的 sandbox（#2746 定）：给脚本、表单、弹窗（弹出的新窗口不带 sandbox，桌面版按 window-policy.ts 交给系统浏览器），
 * 给 allow-same-origin（对方站点要用它自己的 cookie 与存储，不给很多页面打不开）；跟本应用同源的网址在 checkWebUrl 里已经拒了，
 * 所以 allow-same-origin 不会让嵌进来的页面碰到本应用。不给 allow-top-navigation（不许把整个应用跳走）、allow-modals（不许弹 alert 卡住界面）、
 * allow-downloads。对方的 X-Frame-Options / CSP 照原样生效，不剥，桌面壳里也不绕。
 */
export const WEB_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'

/** 载入的状态：key 是网址加第几次刷新，换了 key 就从头算。 */
type Load = { key: string; loaded: boolean; timedOut: boolean }

/**
 * 网页格的画面（#2746）：iframe、载入中的细条与超时提示。通用件，应搬到 KatanaUI。
 * 超时数值用看板格子统一的 LOADING_TIMEOUT_MS（10 秒，与 KatanaUI loading-gate 同值，tile-status.ts）；
 * 格子在屏幕上才开始计时（loading="lazy" 的 iframe 不在屏幕上不加载）。超时只提示、不停止加载，载完提示自己消失。
 * 对方拒嵌时浏览器照样触发 load（里面是错误页），拒嵌读不出来：地址条常驻的「在浏览器打开」就是出路。
 */
export function WebPageFrame({
  url,
  host,
  zoom,
  reloads,
  onRetry,
}: {
  url: string
  host: string
  /** 缩放百分比。 */
  zoom: number
  /** 第几次刷新：变了就换 key 重建 iframe。 */
  reloads: number
  onRetry: () => void
}) {
  const { t } = useLingui()
  const key = `${url}#${reloads}`
  const [load, setLoad] = useState<Load>({ key, loaded: false, timedOut: false })
  // 网址或刷新次数变了：在渲染里换状态（React 文档「props 变了调整状态」的写法），不等 effect。
  if (load.key !== key) setLoad({ key, loaded: false, timedOut: false })
  const current = load.key === key ? load : { key, loaded: false, timedOut: false }
  const stage = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = stage.current
    if (current.loaded || !element) return
    const timer: { id?: ReturnType<typeof setTimeout> } = {}
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || timer.id !== undefined) return
      timer.id = setTimeout(
        () => setLoad((state) => (state.key === key && !state.loaded ? { ...state, timedOut: true } : state)),
        LOADING_TIMEOUT_MS,
      )
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      clearTimeout(timer.id)
    }
  }, [key, current.loaded])

  const scale = zoom / 100
  const state = current.loaded ? 'loaded' : current.timedOut ? 'timeout' : 'loading'
  return (
    <div className="kc-web-stage" ref={stage} data-state={state}>
      <iframe
        key={key}
        className="kc-web-frame"
        src={url}
        title={t`网页：${host}`}
        sandbox={WEB_SANDBOX}
        referrerPolicy="no-referrer"
        loading="lazy"
        // 缩放：页面按 1/scale 的大小排版，再整体缩回格子的大小（跨域的页面改不了它自己的缩放）。
        style={
          scale === 1
            ? undefined
            : { width: `${100 / scale}%`, height: `${100 / scale}%`, transform: `scale(${scale})` }
        }
        onLoad={() =>
          setLoad((previous) => (previous.key === key ? { ...previous, loaded: true, timedOut: false } : previous))
        }
      />
      {state === 'loading' ? <div className="kc-web-progress" role="progressbar" aria-label={t`载入中`} /> : null}
      {state === 'timeout' ? (
        <div className="kc-web-timeout" role="status">
          <span>
            {t`${LOADING_TIMEOUT_MS / 1000} 秒还没载完：对方可能很慢，或不让别的网站嵌它（那样格子里是浏览器的错误页，这里读不到原因）。`}
          </span>
          <span className="kc-web-timeout-actions">
            <a className={buttonClass({ variant: 'primary', size: 'sm' })} href={url} {...EXTERNAL_LINK}>
              {t`在浏览器打开`}
            </a>
            <Button size="sm" onClick={onRetry}>
              {t`重试`}
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  )
}
