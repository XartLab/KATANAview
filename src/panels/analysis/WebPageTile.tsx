// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ExternalLink } from 'lucide-react'
import { useMemo, useState } from 'react'
import { readWebParams, webParamsText, webTarget, type WebEnv, type WebParams } from '../../analysis/web-page'
import { renderProblem } from '../../i18n/problem'
import { Button, buttonClass } from '../../ui/Button'
import type { PanelContext } from '../kit/types'
import { EXTERNAL_LINK } from './web-external'
import { WebPageBar } from './WebPageBar'
import { WebPageForm } from './WebPageForm'
import { WebPageFrame } from './WebPageFrame'
import { WebPageNote } from './WebPageNote'
import '../../styles/web-page.css'

// 看板的「网页」格（#2746，TSP D13，决策记录 0040 的 2026-12-06 修订）：一格里嵌一个 https 网页，只做参考。
// 思路参照 tick-stock-panel（MIT）的 frontend/src/components/dashboard/ExternalLinkWidget.tsx（提交 51f09291，2026-12-06 读）：
// 常驻域名与「新窗口打开」、sandbox、no-referrer、lazy。按我们的架构重写，比它多：联动品种占位、预设、刷新与缩放、加载超时提示、
// 拒嵌的预设直接给出路、网址校验（analysis/web-page.ts）。
// 输入值（预设或网址、缩放）存在看板布局里这一格名下（params），改它走 ctx.dispatch → 看板的 params 动作 → controller.panelAction。
// 只做参考：这一格没有数据集，告警、纪律规则与 Agent 的数据接口都读不到里面的东西（别家的 iframe 本来也读不到）。
// 壳（地址条、画面、说明、设置）各在自己的文件里，都是通用件，应搬到 KatanaUI（#2746 的 PR 列了）。

/**
 * 本机 http 收不收：只在开发构建里收（开发服务器与浏览器测试的打包产物，scripts/e2e-env-define.ts 把 DEV 写成开发值）；
 * 桌面版与网页版的正式构建只收 https。
 */
const webEnv = (): WebEnv => ({ appOrigin: window.location.origin, loopbackHttp: import.meta.env.DEV })

export function WebPageTile({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const env = useMemo(() => webEnv(), [])
  const params = useMemo(() => readWebParams(String(ctx.settings.params ?? '')), [ctx.settings.params])
  const target = useMemo(() => webTarget(params, ctx.instance.symbol, env), [params, ctx.instance.symbol, env])
  const [editing, setEditing] = useState(false)
  /** 第几次刷新：画面按它换 key 重建 iframe（跨域的页面拿不到 contentWindow.location.reload）。 */
  const [reloads, setReloads] = useState(0)
  const save = (next: WebParams) => ctx.dispatch({ type: 'set', key: 'params', value: webParamsText(next) })

  if (target.state === 'empty' || editing)
    return (
      <WebPageForm
        params={params}
        env={env}
        symbol={ctx.instance.symbol}
        canCancel={target.state !== 'empty'}
        onSave={(next) => {
          save({ ...next, zoom: params.zoom })
          setEditing(false)
        }}
        onCancel={() => setEditing(false)}
      />
    )
  if (target.state === 'invalid')
    return (
      <WebPageNote title={t`这个网址嵌不了`} reason={renderProblem(target.reason, i18n)} template={target.template}>
        <Button size="sm" onClick={() => setEditing(true)}>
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
        onZoom={(zoom) => save({ ...params, zoom })}
        onReload={ready && !target.refuses ? () => setReloads((count) => count + 1) : null}
        onEdit={() => setEditing(true)}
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
