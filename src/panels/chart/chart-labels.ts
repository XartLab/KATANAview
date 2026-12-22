// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ChartLabelId, Localization, StudyLabelId } from '@katanaview/chart'
import { intlLocale } from '../../i18n/intl-locale'
import { studyLabel } from './indicators/study-input-labels'

// 图表包不带翻译表（它单独发布、不引 Lingui）：界面文字由这里按当前界面语言给，每个 id 对应文案目录里的一条 `chart.<id>`。
// 给不出来的返回 undefined，图表包回到它自带的英文默认。每条的 message 是中文源文；Lingui 对显式 id 的宏要求 message 是字面量，
// 所以逐条写出来，不用循环生成。

export function chartLabel(
  id: ChartLabelId | StudyLabelId,
  values?: Readonly<Record<string, string | number>>,
): string | undefined {
  switch (id) {
    case 'line.high':
      return t({ id: 'chart.line.high', message: '最高' })
    case 'line.low':
      return t({ id: 'chart.line.low', message: '最低' })
    case 'line.bid':
      return t({ id: 'chart.line.bid', message: '买一' })
    case 'line.ask':
      return t({ id: 'chart.line.ask', message: '卖一' })
    case 'line.prevClose':
      return t({ id: 'chart.line.prevClose', message: '昨收' })
    case 'pane.group':
      return t({ id: 'chart.pane.group', message: '窗格按钮' })
    case 'pane.moveUp':
      return t({ id: 'chart.pane.moveUp', message: '上移窗格' })
    case 'pane.moveDown':
      return t({ id: 'chart.pane.moveDown', message: '下移窗格' })
    case 'pane.collapse':
      return t({ id: 'chart.pane.collapse', message: '折叠窗格' })
    case 'pane.expand':
      return t({ id: 'chart.pane.expand', message: '展开窗格' })
    case 'pane.maximize':
      return t({ id: 'chart.pane.maximize', message: '最大化窗格' })
    case 'pane.restore':
      return t({ id: 'chart.pane.restore', message: '还原窗格' })
    case 'nav.group':
      return t({ id: 'chart.nav.group', message: '图表导航' })
    case 'nav.zoomOut':
      return t({ id: 'chart.nav.zoomOut', message: '缩小' })
    case 'nav.zoomIn':
      return t({ id: 'chart.nav.zoomIn', message: '放大' })
    case 'nav.scrollLeft':
      return t({ id: 'chart.nav.scrollLeft', message: '向左滚动' })
    case 'nav.scrollRight':
      return t({ id: 'chart.nav.scrollRight', message: '向右滚动' })
    case 'nav.reset':
      return t({ id: 'chart.nav.reset', message: '重置图表视图' })
    case 'nav.latest':
      return t({ id: 'chart.nav.latest', message: '回到最新' })
    default:
      // 指标的输入标签、下拉选项、线名、短名：study-input-labels.ts。
      return studyLabel(id, values)
  }
}

/**
 * 图表的本地化选项：locale 取当前界面语言，labels 现取当前语言的文案。
 * 每次换语言要重新 applyOptions（LiveChart 订阅了语言）：回调是同一个函数，图表包靠 applyOptions 里带了 localization 才重写按钮文字。
 */
export const chartLocalization = (): Localization => ({ locale: intlLocale(), labels: chartLabel })
