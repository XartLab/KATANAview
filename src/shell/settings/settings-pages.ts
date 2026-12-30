// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import {
  ArchiveRestore,
  Bell,
  Database,
  Globe,
  History,
  Info,
  Keyboard,
  Languages,
  Monitor,
  Network,
  Package,
  Palette,
  PanelTop,
  RefreshCw,
  Send,
  Table2,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react'
import { sourceText } from '../../i18n/names'
import { AlertSettingsPage } from '../alerts/AlertSettingsPage'
import { ChannelsSettingsPage } from '../alerts/ChannelsSettingsPage'
import { AboutSettingsPage } from './AboutSettingsPage'
import { AppearanceSettingsPage } from './AppearanceSettingsPage'
import { BackupSettingsPage } from './BackupSettingsPage'
import { DataSourcesSettingsPage } from './DataSourcesSettingsPage'
import { GeneralSettingsPage } from './GeneralSettingsPage'
import { NetworkSettingsPage } from './NetworkSettingsPage'
import { HotkeySettingsPage } from './HotkeySettingsPage'
import { MenuSettingsPage } from './MenuSettingsPage'
import { PacksSettingsPage } from './PacksSettingsPage'
import { PagesSettingsPage } from './PagesSettingsPage'
import { RefreshSettingsPage } from './RefreshSettingsPage'
import { RenderingSettingsPage } from './RenderingSettingsPage'
import { ReplaySettingsPage } from './ReplaySettingsPage'
import { TranslationsSettingsPage } from './TranslationsSettingsPage'
import { SoundSettingsPage } from './SoundSettingsPage'
import { TimeZoneSettingsPage } from './TimeZoneSettingsPage'
import type { SettingsPage } from './settings-types'
import type { SearchItem, SettingsSearchable } from './settings-search'

// 设置窗口的页表（#397、#398）：一行一页，加页只加一行（再给页组件按 id 画各项）。窗口左栏按这里的顺序列，菜单「设置 ›」的入口也按它列。
// 页按 group 分组、同组挨着排，左栏在每组第一页上方写组名（#2920）；没有内容的页不放入口（#155）。
export const SETTINGS_PAGES: readonly SettingsPage[] = [
  {
    id: 'general',
    group: msg`界面与操作`,
    title: msg`通用`,
    icon: SlidersHorizontal,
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
    id: 'appearance',
    group: msg`界面与操作`,
    title: msg`外观`,
    icon: Palette,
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
          message:
            '跟市场（默认，A 股看板红涨绿跌、其余绿涨红跌），或者选定一种；选定后所有面板和图表一起换，买卖色跟着涨跌走，错误提示的红不变',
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
    id: 'rendering',
    group: msg`界面与操作`,
    title: msg`渲染`,
    icon: Monitor,
    items: [
      {
        id: 'frameCap',
        title: msg`帧率上限`,
        description: msg({ message: '默认跟随屏幕刷新率，也可以限到 240、120 或 60', context: 'tooltip' }),
      },
      {
        id: 'gpu',
        title: msg`显卡状态`,
        description: msg({ message: '当前画图用的显卡；走软件渲染时提示', context: 'tooltip' }),
      },
      {
        id: 'textScale',
        title: msg`文字大小`,
        description: msg({ message: '界面、图表和各面板里的字一起缩放', context: 'tooltip' }),
      },
      {
        id: 'snapText',
        title: msg`文字对齐整像素`,
        description: msg({ message: '图表、市场深度和成交带的字从整像素起笔，更锐利', context: 'tooltip' }),
      },
    ],
    Page: RenderingSettingsPage,
  },
  {
    id: 'translations',
    group: msg`界面与操作`,
    title: msg`翻译`,
    icon: Languages,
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
    group: msg`界面与操作`,
    title: msg`时区`,
    icon: Globe,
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
    id: 'menu',
    group: msg`界面与操作`,
    title: msg`菜单`,
    icon: PanelTop,
    items: [
      {
        id: 'order',
        title: msg`顶栏菜单项`,
        description: msg({
          message: '顶栏上固定的面板：拖动或用键盘排序、显示或隐藏，上方实时预览顶栏；所有工作区共用',
          context: 'tooltip',
        }),
      },
      {
        id: 'badges',
        title: msg`数字徽标`,
        description: msg({
          message: '收件箱、提醒、运行中心可以在顶栏上带数字（未读、今天的监控事件），最多写到 99+，也能静音',
          context: 'tooltip',
        }),
      },
    ],
    Page: MenuSettingsPage,
  },
  {
    id: 'hotkeys',
    group: msg`界面与操作`,
    title: msg`快捷键`,
    icon: Keyboard,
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
    id: 'sound',
    group: msg`提醒与通知`,
    title: msg`声音`,
    icon: Volume2,
    items: [
      {
        id: 'master',
        title: msg`提示音`,
        description: msg({
          message: '提醒、订单和连接变化的提示音总开关，关了画面上的提示照旧',
          context: 'tooltip',
        }),
      },
      {
        id: 'set',
        title: msg`套装`,
        description: msg({
          message: '提示音用哪一套：木、金属、拇指琴、爵士夜、霓虹、经典，点一下换上并试听',
          context: 'tooltip',
        }),
      },
      { id: 'volume', title: msg`音量`, description: msg({ message: '提示音的大小', context: 'tooltip' }) },
      {
        id: 'events',
        title: msg`按事件`,
        description: msg({
          message: '提醒、订单（下单、成交、撤单、拒单等）、连接（数据源、本机服务、账户）：每个单独开关、试听、换声音',
          context: 'tooltip',
        }),
      },
      {
        id: 'voice',
        title: msg`语音播报`,
        description: msg({
          message: '价格提醒与 A 股异动用语音念出来：开关、语音、语速、音量、念哪几档、试听',
          context: 'tooltip',
        }),
      },
    ],
    Page: SoundSettingsPage,
  },
  {
    id: 'alerts',
    group: msg`提醒与通知`,
    title: msg`提醒`,
    icon: Bell,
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
    id: 'channels',
    group: msg`提醒与通知`,
    title: msg`推送渠道`,
    icon: Send,
    items: [
      {
        id: 'list',
        title: msg`通知渠道`,
        description: msg({
          message:
            '告警发到哪：飞书、企业微信、钉钉、Slack、Discord、Telegram、通用 JSON 地址或邮件（SMTP）；开着的渠道自动收到所有要处理的告警',
          context: 'tooltip',
        }),
      },
      {
        id: 'deliveries',
        title: msg`最近的推送`,
        description: msg({ message: '最近发出的推送：发到哪个渠道、成没成功、失败的原因', context: 'tooltip' }),
      },
    ],
    Page: ChannelsSettingsPage,
  },
  {
    id: 'sources',
    group: msg`数据与扩展`,
    title: msg`数据源`,
    icon: Database,
    items: [
      {
        id: 'ashare',
        title: msg`A 股数据源`,
        description: msg({
          message:
            '品种目录、日K、复权因子、实时行情、分钟K、五档盘口、财务报表各用哪个数据源；每项写现在用谁、最近一次取数成没成；选定的取不到写原因，不换源',
          context: 'tooltip',
        }),
      },
      {
        id: 'datasets',
        title: msg`数据集来源`,
        description: msg({
          message: '同一个数据集有几个来源时用哪一个：自动用第一个能取的，选定了就只用它',
          context: 'tooltip',
        }),
      },
      {
        id: 'transfer',
        title: msg`按配置接的数据源`,
        description: msg({ message: '自定义 API 的配置打包导出、导入，不含密钥', context: 'tooltip' }),
      },
    ],
    Page: DataSourcesSettingsPage,
    wide: true,
  },
  {
    id: 'replay',
    group: msg`数据与扩展`,
    title: msg`回放`,
    icon: History,
    items: [
      {
        id: 'cache',
        title: msg`本地历史数据`,
        description: msg({ message: '图表与回放取过的 K 线存在本机：看占用、清空本地历史', context: 'tooltip' }),
      },
      {
        id: 'trades',
        title: msg`逐笔成交存档`,
        description: msg({
          message: '一直录选中永续的逐笔成交：录哪些、留几天、最多占多少、补到了哪儿',
          context: 'tooltip',
        }),
      },
    ],
    Page: ReplaySettingsPage,
  },
  {
    id: 'refresh',
    group: msg`数据与扩展`,
    title: msg`行情刷新`,
    icon: RefreshCw,
    items: [
      {
        id: 'realtime',
        title: msg`实时行情`,
        description: msg({
          message: '关了不再定时取 A 股行情与分钟线，面板留着最后的值',
          context: 'tooltip',
        }),
      },
      {
        id: 'quote',
        title: msg`行情间隔`,
        description: msg({ message: '盘中多久取一次 A 股实时行情，3 到 60 秒，默认 5 秒', context: 'tooltip' }),
      },
      {
        id: 'bars',
        title: msg`分钟线间隔`,
        description: msg({ message: '盘中多久取一次 A 股分钟线，3 到 60 秒，默认 10 秒', context: 'tooltip' }),
      },
      {
        id: 'panels',
        title: msg`面板自动刷新`,
        description: msg({
          message: '屏幕、自选热榜、新闻、品种详情、涨跌列：总开关与逐个开关，关了的面板只在打开时取一次',
          context: 'tooltip',
        }),
      },
      {
        id: 'compress',
        title: msg`传输压缩`,
        description: msg({
          message: '分时与日 K 从本机服务发给页面时压缩，本机使用可以关',
          context: 'tooltip',
        }),
      },
    ],
    Page: RefreshSettingsPage,
  },
  {
    id: 'network',
    group: msg`数据与扩展`,
    title: msg`网络`,
    icon: Network,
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
    id: 'packs',
    group: msg`数据与扩展`,
    title: msg`扩展`,
    icon: Package,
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
  {
    id: 'pages',
    group: msg`数据与扩展`,
    title: msg`自建页面`,
    icon: Table2,
    items: [
      {
        id: 'pages',
        title: msg`自建页面`,
        description: msg({
          message: '用数据集的字段拼分析页，边改边预览；可启停、导出、导入',
          context: 'tooltip',
        }),
      },
    ],
    Page: PagesSettingsPage,
    // 编辑器左边是表单、右边是预览，要宽窗。
    wide: true,
  },
  {
    id: 'backup',
    group: msg`数据与扩展`,
    title: msg`导入与备份`,
    icon: ArchiveRestore,
    items: [
      {
        id: 'backup',
        title: msg`备份`,
        description: msg({
          message:
            '按类别生成一个 ZIP：工作区、偏好、自选、告警、规则、任务、数据源、扩展清单、台账；密钥默认不带，带时要设口令',
          context: 'tooltip',
        }),
      },
      {
        id: 'import',
        title: msg`导入`,
        description: msg({
          message: '收备份包、工作区、数据源配置、台账备份；先列出本次变更，同名逐项选，确认后才写',
          context: 'tooltip',
        }),
      },
      {
        id: 'history',
        title: msg`导入记录`,
        description: msg({ message: '每次导入记一批，可以整批撤回', context: 'tooltip' }),
      },
    ],
    Page: BackupSettingsPage,
  },
  {
    id: 'about',
    group: msg`数据与扩展`,
    title: msg`关于`,
    icon: Info,
    items: [
      {
        id: 'version',
        title: msg`版本`,
        description: msg({
          message: '应用的版本号与构建类型（开发或正式），可以复制下来贴进反馈',
          context: 'tooltip',
        }),
      },
      {
        id: 'service',
        title: msg`本机服务`,
        description: msg({ message: '本机服务有没有连上，和它的版本', context: 'tooltip' }),
      },
      {
        id: 'update',
        title: msg`检查更新`,
        description: msg({
          message: '查看 GitHub 上有没有新版和更新说明；只提示，不会自动下载或安装',
          context: 'tooltip',
        }),
      },
      {
        id: 'license',
        title: msg`软件许可`,
        description: msg({
          message: 'AGPL-3.0-only 许可全文、版权与源码地址',
          context: 'tooltip',
        }),
      },
      {
        id: 'notices',
        title: msg`第三方声明`,
        description: msg({
          message: '随应用分发的字体、图标和借用的开源代码，各自的出处与许可证',
          context: 'tooltip',
        }),
      },
    ],
    Page: AboutSettingsPage,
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

/** 左栏的分组：相邻且同组的页并成一组，组的顺序就是页表里第一次出现的顺序。 */
export function settingsPageGroups(pages: readonly SettingsPage[]) {
  const groups: { id: string; name: SettingsPage['group']; pages: SettingsPage[] }[] = []
  for (const page of pages) {
    const last = groups.at(-1)
    if (last && last.id === page.group.id) last.pages.push(page)
    else groups.push({ id: page.group.id ?? '', name: page.group, pages: [page] })
  }
  return groups
}
