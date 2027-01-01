// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { Settings } from 'lucide-react'
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import { timeframes } from '../kit/timeframe-presets'
import type { PanelSpec } from '../kit/types'
import { MAX_PARAMS_CHARS } from './widget-params'
import { lazyBody } from '../kit/lazy-body'

const ExtensionWidgetBody = lazyBody(() => import('./ExtensionWidgetBody'), 'ExtensionWidgetBody')

// 扩展部件（规格 #2056 第 10 条、决策记录 0053）：通用面板种类，设置里存「扩展 id + 部件 id + 参数」，跟联动组走（品种、周期都推给部件）。
// 扩展包里写的前端代码在沙箱 iframe 里跑，只经带版本的 RPC 拿数据集与平台函数的数；改面板只经 ctx.dispatch。

export const extensionWidgetSpec: PanelSpec = {
  kind: 'extensionWidget',
  tabs: [['display', msg`显示`]],
  fields: [
    {
      key: 'extension',
      label: msg`扩展 id`,
      tab: 'display',
      type: 'text',
      default: '',
      maxLength: 48,
      placeholder: msg`例如 demo-widgets`,
      hint: msg`装了的扩展包的 id`,
    },
    {
      key: 'widget',
      label: msg`部件 id`,
      tab: 'display',
      type: 'text',
      default: '',
      maxLength: 48,
      placeholder: msg`例如 mover-table`,
      hint: msg`扩展清单 contributes.widgets 里的部件编号`,
    },
    {
      key: 'interval',
      label: msg`周期`,
      tab: 'display',
      type: 'enum',
      default: 'H1',
      get options() {
        // 分钟到月：秒线一根太短（同分析组件）。
        return timeframes().filter(([id]) => !id.startsWith('S'))
      },
      sync: 'interval',
    },
    // 部件的参数（JSON 对象文本）：部件经 setParams 改，设置页里不列。
    { key: 'params', label: msg`部件参数`, tab: 'view', type: 'text', default: '', maxLength: MAX_PARAMS_CHARS },
  ],
  tools: [
    groupTool,
    symbolTool,
    {
      id: 'settings',
      label: msg`设置`,
      side: 'right',
      render: (ctx) => (
        <PanelToolButton label={t`设置`} onClick={() => ctx.toggleSettings()}>
          <Settings />
        </PanelToolButton>
      ),
      menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
    },
  ],
  Body: ExtensionWidgetBody,
  status: (instance) => {
    const { extension, widget } = instance.config.settings
    return extension && widget ? 'ready' : 'empty'
  },
}
