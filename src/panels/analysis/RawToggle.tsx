// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Table2 } from 'lucide-react'
import type { PanelContext } from '../kit/types'

// 工具条上的「原数」开关（决策记录 0037，#660）：按下去正文换成取到的原始数据，再按回到算好的视图。
// 原来是正文右上角的一条「视图 / 原数」，独占一行（约 40px）；盘面类的工具一格里本来就没几行，这一行让出来（#782：数据密度）。
// 先试过让它浮在正文右上角不占位置，会盖住正文自己右上角的东西（载入失败时的「重试」点不到），所以放到工具条上。
export function RawToggle({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const raw = ctx.settings.show === 'raw'
  return (
    <button
      type="button"
      className={`kc-tool${raw ? ' is-on' : ''}`}
      aria-label={t`原数`}
      aria-pressed={raw}
      title={
        raw ? t({ message: '回到视图', context: 'tooltip' }) : t({ message: '看取到的原始数据', context: 'tooltip' })
      }
      onClick={() => ctx.dispatch({ type: 'set', key: 'show', value: raw ? '' : 'raw' })}
    >
      <Table2 aria-hidden="true" />
    </button>
  )
}
