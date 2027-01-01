// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Link } from 'lucide-react'
import { groupTool } from '../kit/toolbar/common-tools'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { NewsCopyTool } from './NewsCopyTool'
import { DEFAULT_CATEGORIES, KEYWORD_LIMITS } from './news-model'
import { lazyBody } from '../kit/lazy-body'
import { todayField, regularTools } from '../kit/today-view'
const Stories = lazyBody(() => import('./TodayNews'), 'TodayNews')

const NewsBody = lazyBody(() => import('./NewsBody'), 'NewsBody')

// 新闻（#2189 第 4 节）：目录「OpenMarket Panels › News」。数据只来自新闻包的 news.feed，面板是宿主里的画法；
// 筛选条件（分类、来源、影响类型、方向、题材、标的、关键词）和「跟随品种」存在面板设置里，在列表的过滤条与工具条上改，设置页里不列。
// 要交互（翻页累计行、跟联动组、点开阅读窗、存筛选），按决策记录 0030 第 1 条做成专门面板，不做成分析组件。

const LIST = '^.{1,64}$'

const fields: FieldSpec[] = [
  {
    key: 'categories',
    label: msg`分类`,
    tab: 'view',
    type: 'list',
    default: [...DEFAULT_CATEGORIES],
    pattern: LIST,
    max: 20,
  },
  { key: 'sources', label: msg`来源`, tab: 'view', type: 'list', default: [], pattern: LIST, max: 50 },
  { key: 'impact', label: msg`影响类型`, tab: 'view', type: 'list', default: [], pattern: LIST, max: 20 },
  {
    key: 'direction',
    label: msg({ message: '方向', context: '新闻方向' }),
    tab: 'view',
    type: 'multi',
    default: [],
    options: [
      ['positive', msg`利好`],
      ['negative', msg`利空`],
      ['neutral', msg`中性`],
    ],
  },
  { key: 'themes', label: msg`题材`, tab: 'view', type: 'list', default: [], pattern: LIST, max: 20 },
  { key: 'symbols', label: msg`标的`, tab: 'view', type: 'list', default: [], pattern: '^[^,\\s]{1,64}$', max: 10 },
  { key: 'query', label: msg`关键词`, tab: 'view', type: 'text', default: '', maxLength: KEYWORD_LIMITS.total },
  { key: 'follow', label: msg`跟随品种`, tab: 'view', type: 'bool', default: false },
]

function FollowTool({ ctx }: { ctx: Parameters<NonNullable<ToolSpec['render']>>[0] }) {
  const { t } = useLingui()
  const on = ctx.settings.follow === true
  return (
    <PanelToolButton
      label={t`跟随品种`}
      pressed={on}
      title={
        on
          ? t({ message: `只看联动组当前品种的新闻，再按一下取消`, context: 'tooltip' })
          : t({ message: `跟随品种：只看联动组当前品种的新闻`, context: 'tooltip' })
      }
      onClick={() => ctx.dispatch({ type: 'set', key: 'follow', value: !on })}
    >
      <Link />
    </PanelToolButton>
  )
}

const tools: ToolSpec[] = [
  groupTool,
  { id: 'follow', label: msg`跟随品种`, side: 'left', render: (ctx) => <FollowTool ctx={ctx} /> },
  { id: 'copy', label: msg`复制`, side: 'right', render: (ctx) => <NewsCopyTool ctx={ctx} mode="copy" /> },
  { id: 'export', label: msg`导出`, side: 'right', render: (ctx) => <NewsCopyTool ctx={ctx} mode="csv" /> },
]

export const newsSpec: PanelSpec = {
  kind: 'news',
  tabs: [],
  fields: [...fields, todayField],
  tools: regularTools(tools),
  showsOwnTitle: false,
  Body: ({ ctx }) => (ctx.settings.todayView ? <Stories ctx={ctx} /> : <NewsBody ctx={ctx} />),
  status: () => 'ready',
}
