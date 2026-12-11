// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { sourceText } from '../i18n/names'
import { AiUsageSettingsPage } from './AiUsageSettingsPage'
import { AlertSettingsPage } from './AlertSettingsPage'
import { AppearanceSettingsPage } from './AppearanceSettingsPage'
import { GeneralSettingsPage } from './GeneralSettingsPage'
import { NetworkSettingsPage } from './NetworkSettingsPage'
import { HotkeySettingsPage } from './HotkeySettingsPage'
import { PacksSettingsPage } from './PacksSettingsPage'
import { ReplaySettingsPage } from './ReplaySettingsPage'
import { TranslationsSettingsPage } from './TranslationsSettingsPage'
import { SoundSettingsPage } from './SoundSettingsPage'
import { TimeZoneSettingsPage } from './TimeZoneSettingsPage'
import type { SettingsPage } from './settings-types'
import type { SearchItem, SettingsSearchable } from './settings-search'

// 设置窗口的页表（#397、#398）：一行一页，加页只加一行（再给页组件按 id 画各项）。窗口左栏按这里的顺序列，菜单「设置 ›」的入口也按它列。
// 现在有「通用」「声音」「告警」「外观」「时区」「回放」「网络」「AI 用量」「快捷键」；没有内容的页不放入口（#155）。
export const SETTINGS_PAGES: readonly SettingsPage[] = [
  {
    id: 'general',
    title: msg`通用`,
    items: [
      {
        id: 'closeConfirm',
        title: msg`关闭面板前确认`,
        description: msg({
          message: '关闭改过设置、加了指标或画了图的面板前先问一声；确认框里选了不再询问以后在这里重新打开',
          context: 'tooltip',
        }),
      },
    ],
    Page: GeneralSettingsPage,
  },
  {
    id: 'sound',
    title: msg`声音`,
    items: [
      {
        id: 'master',
        title: msg`提示音`,
        description: msg({
          message: '价格提醒、Smart Tape 提醒触发时响的总开关，关了画面上的提示照旧',
          context: 'tooltip',
        }),
      },
      { id: 'volume', title: msg`音量`, description: msg({ message: '提示音的大小', context: 'tooltip' }) },
      { id: 'preview', title: msg`试听`, description: msg({ message: '试听提醒与各档轻提醒', context: 'tooltip' }) },
      {
        id: 'events',
        title: msg`按事件`,
        description: msg({
          message: '价格提醒、Smart Tape 提醒、数据源连上与断开、本机服务连上与断开：每个单独开关、选音、试听',
          context: 'tooltip',
        }),
      },
    ],
    Page: SoundSettingsPage,
  },
  {
    id: 'alerts',
    title: msg`提醒`,
    items: [
      {
        id: 'lineColor',
        title: msg`提醒线颜色`,
        description: msg({ message: '图上提醒线的颜色，默认跟主题的琥珀色', context: 'tooltip' }),
      },
      {
        id: 'onlyActive',
        title: msg`只画生效的提醒`,
        description: msg({ message: '关了以后停止、已触发、已过期的提醒也画在图上，颜色淡一些', context: 'tooltip' }),
      },
      {
        id: 'autoHide',
        title: msg`提示自动收起`,
        description: msg({ message: '提醒触发的弹出提示到时自己收起；关了一直留着', context: 'tooltip' }),
      },
      {
        id: 'toastSeconds',
        title: msg`提示显示时长`,
        description: msg({ message: '自动收起开着时，一条提示显示几秒（3–60）', context: 'tooltip' }),
      },
      {
        id: 'toastMax',
        title: msg`最多同时显示`,
        description: msg({
          message: '同时最多几条提示（1–10），再来新的最旧的一条先收起；提醒面板的触发记录不受影响',
          context: 'tooltip',
        }),
      },
      {
        id: 'toastPosition',
        title: msg`提示位置`,
        description: msg({ message: '弹出提示在窗口的哪个角：右下、左下、右上、左上', context: 'tooltip' }),
      },
      {
        id: 'desktop',
        title: msg`系统通知`,
        description: msg({ message: '提醒触发时也发一条操作系统的通知，页面在后台也看得到', context: 'tooltip' }),
      },
    ],
    Page: AlertSettingsPage,
  },
  {
    id: 'appearance',
    title: msg`外观`,
    items: [
      {
        id: 'theme',
        title: msg`主题`,
        description: msg({
          message: 'Graphite 是冷灰中性暗色，菜单、对话框、顶栏用毛玻璃；Console 是原来的暖黑',
          context: 'tooltip',
        }),
      },
      {
        id: 'palette',
        title: msg`扩展配色`,
        description: msg({
          message: '盖在当前主题上的一套颜色，来自已装的扩展；没有扩展带配色时这里选不了',
          context: 'tooltip',
        }),
      },
      {
        id: 'updown',
        title: msg`涨跌颜色`,
        description: msg({
          message: '绿涨红跌（默认）或红涨绿跌；所有面板和图表一起换，买卖色跟着涨跌走，错误提示的红不变',
          context: 'tooltip',
        }),
      },
      {
        id: 'language',
        title: msg`界面语言`,
        description: msg({
          message: '跟随系统、简体中文或 English；跟随系统时按浏览器的语言，认不出的用中文',
          context: 'tooltip',
        }),
      },
      {
        id: 'translateInterface',
        title: msg`翻译界面`,
        description: msg({
          message: '菜单、按钮、标签照界面语言显示；关了这一类显示中文原文，其余照当前语言',
          context: 'tooltip',
        }),
      },
      {
        id: 'translateTooltip',
        title: msg`翻译提示`,
        description: msg({
          message: '悬停提示和说明文字照界面语言显示；关了这一类显示中文原文，其余照当前语言',
          context: 'tooltip',
        }),
      },
      {
        id: 'translateNewData',
        title: msg`翻译新建数据的名字`,
        description: msg({
          message: '默认的工作区名、连接名等新建时起的名字，按界面语言显示（没改过名的才跟着变）；关了显示中文',
          context: 'tooltip',
        }),
      },
      {
        id: 'agentReplyLanguage',
        title: msg`Agent 回复语言`,
        description: msg({
          message: '跟随界面、中文或 English；告诉 Agent 回复你时用哪种语言，不改界面',
          context: 'tooltip',
        }),
      },
      {
        id: 'inspect',
        title: msg`检查模式`,
        description: msg({
          message: '做翻译用：开了以后界面语言里多一个「文案 id」，选它每段文字都显示成对应的文案 id',
          context: 'tooltip',
        }),
      },
      {
        id: 'transparency',
        title: msg`减少透明度`,
        description: msg({
          message: '毛玻璃变成实色；系统开了降低透明度时一直是实色，Console 本来就没有玻璃',
          context: 'tooltip',
        }),
      },
    ],
    Page: AppearanceSettingsPage,
  },
  {
    id: 'translations',
    title: msg`翻译`,
    items: [
      {
        id: 'entries',
        title: msg`翻译条目`,
        description: msg({
          message:
            '按语言列出界面上的每条文案，看现在显示的是哪一层，改成自己的译文，立刻生效；导入导出 .po，新建语言，还原为内置',
          context: 'tooltip',
        }),
      },
    ],
    Page: TranslationsSettingsPage,
    wide: true,
  },
  {
    id: 'timezone',
    title: msg`时区`,
    items: [
      {
        id: 'zone',
        title: msg`显示时区`,
        description: msg({
          message: '所有面板和图表显示时间用的时区，默认跟电脑一致；图表可以在自己的设置里单独选',
          context: 'tooltip',
        }),
      },
    ],
    Page: TimeZoneSettingsPage,
  },
  {
    id: 'replay',
    title: msg`回放`,
    items: [
      {
        id: 'cache',
        title: msg`本地历史数据`,
        description: msg({ message: '图表与回放取过的 K 线存在本机：看占用、清空本地历史', context: 'tooltip' }),
      },
    ],
    Page: ReplaySettingsPage,
  },
  {
    id: 'network',
    title: msg`网络`,
    items: [
      {
        id: 'proxy',
        title: msg`代理`,
        description: msg({
          message:
            '本机服务连交易所（OKX、币安）用的网络代理：跟随系统、不用代理或自定义（HTTP / SOCKS5、主机、端口、用户名、密码），能先测试再保存',
          context: 'tooltip',
        }),
      },
    ],
    Page: NetworkSettingsPage,
  },
  {
    id: 'aiUsage',
    title: msg`AI 用量`,
    items: [
      {
        id: 'budgets',
        title: msg`预算`,
        description: msg({
          message:
            '自带助手与无人值守任务调模型的花费上限：按调用方（界面、任务、每个 MCP 令牌）或所有人合计，每日或每月；看本期已用与在途，超了就不调',
          context: 'tooltip',
        }),
      },
      {
        id: 'limits',
        title: msg`输出上限`,
        description: msg({
          message:
            '对话每次调模型最多输出多少 token：请求里发这个数，预算占用也按这个数；任务取它与本次运行剩余额度中较小的',
          context: 'tooltip',
        }),
      },
      {
        id: 'prices',
        title: msg`价目表`,
        description: msg({
          message:
            '每个模型每百万 token 的价：内置官方价，本机模型记 0；没定价的模型标出来，有预算管到时调用会被拒，能自己填',
          context: 'tooltip',
        }),
      },
      {
        id: 'statement',
        title: msg`账单`,
        description: msg({
          message: '最近 62 天的调用次数、token 与花费，按日、调用方或模型合计',
          context: 'tooltip',
        }),
      },
    ],
    Page: AiUsageSettingsPage,
    wide: true,
  },
  {
    id: 'hotkeys',
    title: msg`快捷键`,
    items: [
      {
        id: 'list',
        title: msg`快捷键`,
        description: msg({
          message: '按分类列出全部快捷键，能改键、清除、恢复默认；跟别的动作撞键时不保存。改过的键所有工作区共用',
          context: 'tooltip',
        }),
      },
    ],
    Page: HotkeySettingsPage,
  },
  {
    id: 'packs',
    title: msg`扩展`,
    items: [
      {
        id: 'list',
        title: msg`扩展`,
        description: msg({
          message:
            '已装的扩展包：版本、权限、登记了什么（工具、看板模板、数据集、配色、语言包、帮助）；装之前看权限，人确认才装，也能卸载',
          context: 'tooltip',
        }),
      },
    ],
    Page: PacksSettingsPage,
  },
]

/** 设置窗口与命令搜索用的可搜项：标题与说明按当前语言翻；别名是中文源文，英文界面里敲中文也能搜到。 */
export function settingsSearchable(i18n: I18n): SettingsSearchable[] {
  return SETTINGS_PAGES.map((page) => ({
    id: page.id,
    items: page.items.map((item): SearchItem => ({
      id: item.id,
      title: i18n._(item.title),
      description: i18n._(item.description),
      aliases: [sourceText(item.title), sourceText(item.description)],
    })),
  }))
}
