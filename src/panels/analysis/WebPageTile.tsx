// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import { readWebParams, webParamsText, webTarget, type WebParams } from '../../analysis/web-page'
import type { PanelContext } from '../kit/types'
import { WebPageForm } from './WebPageForm'
import { webEnv, WebPageView } from './WebPageView'

// 看板的「网页」格（#2746，TSP D13，决策记录 0040 的 2026-12-06 修订）：一格里嵌一个 https 网页，只做参考。
// 思路参照 tick-stock-panel（MIT）的 frontend/src/components/dashboard/ExternalLinkWidget.tsx（提交 51f09291，2026-12-06 读）：
// 常驻域名与「新窗口打开」、sandbox、no-referrer、lazy。按我们的架构重写，比它多：联动品种占位、预设、刷新与缩放、加载超时提示、
// 拒嵌的预设直接给出路、网址校验（analysis/web-page.ts）。
// 输入值（预设或网址、缩放）存在看板布局里这一格名下（params），改它走 ctx.dispatch → 看板的 params 动作 → controller.panelAction。
// 只做参考：这一格没有数据集，告警、纪律规则与 Agent 的数据接口都读不到里面的东西（别家的 iframe 本来也读不到）。
// 壳（地址条、画面、说明、设置）各在自己的文件里，都是通用件，应搬到 KatanaUI（#2746 的 PR 列了）。

export function WebPageTile({ ctx }: { ctx: PanelContext }) {
  const env = useMemo(() => webEnv(), [])
  const params = useMemo(() => readWebParams(String(ctx.settings.params ?? '')), [ctx.settings.params])
  const [editing, setEditing] = useState(false)
  const empty = webTarget(params, ctx.instance.symbol, env).state === 'empty'
  const save = (next: WebParams) => ctx.dispatch({ type: 'set', key: 'params', value: webParamsText(next) })

  if (empty || editing)
    return (
      <WebPageForm
        params={params}
        env={env}
        symbol={ctx.instance.symbol}
        canCancel={!empty}
        onSave={(next) => {
          save({ ...next, zoom: params.zoom })
          setEditing(false)
        }}
        onCancel={() => setEditing(false)}
      />
    )
  return (
    <WebPageView
      params={params}
      symbol={ctx.instance.symbol}
      onZoom={(zoom) => save({ ...params, zoom })}
      onEdit={() => setEditing(true)}
    />
  )
}
