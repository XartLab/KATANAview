// SPDX-License-Identifier: AGPL-3.0-only
import { lazyBody } from '../../src/panels/kit/lazy-body'
import type { PanelSpec } from '../../src/panels/kit/types'
import { logsSpec } from '../../src/panels/logs/spec'
import { panelPack } from '../../src/panels/packs/define'

// 训练用内置包只注册两个可用面板。复用扩展部件的槽位，生产构建不加载这个 profile。
const rfq: PanelSpec = {
  kind: 'extensionWidget',
  tabs: [],
  fields: [
    {
      key: 'sortRfqHistory',
      label: /*i18n*/ { id: 'training.rfq.sortHistory', message: '询价历史排序' },
      tab: 'view',
      type: 'text',
      default: '',
      maxLength: 40,
    },
  ],
  Body: lazyBody(() => import('./body'), 'RfqBody'),
}
export const DEFAULT_PROFILE = [panelPack('rfq-training', [rfq, logsSpec])]
