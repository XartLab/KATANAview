// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { i18n } from '../i18n/i18n'
import type { AnalysisDefinition } from './definition'
import type { BuiltInTool } from './tools'

// 内置工具「经济日历」（#634，决策记录 0030）：数来自本机服务登记的标准数据集 macro.calendar（市场包 wire/macro.ts），一个数据源提供就能用，
// 不写死某一家。参数是起点、天数、国家/地区、重要度四个下拉，存在面板设置里；表按显示时区分日，公布值比预期高写涨色、低写跌色。
// 文案走 Lingui（决策记录 0034）：定义在读的时候才造，名字和说明用当时的语言。

const options = (entries: readonly (readonly [string, string])[]) => entries.map(([value, label]) => ({ value, label }))

/** 国家/地区下拉：常看的几个，名字交给浏览器按当前语言写（Intl.DisplayNames），EU 是欧元区。 */
const REGIONS = ['US', 'EU', 'CN', 'JP', 'GB', 'DE', 'FR', 'CA', 'AU', 'CH', 'KR', 'IN', 'BR'] as const

function regionName(code: string): string {
  try {
    return new Intl.DisplayNames([i18n.locale], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

/** 下拉里的默认值：今天起 7 天、全部国家、中档及以上。 */
export const CALENDAR_DEFAULTS = { back: '0', days: '7', country: '', importance: 'medium' } as const

function definition(): AnalysisDefinition {
  return {
    title: t`经济日历`,
    dataModel: { params: { ...CALENDAR_DEFAULTS } },
    components: [
      { id: 'root', component: 'Column', children: ['controls', 'table', 'note'] },
      { id: 'controls', component: 'Row', children: ['back', 'days', 'country', 'importance'] },
      {
        id: 'back',
        component: 'Select',
        label: t`起点`,
        value: { '@path': '/params/back' },
        options: options([
          ['0', t`今天`],
          ['1', t`昨天`],
          ['3', t`3 天前`],
          ['7', t`7 天前`],
        ]),
      },
      {
        id: 'days',
        component: 'Select',
        label: t`天数`,
        value: { '@path': '/params/days' },
        options: options([
          ['1', t`1 天`],
          ['3', t`3 天`],
          ['7', t`7 天`],
          ['14', t`14 天`],
        ]),
      },
      {
        id: 'country',
        component: 'Select',
        label: t`国家/地区`,
        value: { '@path': '/params/country' },
        options: [{ value: '', label: t`全部` }, ...REGIONS.map((code) => ({ value: code, label: regionName(code) }))],
      },
      {
        id: 'importance',
        component: 'Select',
        label: t`重要度`,
        value: { '@path': '/params/importance' },
        options: options([
          ['low', t`全部`],
          ['medium', t`中及以上`],
          ['high', t`仅高`],
        ]),
      },
      {
        id: 'table',
        component: 'Table',
        rows: { '@call': 'query', args: { dataset: 'macro.calendar', params: { '@path': '/params' } } },
        sortBy: 'time',
        groupBy: 'time',
        empty: t`这个范围里没有符合条件的事件`,
        columns: [
          { key: 'time', label: t`时间`, format: 'clock' },
          { key: 'country', label: t`国家/地区`, format: 'text' },
          { key: 'event', label: t`事件`, format: 'text' },
          {
            key: 'importance',
            label: t`重要度`,
            format: 'text',
            map: {
              high: t({ message: '高', context: '重要度' }),
              medium: t({ message: '中', context: '重要度' }),
              low: t({ message: '低', context: '重要度' }),
            },
          },
          { key: 'previous', label: t`前值`, format: 'price', signed: false, unitKey: 'unit' },
          { key: 'forecast', label: t`预期`, format: 'price', signed: false, unitKey: 'unit' },
          { key: 'actual', label: t`公布`, format: 'price', signed: false, unitKey: 'unit', toneVs: 'forecast' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`时间按显示时区。公布值比预期高写涨色、低写跌色，只说方向，不说好坏。重要度是 KATANA 按事件名分的档，不是数据商的评级。数据来自 Nasdaq 的公开网页接口，不是官方 API。`,
      },
    ],
  }
}

export const economicCalendarTool: BuiltInTool = {
  id: 'economic-calendar',
  get name() {
    return t`经济日历`
  },
  get description() {
    return t`按日分组的经济事件：时间、国家/地区、重要度、前值、预期和公布值，公布值与预期的差上色`
  },
  get definition() {
    return definition()
  },
}
