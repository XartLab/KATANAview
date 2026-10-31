// SPDX-License-Identifier: AGPL-3.0-only
import { AlertSettingsPage } from './AlertSettingsPage'
import { AppearanceSettingsPage } from './AppearanceSettingsPage'
import { GeneralSettingsPage } from './GeneralSettingsPage'
import { HotkeySettingsPage } from './HotkeySettingsPage'
import { ReplaySettingsPage } from './ReplaySettingsPage'
import { TranslationsSettingsPage } from './TranslationsSettingsPage'
import { SoundSettingsPage } from './SoundSettingsPage'
import { TimeZoneSettingsPage } from './TimeZoneSettingsPage'
import type { SettingsPage } from './settings-types'

// 设置窗口的页表（#397、#398）：一行一页，加页只加一行（再给页组件按 id 画各项）。窗口左栏按这里的顺序列，菜单「设置 ›」的入口也按它列。
// 现在有「通用」「声音」「告警」「外观」「时区」「回放」「快捷键」；没有内容的页不放入口（#155）。
export const SETTINGS_PAGES: readonly SettingsPage[] = [
  {
    id: 'general',
    title: '通用',
    items: [
      {
        id: 'closeConfirm',
        title: '关闭面板前确认',
        description: '关闭改过设置、加了指标或画了图的面板前先问一声；确认框里选了不再询问以后在这里重新打开',
      },
    ],
    Page: GeneralSettingsPage,
  },
  {
    id: 'sound',
    title: '声音',
    items: [
      { id: 'master', title: '提示音', description: '价格提醒、Smart Tape 提醒触发时响的总开关，关了画面上的提示照旧' },
      { id: 'volume', title: '音量', description: '提示音的大小' },
      { id: 'preview', title: '试听', description: '试听提醒与各档轻提醒' },
      {
        id: 'events',
        title: '按事件',
        description: '价格提醒、Smart Tape 提醒、数据源连上与断开、本机服务断开：每个单独开关、选音、试听',
      },
    ],
    Page: SoundSettingsPage,
  },
  {
    id: 'alerts',
    title: '提醒',
    items: [
      { id: 'lineColor', title: '提醒线颜色', description: '图上提醒线的颜色，默认跟主题的琥珀色' },
      {
        id: 'onlyActive',
        title: '只画生效的提醒',
        description: '关了以后停止、已触发、已过期的提醒也画在图上，颜色淡一些',
      },
      { id: 'autoHide', title: '提示自动收起', description: '提醒触发的弹出提示到时自己收起；关了一直留着' },
      { id: 'toastSeconds', title: '提示显示时长', description: '自动收起开着时，一条提示显示几秒（3–60）' },
      {
        id: 'toastMax',
        title: '最多同时显示',
        description: '同时最多几条提示（1–10），再来新的最旧的一条先收起；提醒面板的触发记录不受影响',
      },
      { id: 'toastPosition', title: '提示位置', description: '弹出提示在窗口的哪个角：右下、左下、右上、左上' },
      { id: 'desktop', title: '系统通知', description: '提醒触发时也发一条操作系统的通知，页面在后台也看得到' },
    ],
    Page: AlertSettingsPage,
  },
  {
    id: 'appearance',
    title: '外观',
    items: [
      {
        id: 'theme',
        title: '主题',
        description: 'Graphite 是冷灰中性暗色，菜单、对话框、顶栏用毛玻璃；Console 是原来的暖黑',
      },
      {
        id: 'updown',
        title: '涨跌颜色',
        description: '绿涨红跌（默认）或红涨绿跌；所有面板和图表一起换，买卖色跟着涨跌走，错误提示的红不变',
      },
      {
        id: 'language',
        title: '界面语言',
        description: '跟随系统、简体中文或 English；跟随系统时按浏览器的语言，认不出的用中文',
      },
      {
        id: 'translateInterface',
        title: '翻译界面',
        description: '菜单、按钮、标签照界面语言显示；关了这一类显示中文原文，其余照当前语言',
      },
      {
        id: 'translateTooltip',
        title: '翻译提示',
        description: '悬停提示和说明文字照界面语言显示；关了这一类显示中文原文，其余照当前语言',
      },
      {
        id: 'translateNewData',
        title: '翻译新建数据的名字',
        description: '默认的工作区名、连接名等新建时起的名字，按界面语言显示（没改过名的才跟着变）；关了显示中文',
      },
      {
        id: 'agentReplyLanguage',
        title: 'Agent 回复语言',
        description: '跟随界面、中文或 English；告诉 Agent 回复你时用哪种语言，不改界面',
      },
      {
        id: 'inspect',
        title: '检查模式',
        description: '做翻译用：开了以后界面语言里多一个「文案 id」，选它每段文字都显示成对应的文案 id',
      },
      {
        id: 'transparency',
        title: '减少透明度',
        description: '毛玻璃变成实色；系统开了降低透明度时一直是实色，Console 本来就没有玻璃',
      },
    ],
    Page: AppearanceSettingsPage,
  },
  {
    id: 'translations',
    title: '翻译',
    items: [
      {
        id: 'entries',
        title: '翻译条目',
        description: '按语言列出界面上的每条文案：看现在显示的是哪一层，改成自己的译文，立刻生效；还原为内置',
      },
      {
        id: 'po',
        title: '导入导出 .po',
        description: '导入 .po 文件（先预览新增、覆盖、有问题的条数），导出合并后的完整目录或只导自己改过的',
      },
      {
        id: 'newLocale',
        title: '新建语言',
        description: '输入语言标签，从空白、English 或已有的语言复制一套，改完出现在界面语言里',
      },
    ],
    Page: TranslationsSettingsPage,
    wide: true,
  },
  {
    id: 'timezone',
    title: '时区',
    items: [
      {
        id: 'zone',
        title: '显示时区',
        description: '所有面板和图表显示时间用的时区，默认跟电脑一致；图表可以在自己的设置里单独选',
      },
    ],
    Page: TimeZoneSettingsPage,
  },
  {
    id: 'replay',
    title: '回放',
    items: [
      {
        id: 'cache',
        title: '历史缓存',
        description: '回放取过的交易所历史存在本机：看占用、改上限、清空历史缓存',
      },
    ],
    Page: ReplaySettingsPage,
  },
  {
    id: 'hotkeys',
    title: '快捷键',
    items: [
      {
        id: 'list',
        title: '快捷键',
        description: '按分类列出全部快捷键，能改键、清除、恢复默认；跟别的动作撞键时不保存。改过的键所有工作区共用',
      },
    ],
    Page: HotkeySettingsPage,
  },
]
