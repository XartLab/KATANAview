// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { catalogItem } from '../catalog'
import { PanelState } from './PanelState'
import type { PanelContext } from './types'

/** 目录里有入口、骨架还没做的面板：说明是什么、参照谁，不给假数据。 */
export function UnbuiltBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const item = catalogItem(ctx.instance.kind)
  return (
    <PanelState tag={t`未实装`} title={item?.name ?? ctx.instance.kind}>
      <p>{t`这个面板的入口已经就位，界面骨架还没做。`}</p>
      <dl className="kc-facts">
        <dt>{t`参照`}</dt>
        <dd>{item?.reference ?? '—'}</dd>
        <dt>{t`来源`}</dt>
        <dd>{item?.source ?? '—'}</dd>
      </dl>
    </PanelState>
  )
}
