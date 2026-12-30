// SPDX-License-Identifier: AGPL-3.0-only
// 快捷键表：全应用所有键盘命令的唯一出处（#239 第一步）。动作 ID、中文名、分类、作用范围、默认键都写在这里；
// 按键处理（match.ts 的 matchHotkey）、菜单与提示上标的键（hotkeyKeys / hotkeyText）都从这张表读，别处不再写死键。
// 键的写法照 @tanstack/hotkeys：'Mod' 在 macOS 是 ⌘、别处是 Ctrl；字母用大写，其余用 KeyboardEvent.key 的名字（'ArrowLeft'、'Escape'、'F10'）。
//
// 不在这张表里的：控件自己的方向键与回车（列表、表格选行、标签条、分隔条、输入框里的 Enter / Esc、对话框的确认与取消）。
// 它们是控件的 ARIA 操作约定，不是用户会去改的命令（ATAS 的 Hot keys 里也没有）。
// 图表"直接打字开品种搜索"（字母开头）和"直接敲数字开改周期小框"（数字或逗号开头）是兜底，不是一个键，也不在表里。
//
// 动作的名字在文案目录里（#1505，规格 #1460）：显式 id `hotkey.<动作 id>.name`，中文是源文，英文在 en.po。
// 表里存名字的文案（title），name 是现读当前界面语言的 getter。
//
// 依赖：本目录是最底层（跟 styles、logging 并列），不依赖应用里的其他目录；翻译只用 Lingui 的全局实例，不经 src/i18n。
import { i18n } from '@lingui/core'

/** 分类：设置窗口里分组的依据，顺序即显示顺序。分类名照 ATAS X 的 Hot keys，实际有的才列（出处待在 ATAS X 里核对，#239）。 */
export const HOTKEY_CATEGORIES = {
  get global() {
    return i18n._({ id: 'hotkey.category.global', message: '全局' })
  },
  get chart() {
    return i18n._({ id: 'hotkey.category.chart', message: '图表' })
  },
  get trading() {
    return i18n._({ id: 'hotkey.category.trading', message: '交易' })
  },
  get drawing() {
    return i18n._({ id: 'hotkey.category.drawing', message: '绘图' })
  },
  get screenshot() {
    return i18n._({ id: 'hotkey.category.screenshot', message: '截图' })
  },
  get watchlist() {
    return i18n._({ id: 'hotkey.category.watchlist', message: '自选' })
  },
  get tape() {
    return i18n._({ id: 'hotkey.category.tape', message: '磁带' })
  },
  get dom() {
    return i18n._({ id: 'hotkey.category.dom', message: '市场深度' })
  },
  get heatmap() {
    return i18n._({ id: 'hotkey.category.heatmap', message: '热力图' })
  },
  get table() {
    return i18n._({ id: 'hotkey.category.table', message: '表格' })
  },
  get agent() {
    return i18n._({ id: 'hotkey.category.agent', message: 'Agent' })
  },
  get request() {
    return i18n._({ id: 'hotkey.category.request', message: 'Agent 提问卡' })
  },
  get preview() {
    return i18n._({ id: 'hotkey.category.preview', message: '个股预览' })
  },
} as const
export type HotkeyCategory = keyof typeof HOTKEY_CATEGORIES

/** 作用范围：哪里按这个键才算数。global 是整个窗口；其余是对应那一类面板获得焦点时。 */
export const HOTKEY_SCOPES = {
  get global() {
    return i18n._({ id: 'hotkey.scope.global', message: '全局' })
  },
  /** 当前聚焦的面板（图表、表格、日志各自取自己选中的东西）；焦点在文字输入框里时不算（不打断打字）。 */
  get panel() {
    return i18n._({ id: 'hotkey.scope.panel', message: '当前聚焦的面板' })
  },
  get chart() {
    return i18n._({ id: 'hotkey.scope.chart', message: '图表面板' })
  },
  get table() {
    return i18n._({ id: 'hotkey.scope.table', message: '表格面板' })
  },
  get watchlist() {
    return i18n._({ id: 'hotkey.scope.watchlist', message: '自选面板' })
  },
  get tape() {
    return i18n._({ id: 'hotkey.scope.tape', message: '磁带面板' })
  },
  get dom() {
    return i18n._({ id: 'hotkey.scope.dom', message: '市场深度面板' })
  },
  get heatmap() {
    return i18n._({ id: 'hotkey.scope.heatmap', message: '热力图面板' })
  },
  get request() {
    return i18n._({ id: 'hotkey.scope.request', message: 'Agent 提问卡' })
  },
  /** 个股预览的浮层开着、焦点在它里面（#2985）；浮层里的按钮、输入框照常收自己的回车。 */
  get preview() {
    return i18n._({ id: 'hotkey.scope.preview', message: '个股预览浮层' })
  },
  /** 焦点在格子里的某个面板标签上（格子底部的标签条）。 */
  get paneTabs() {
    return i18n._({ id: 'hotkey.scope.paneTabs', message: '格子里的面板标签' })
  },
  /** 焦点不在图表里（别的面板、格子标签、标签栏、空白处，#2278）；文字输入框、菜单、对话框里不算。 */
  get workspace() {
    return i18n._({ id: 'hotkey.scope.workspace', message: '工作区（焦点不在图表里）' })
  },
} as const
export type HotkeyScope = keyof typeof HOTKEY_SCOPES

/** 表里写的一条：name 由 HOTKEYS 补上。 */
type HotkeyEntry = {
  /** 动作 ID：`<范围或模块>.<动作>`，稳定，将来个人偏好里按它存改过的键。 */
  readonly id: string
  /** 名字的文案，现读当前界面语言；显式 id hotkey.<动作 id>.name。 */
  readonly title: () => string
  readonly category: HotkeyCategory
  readonly scope: HotkeyScope
  /** 默认键；第一个是菜单与提示上标的，其余是同一动作的别名。空数组 = 没有默认键。 */
  readonly keys: readonly string[]
}

export type HotkeyDef = HotkeyEntry & {
  /** 当前界面语言的名字（现读，切语言跟着变；不要展开复制本对象，展开会把它定死）。 */
  readonly name: string
}

const WORKSPACE_DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const
/**
 * Alt+数字 1–9、0 对应第 1–10 个收藏周期。裸数字键让给「改周期」小框（图上第一个键是数字时打开，照 TradingView 的 Change Interval，
 * 2026-10-15 读自图表库文档 Featuresets 的 show_interval_dialog_on_key_press；用户 2026-10-15 在 #225 里定的）。
 * 想把收藏改回裸数字，在快捷键设置里重绑：表里命中的先执行，小框只在表没命中时兜底。
 */
const FAVORITE_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as const

// Agent 提问卡（#1071）：卡本身有焦点（不在它的输入框里）时，字母选第几个选项、回车回答选中的那个。
// 选项最多 8 个键（A–H），多出来的选项只能点。照 Kobra 的 question-card 的 A/B/C 键位（kobra.systems/components/question-card，2026-10-26 实测）。
const REQUEST_CHOICES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const

// 数字和字母族的名字：Lingui 的显式 id 要写成字面量，逐条列出。
const WORKSPACE_SWITCH = {
  1: () => i18n._({ id: 'hotkey.workspace.switch.1.name', message: '切到第 1 个工作区' }),
  2: () => i18n._({ id: 'hotkey.workspace.switch.2.name', message: '切到第 2 个工作区' }),
  3: () => i18n._({ id: 'hotkey.workspace.switch.3.name', message: '切到第 3 个工作区' }),
  4: () => i18n._({ id: 'hotkey.workspace.switch.4.name', message: '切到第 4 个工作区' }),
  5: () => i18n._({ id: 'hotkey.workspace.switch.5.name', message: '切到第 5 个工作区' }),
  6: () => i18n._({ id: 'hotkey.workspace.switch.6.name', message: '切到第 6 个工作区' }),
  7: () => i18n._({ id: 'hotkey.workspace.switch.7.name', message: '切到第 7 个工作区' }),
  8: () => i18n._({ id: 'hotkey.workspace.switch.8.name', message: '切到第 8 个工作区' }),
  9: () => i18n._({ id: 'hotkey.workspace.switch.9.name', message: '切到第 9 个工作区' }),
} as const
const CHART_FAVORITE = {
  '1': () => i18n._({ id: 'hotkey.chart.favorite.1.name', message: '切到第 1 个收藏周期' }),
  '2': () => i18n._({ id: 'hotkey.chart.favorite.2.name', message: '切到第 2 个收藏周期' }),
  '3': () => i18n._({ id: 'hotkey.chart.favorite.3.name', message: '切到第 3 个收藏周期' }),
  '4': () => i18n._({ id: 'hotkey.chart.favorite.4.name', message: '切到第 4 个收藏周期' }),
  '5': () => i18n._({ id: 'hotkey.chart.favorite.5.name', message: '切到第 5 个收藏周期' }),
  '6': () => i18n._({ id: 'hotkey.chart.favorite.6.name', message: '切到第 6 个收藏周期' }),
  '7': () => i18n._({ id: 'hotkey.chart.favorite.7.name', message: '切到第 7 个收藏周期' }),
  '8': () => i18n._({ id: 'hotkey.chart.favorite.8.name', message: '切到第 8 个收藏周期' }),
  '9': () => i18n._({ id: 'hotkey.chart.favorite.9.name', message: '切到第 9 个收藏周期' }),
  '0': () => i18n._({ id: 'hotkey.chart.favorite.0.name', message: '切到第 10 个收藏周期' }),
} as const
const REQUEST_CHOOSE = [
  () => i18n._({ id: 'hotkey.request.choose.1.name', message: '选第 1 个选项' }),
  () => i18n._({ id: 'hotkey.request.choose.2.name', message: '选第 2 个选项' }),
  () => i18n._({ id: 'hotkey.request.choose.3.name', message: '选第 3 个选项' }),
  () => i18n._({ id: 'hotkey.request.choose.4.name', message: '选第 4 个选项' }),
  () => i18n._({ id: 'hotkey.request.choose.5.name', message: '选第 5 个选项' }),
  () => i18n._({ id: 'hotkey.request.choose.6.name', message: '选第 6 个选项' }),
  () => i18n._({ id: 'hotkey.request.choose.7.name', message: '选第 7 个选项' }),
  () => i18n._({ id: 'hotkey.request.choose.8.name', message: '选第 8 个选项' }),
] as const

const ENTRIES = [
  // 全局
  ...WORKSPACE_DIGITS.map(
    (n) =>
      ({
        id: `workspace.switch.${n}`,
        title: WORKSPACE_SWITCH[n],
        category: 'global',
        scope: 'global',
        keys: [`Mod+${n}`],
      }) as const,
  ),
  {
    id: 'workspace.next',
    title: () => i18n._({ id: 'hotkey.workspace.next.name', message: '下一个工作区' }),
    category: 'global',
    scope: 'global',
    keys: ['Ctrl+Tab'],
  },
  {
    id: 'workspace.previous',
    title: () => i18n._({ id: 'hotkey.workspace.previous.name', message: '上一个工作区' }),
    category: 'global',
    scope: 'global',
    keys: ['Ctrl+Shift+Tab'],
  },
  // 最大化 / 还原当前格子（#2295，KatanaUI#107 差距表第 6 项）：照 TradingView 的 Toggle maximize chart（Windows / Linux 上 Alt + Enter，
  // macOS 上 ⌥ + Return；2026-11-23 读自 Charting Library 文档 Keyboard shortcuts 页
  // https://www.tradingview.com/charting-library-docs/latest/configuration/Shortcuts ，标的是 Trading Platform 才有）。
  // 不用 Blender 的 Ctrl+Space：Windows 中文输入法与 macOS 默认拿它切输入法，浏览器多半收不到（PR #2298 审查）。
  // 文字输入框里、输入法组字时、菜单与对话框里不触发（App 的监听里判断）。
  {
    id: 'workspace.maximizePane',
    title: () => i18n._({ id: 'hotkey.workspace.maximizePane.name', message: '最大化 / 还原当前格子' }),
    category: 'global',
    scope: 'global',
    keys: ['Alt+Enter'],
  },
  // 命令搜索（#697）：照 TradingView 的 Quick Search（Ctrl / ⌘ + K，2026-10-26 读自帮助中心 support/solutions/43000659671）。
  {
    id: 'quickSearch.open',
    title: () => i18n._({ id: 'hotkey.quickSearch.open.name', message: '命令搜索' }),
    category: 'global',
    scope: 'global',
    keys: ['Mod+K'],
  },
  // 工作区快捷菜单（#726）：开在标签栏「+」处，新工作区 · 最近 · 收藏 · 工作区管理…。OpenMarket 用 Shift+T，在我们这里是「图型：空心蜡烛」（跟 TradingView 一致），不让，用裸 `.`（表里没人占）。
  // 焦点在文字输入框、菜单或对话框里时不触发（App 的监听里判断），不打断打字。
  {
    id: 'workspace.menu',
    title: () => i18n._({ id: 'hotkey.workspace.menu.name', message: '工作区快捷菜单' }),
    category: 'global',
    scope: 'global',
    keys: ['.'],
  },
  // 品种资料（#2235）：照通达信的 F10 个股资料。裸 F10 在表里没人占（Shift+F10 是自选与表格的行菜单，修饰键不同，互不抢）；
  // 浏览器里 F10 没有页面级的默认动作（Windows 上 Firefox 用它切菜单栏，我们拦下来）。焦点在对话框、菜单里时不触发（App 的监听里判断）。
  {
    id: 'symbol.details',
    title: () => i18n._({ id: 'hotkey.symbol.details.name', message: '品种资料（F10）' }),
    category: 'global',
    scope: 'global',
    keys: ['F10'],
  },
  // 打开「设置 › 快捷键」页（#698）：照 TradingView 的 Ctrl+/ 打开 Keyboard shortcuts，但不另做列表窗，直接落在我们已有的快捷键页（可搜、可改键）。
  // 图上的裸 `/`（chart.indicators）不带修饰键，两者按键事件不同，互不抢。
  {
    id: 'app.shortcuts',
    title: () => i18n._({ id: 'hotkey.app.shortcuts.name', message: '快捷键列表' }),
    category: 'global',
    scope: 'global',
    keys: ['Mod+/'],
  },
  // 工作区教程（#2290）：卡片开着时在卡片和工作区之间切焦点。F6 照 WAI-ARIA 早年 Dialog (Non-Modal) 模式的进出键
  // （w3.org/WAI/ARIA/track/issues/478，2026-11-23 读；那里也记着它跟浏览器在地址栏与页面之间轮转的 F6 撞），所以只在卡片开着时拦，别的时候照旧归浏览器。
  {
    id: 'workspaceTour.focus',
    title: () => i18n._({ id: 'hotkey.workspaceTour.focus.name', message: '工作区教程：进出卡片' }),
    category: 'global',
    scope: 'global',
    keys: ['F6'],
  },

  // 布局的撤销、重做（#2278）：跟图表的撤销同一组键，按焦点分：焦点在图表里走图表的历史（chart.undo），在别处走工作区布局的历史。
  {
    id: 'workspace.undoLayout',
    title: () => i18n._({ id: 'hotkey.workspace.undoLayout.name', message: '撤销布局' }),
    category: 'global',
    scope: 'workspace',
    keys: ['Mod+Z'],
  },
  {
    id: 'workspace.redoLayout',
    title: () => i18n._({ id: 'hotkey.workspace.redoLayout.name', message: '重做布局' }),
    category: 'global',
    scope: 'workspace',
    keys: ['Mod+Y', 'Mod+Shift+Z'],
  },

  // 问 Agent（#786）：把当前聚焦的面板里选中的东西（图表十字光标下那根、表格选中的行、日志选中的行）写成一段话放进 Agent 对话的输入框，不自动发送。
  // 照 Cursor 的 Add to chat（Ctrl+L）、VS Code Copilot 的 Ask：选中一段，一个快捷键或右键就带进对话。Ctrl+I 是用户 2026-10-27 在 #786 里定的。
  {
    id: 'agent.ask',
    title: () => i18n._({ id: 'hotkey.agent.ask.name', message: '问 Agent' }),
    category: 'agent',
    scope: 'panel',
    keys: ['Mod+I'],
  },

  // 呼出 Agent 会话（#2378，TSP H01）：不管焦点在哪（含文字输入框里，带修饰键的组合不是打字）都打开或聚焦会话面板，没连 Agent 就打开「连接」里的 Agent 一栏。
  // 不做悬浮球（用户定）。TSP 用 ⌘K / Ctrl+K 呼出，在我们这里是命令搜索（#697），所以另选 Mod+J：表里没人占，也不是编辑类的键。
  // 跟 VS Code 与 Cursor 里 Ctrl/Cmd+J 开关底部面板的习惯一致（2026-11-27 凭已知用法写，没逐页核对，待核对）。
  // 待核对：网页版在真浏览器里，Ctrl+J（下载列表）会不会被浏览器先拿走；测试用的无界面浏览器没有浏览器自己的快捷键，验不了。桌面壳里没有这条。
  // 跟「问 Agent」（Mod+I，带着选中的东西进输入框、焦点在输入框里不触发）是两件事。
  {
    id: 'agent.open',
    title: () => i18n._({ id: 'hotkey.agent.open.name', message: '打开 Agent 会话' }),
    category: 'agent',
    scope: 'global',
    keys: ['Mod+J'],
  },

  // 图表：视图
  // 撤销、重做（#696，照 TradingView 的 Ctrl+Z / Ctrl+Y；Ctrl+Shift+Z 是很多编辑器的重做，一并认）
  {
    id: 'chart.undo',
    title: () => i18n._({ id: 'hotkey.chart.undo.name', message: '撤销' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Mod+Z'],
  },
  {
    id: 'chart.redo',
    title: () => i18n._({ id: 'hotkey.chart.redo.name', message: '重做' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Mod+Y', 'Mod+Shift+Z'],
  },
  {
    id: 'chart.scrollLeft',
    title: () => i18n._({ id: 'hotkey.chart.scrollLeft.name', message: '向左滚动 1 根' }),
    category: 'chart',
    scope: 'chart',
    keys: ['ArrowLeft'],
  },
  {
    id: 'chart.scrollRight',
    title: () => i18n._({ id: 'hotkey.chart.scrollRight.name', message: '向右滚动 1 根' }),
    category: 'chart',
    scope: 'chart',
    keys: ['ArrowRight'],
  },
  {
    id: 'chart.scrollLeftFar',
    title: () => i18n._({ id: 'hotkey.chart.scrollLeftFar.name', message: '向左滚动 10 根' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+ArrowLeft'],
  },
  {
    id: 'chart.scrollRightFar',
    title: () => i18n._({ id: 'hotkey.chart.scrollRightFar.name', message: '向右滚动 10 根' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+ArrowRight'],
  },
  {
    id: 'chart.scrollToRealtime',
    title: () => i18n._({ id: 'hotkey.chart.scrollToRealtime.name', message: '回到最新一根' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+Shift+ArrowRight'],
  },
  // 读数模式（#474）：绘图区聚焦时 Enter 进入，←/→ 逐根移十字线并读出，Esc 退出（Esc 是下面的 chart.cancelTool）。
  // 模式外 PageUp / PageDown 翻一屏（ATAS X 的 Navigation，#835），Home / End 不拦；模式内 ←/→ 是上面的 chart.scrollLeft / scrollRight 改成逐根读。
  {
    id: 'chart.readout.toggle',
    title: () => i18n._({ id: 'hotkey.chart.readout.toggle.name', message: '读数模式：进入 / 退出' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Enter'],
  },
  {
    id: 'chart.readout.first',
    title: () => i18n._({ id: 'hotkey.chart.readout.first.name', message: '读数模式：第一根可见' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Home'],
  },
  {
    id: 'chart.readout.last',
    title: () => i18n._({ id: 'hotkey.chart.readout.last.name', message: '读数模式：最新一根' }),
    category: 'chart',
    scope: 'chart',
    keys: ['End'],
  },
  {
    id: 'chart.readout.back10',
    title: () => i18n._({ id: 'hotkey.chart.readout.back10.name', message: '向左翻一屏（读数模式里是向左 10 根）' }),
    category: 'chart',
    scope: 'chart',
    keys: ['PageUp'],
  },
  {
    id: 'chart.readout.forward10',
    title: () => i18n._({ id: 'hotkey.chart.readout.forward10.name', message: '向右翻一屏（读数模式里是向右 10 根）' }),
    category: 'chart',
    scope: 'chart',
    keys: ['PageDown'],
  },
  {
    id: 'chart.zoomIn',
    title: () => i18n._({ id: 'hotkey.chart.zoomIn.name', message: '放大' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Mod+ArrowUp'],
  },
  {
    id: 'chart.zoomOut',
    title: () => i18n._({ id: 'hotkey.chart.zoomOut.name', message: '缩小' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Mod+ArrowDown'],
  },
  {
    id: 'chart.resetView',
    title: () => i18n._({ id: 'hotkey.chart.resetView.name', message: '重置图表视图' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+R'],
  },
  // 重置时间坐标：照 TradingView 时间轴右键菜单里的 Reset time scale（Ctrl + Alt + Q；#294 那条实测评论，2026-10-15）。
  {
    id: 'chart.resetTimeScale',
    title: () => i18n._({ id: 'hotkey.chart.resetTimeScale.name', message: '重置时间坐标' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Mod+Alt+Q'],
  },
  // 图上交易（#1732 F8）：照 ATAS Trading with Hotkeys 的默认键 Close Position = Q、Reverse = R、Cancel all = E、Cancel limit = Z、
  // Cancel stop = X（help.atas.net trading-with-hotkeys，2026-10-17 读，#349 定照 ATAS 默认、可改）。只在这张图在回放交易里时拦；
  // 不在时这几个字母照旧开品种搜索。平仓、反手走和按钮同一个确认（没超过确认门槛直接发）。
  {
    id: 'chart.trade.stopLoss',
    title: () => i18n._({ id: 'hotkey.chart.trade.stopLoss.name', message: '设止损' }),
    category: 'trading',
    scope: 'chart',
    keys: ['F'],
  },
  {
    id: 'chart.trade.takeProfit',
    title: () => i18n._({ id: 'hotkey.chart.trade.takeProfit.name', message: '设止盈' }),
    category: 'trading',
    scope: 'chart',
    keys: ['J'],
  },
  {
    id: 'chart.trade.breakeven',
    title: () => i18n._({ id: 'hotkey.chart.trade.breakeven.name', message: '设保本' }),
    category: 'trading',
    scope: 'chart',
    keys: ['H'],
  },
  {
    id: 'chart.trade.close',
    title: () => i18n._({ id: 'hotkey.chart.trade.close.name', message: '平仓' }),
    category: 'trading',
    scope: 'chart',
    keys: ['Q'],
  },
  {
    id: 'chart.trade.reverse',
    title: () => i18n._({ id: 'hotkey.chart.trade.reverse.name', message: '反手' }),
    category: 'trading',
    scope: 'chart',
    keys: ['R'],
  },
  {
    id: 'chart.trade.cancelAll',
    title: () => i18n._({ id: 'hotkey.chart.trade.cancelAll.name', message: '撤全部挂单' }),
    category: 'trading',
    scope: 'chart',
    keys: ['E'],
  },
  {
    id: 'chart.trade.cancelLimits',
    title: () => i18n._({ id: 'hotkey.chart.trade.cancelLimits.name', message: '撤全部限价单' }),
    category: 'trading',
    scope: 'chart',
    keys: ['Z'],
  },
  {
    id: 'chart.trade.cancelStops',
    title: () => i18n._({ id: 'hotkey.chart.trade.cancelStops.name', message: '撤全部止损单' }),
    category: 'trading',
    scope: 'chart',
    keys: ['X'],
  },
  {
    id: 'chart.goToDate',
    title: () => i18n._({ id: 'hotkey.chart.goToDate.name', message: '转到日期' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+G'],
  },
  // 多图之间切当前图（#706）：照 TradingView「Shift+Tab 切到上一张图」（博客 faster-and-more-convenient-hotkeys-for-working-with-charts-20914，
  // 2020-09-23 发，2026-10-26 读）；Tab 切到下一张是对称补上的（TradingView 的 Tab 待核对）。只在焦点就在绘图区上、而且那个方向还有图时才拦
  // （工作区画布里判断，WorkspaceCanvas.tsx），到头了或焦点在图里的按钮上，Tab 照常走浏览器的焦点顺序，不困住键盘（WCAG 2.1.2）。
  {
    id: 'chart.nextChart',
    title: () => i18n._({ id: 'hotkey.chart.nextChart.name', message: '切到下一张图' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Tab'],
  },
  {
    id: 'chart.previousChart',
    title: () => i18n._({ id: 'hotkey.chart.previousChart.name', message: '切到上一张图' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+Tab'],
  },
  // 回放（照 TradingView 的 Bar Replay，2026-10-11 读自帮助中心 support/solutions/43000712747）：回放开着时才拦这两个键。
  {
    id: 'chart.replayPlay',
    title: () => i18n._({ id: 'hotkey.chart.replayPlay.name', message: '回放：播放 / 暂停' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+ArrowDown'],
  },
  {
    id: 'chart.replayStep',
    title: () => i18n._({ id: 'hotkey.chart.replayStep.name', message: '回放：前进一根' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+ArrowRight'],
  },
  ...FAVORITE_DIGITS.map(
    (digit) =>
      ({
        id: `chart.favorite.${digit}`,
        title: CHART_FAVORITE[digit],
        category: 'chart',
        scope: 'chart',
        keys: [`Alt+${digit}`],
      }) as const,
  ),

  // 图表：价格轴、图层、对话框
  {
    id: 'chart.priceScalePercent',
    title: () => i18n._({ id: 'hotkey.chart.priceScalePercent.name', message: '价格轴：百分比' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+P'],
  },
  {
    id: 'chart.priceScaleLog',
    title: () => i18n._({ id: 'hotkey.chart.priceScaleLog.name', message: '价格轴：对数' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+L'],
  },
  {
    id: 'chart.invertScale',
    title: () => i18n._({ id: 'hotkey.chart.invertScale.name', message: '价格轴：反转' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+I'],
  },
  {
    id: 'chart.addAlert',
    title: () => i18n._({ id: 'hotkey.chart.addAlert.name', message: '在现价添加提醒' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+A'],
  },
  {
    id: 'chart.heatmapLayer',
    title: () => i18n._({ id: 'hotkey.chart.heatmapLayer.name', message: '订单簿热力' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+Shift+H'],
  },
  {
    id: 'chart.hideAll',
    title: () => i18n._({ id: 'hotkey.chart.hideAll.name', message: '隐藏全部绘图和指标' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Mod+Alt+H'],
  },
  {
    id: 'chart.objects',
    title: () => i18n._({ id: 'hotkey.chart.objects.name', message: '对象树' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+Shift+O'],
  },
  {
    id: 'chart.indicators',
    title: () => i18n._({ id: 'hotkey.chart.indicators.name', message: '添加指标' }),
    category: 'chart',
    scope: 'chart',
    keys: ['/'],
  },
  {
    id: 'chart.settings',
    title: () => i18n._({ id: 'hotkey.chart.settings.name', message: '图表设置' }),
    category: 'chart',
    scope: 'chart',
    keys: ['?'],
  },

  // 图表：图型（照 ATAS X 图表右键菜单的 Mode 子菜单）
  {
    id: 'chart.type.candles',
    title: () => i18n._({ id: 'hotkey.chart.type.candles.name', message: '图型：蜡烛' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+C'],
  },
  {
    id: 'chart.type.footprint',
    title: () => i18n._({ id: 'hotkey.chart.type.footprint.name', message: '图型：足迹图' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+K'],
  },
  {
    id: 'chart.type.hollow',
    title: () => i18n._({ id: 'hotkey.chart.type.hollow.name', message: '图型：空心蜡烛' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+T'],
  },
  {
    id: 'chart.type.line',
    title: () => i18n._({ id: 'hotkey.chart.type.line.name', message: '图型：线' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+L'],
  },
  {
    id: 'chart.type.bars',
    title: () => i18n._({ id: 'hotkey.chart.type.bars.name', message: '图型：美国线' }),
    category: 'chart',
    scope: 'chart',
    // ATAS X 是 Shift+B；2026-12-18 用户要图上 Shift+B 市价买（照 TradingView 新版），美国线让到 Shift+O（OHLC）
    keys: ['Shift+O'],
  },
  {
    id: 'chart.type.hidden',
    title: () => i18n._({ id: 'hotkey.chart.type.hidden.name', message: '图型：隐藏' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+H'],
  },
  {
    id: 'chart.type.area',
    title: () => i18n._({ id: 'hotkey.chart.type.area.name', message: '图型：面积' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+M'],
  },
  // 图表：左上角的快捷买卖（照 TradingView 新版，2026-12-18 用户截图：悬停 BUY 写「Buy Market | Shift B」）
  {
    id: 'chart.trade.buy',
    title: () => i18n._({ id: 'hotkey.chart.trade.buy.name', message: '市价买' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+B'],
  },
  {
    id: 'chart.trade.sell',
    title: () => i18n._({ id: 'hotkey.chart.trade.sell.name', message: '市价卖' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Shift+S'],
  },
  // 图表：Footprint 内容与显示方式
  {
    id: 'chart.footprint.volume',
    title: () => i18n._({ id: 'hotkey.chart.footprint.volume.name', message: '足迹内容：成交量' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+V'],
  },
  {
    id: 'chart.footprint.trades',
    title: () => i18n._({ id: 'hotkey.chart.footprint.trades.name', message: '足迹内容：成交笔数' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+T'],
  },
  {
    id: 'chart.footprint.bidAsk',
    title: () => i18n._({ id: 'hotkey.chart.footprint.bidAsk.name', message: '足迹内容：Bid × Ask' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+B'],
  },
  {
    id: 'chart.footprint.deltaProfile',
    title: () => i18n._({ id: 'hotkey.chart.footprint.deltaProfile.name', message: '足迹显示：Delta 分布' }),
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+D'],
  },

  // 绘图（沿用 TradingView 的 Alt 组合；id 的最后一段是绘图工具的 id）
  {
    id: 'chart.draw.horizontal-line',
    title: () => i18n._({ id: 'hotkey.chart.draw.horizontal-line.name', message: '水平线' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Alt+H'],
  },
  {
    id: 'chart.draw.horizontal-ray',
    title: () => i18n._({ id: 'hotkey.chart.draw.horizontal-ray.name', message: '水平射线' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Alt+J'],
  },
  {
    id: 'chart.draw.cross-line',
    title: () => i18n._({ id: 'hotkey.chart.draw.cross-line.name', message: '十字线' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Alt+C'],
  },
  {
    id: 'chart.draw.fib-retracement',
    title: () => i18n._({ id: 'hotkey.chart.draw.fib-retracement.name', message: '斐波那契回撤' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Alt+F'],
  },
  {
    id: 'chart.draw.anchored-vwap',
    title: () => i18n._({ id: 'hotkey.chart.draw.anchored-vwap.name', message: '锚定 VWAP' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Alt+W'],
  },
  {
    id: 'chart.draw.rectangle',
    title: () => i18n._({ id: 'hotkey.chart.draw.rectangle.name', message: '矩形' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Alt+Shift+R'],
  },
  {
    id: 'chart.cancelTool',
    title: () => i18n._({ id: 'hotkey.chart.cancelTool.name', message: '取消绘图工具、选中、读数模式或聚焦的交易' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Escape'],
  },
  // 复制、粘贴、克隆选中的绘图：Ctrl+C / Ctrl+V 照 OpenTrader；Ctrl+D 是 OpenTrader 没有的（它只有右键「克隆」与 Ctrl 拖动），这里补上。
  // 都只在图上有选中的绘图（粘贴是剪贴板里有绘图）时才拦，否则留给浏览器（复制文字、粘贴进输入框、加书签）。
  {
    id: 'chart.copyDrawing',
    title: () => i18n._({ id: 'hotkey.chart.copyDrawing.name', message: '复制选中的绘图' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Mod+C'],
  },
  {
    id: 'chart.pasteDrawing',
    title: () => i18n._({ id: 'hotkey.chart.pasteDrawing.name', message: '粘贴绘图' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Mod+V'],
  },
  {
    id: 'chart.cloneDrawing',
    title: () => i18n._({ id: 'hotkey.chart.cloneDrawing.name', message: '克隆选中的绘图' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Mod+D'],
  },
  {
    id: 'chart.deleteDrawing',
    title: () => i18n._({ id: 'hotkey.chart.deleteDrawing.name', message: '删除选中的绘图' }),
    category: 'drawing',
    scope: 'chart',
    keys: ['Delete', 'Backspace'],
  },

  // 截图
  {
    id: 'chart.screenshot',
    title: () => i18n._({ id: 'hotkey.chart.screenshot.name', message: '图表截图' }),
    category: 'screenshot',
    scope: 'chart',
    keys: ['Mod+Shift+S'],
  },

  // 格子里的面板标签（#1928）：照组件库 WorkspaceTabs 的 Alt+← / Alt+→ 挪一位（WAI-ARIA APG 的 Tabs 没有这一条，重排是它之外的约定）。
  {
    id: 'paneTabs.moveLeft',
    title: () => i18n._({ id: 'hotkey.paneTabs.moveLeft.name', message: '当前标签左移一位' }),
    category: 'global',
    scope: 'paneTabs',
    keys: ['Alt+ArrowLeft'],
  },
  {
    id: 'paneTabs.moveRight',
    title: () => i18n._({ id: 'hotkey.paneTabs.moveRight.name', message: '当前标签右移一位' }),
    category: 'global',
    scope: 'paneTabs',
    keys: ['Alt+ArrowRight'],
  },

  // 自选
  {
    id: 'watchlist.remove',
    title: () => i18n._({ id: 'hotkey.watchlist.remove.name', message: '从列表移除所选' }),
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Delete', 'Backspace'],
  },
  {
    id: 'watchlist.contextMenu',
    title: () => i18n._({ id: 'hotkey.watchlist.contextMenu.name', message: '打开行菜单' }),
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Shift+F10', 'ContextMenu'],
  },
  // 手动排顺序（#704）：照 OpenMarket 自选的 Alt+Up / Alt+Down 与 WAI-ARIA APG 的 Rearrangeable Listbox（2026-10-26 读）。
  {
    id: 'watchlist.moveUp',
    title: () => i18n._({ id: 'hotkey.watchlist.moveUp.name', message: '所选上移一行' }),
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Alt+ArrowUp'],
  },
  {
    id: 'watchlist.moveDown',
    title: () => i18n._({ id: 'hotkey.watchlist.moveDown.name', message: '所选下移一行' }),
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Alt+ArrowDown'],
  },
  // 财务列的出处：键盘所在的那一行打开财务格的悬停卡（报告期、公告日、口径），开着时 ← → 换列、Esc 关。I 取 info 的首字母，自选里没有别的裸字母键。
  {
    id: 'watchlist.finInfo',
    title: () => i18n._({ id: 'hotkey.watchlist.finInfo.name', message: '看财务格的出处' }),
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['I'],
  },
  {
    // 照 macOS 访达的「快速查看」：选中一行按空格看一眼，再按 Esc 回来（#2985）。
    id: 'watchlist.preview',
    title: () => i18n._({ id: 'hotkey.watchlist.preview.name', message: '预览所在行的个股' }),
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Space'],
  },

  // 磁带（智能磁带、Bid/Ask Tape）
  {
    id: 'tape.clear',
    title: () => i18n._({ id: 'hotkey.tape.clear.name', message: '清空成交' }),
    category: 'tape',
    scope: 'tape',
    keys: ['Mod+R'],
  },

  // 市场深度（照 ATAS X Smart DOM 的 Hot keys 动作，2026-10-22 读自其知识库；默认键只有 Ctrl/Cmd+A 是 ATAS 写明的，其余待在 ATAS X 里核对）
  {
    id: 'dom.center',
    title: () => i18n._({ id: 'hotkey.dom.center.name', message: '回到中间' }),
    category: 'dom',
    scope: 'dom',
    keys: ['C'],
  },
  {
    id: 'dom.centerAll',
    title: () => i18n._({ id: 'hotkey.dom.centerAll.name', message: '全部市场深度回到中间' }),
    category: 'dom',
    scope: 'dom',
    keys: ['Shift+C'],
  },
  {
    id: 'dom.clearTrades',
    title: () => i18n._({ id: 'hotkey.dom.clearTrades.name', message: '清空主动买卖' }),
    category: 'dom',
    scope: 'dom',
    keys: ['Mod+R'],
  },
  {
    id: 'dom.clearChanges',
    title: () => i18n._({ id: 'hotkey.dom.clearChanges.name', message: '清空挂单增减' }),
    category: 'dom',
    scope: 'dom',
    keys: ['Mod+Shift+R'],
  },
  // ATAS 直方轮廓 R 恢复、Reset Volume Profile 热键（[KB-cols]、[KB-hotkeys]，见 docs/parity/atas-x.md）；
  // ATAS 的 X 清空在这里是 Mod+R（dom.clearTrades），重置不撞面板里已有的键取 Alt+R。
  {
    id: 'dom.restoreTrades',
    title: () => i18n._({ id: 'hotkey.dom.restoreTrades.name', message: '恢复主动买卖' }),
    category: 'dom',
    scope: 'dom',
    keys: ['R'],
  },
  {
    id: 'dom.resetProfile',
    title: () => i18n._({ id: 'hotkey.dom.resetProfile.name', message: '重置轮廓' }),
    category: 'dom',
    scope: 'dom',
    keys: ['Alt+R'],
  },
  {
    id: 'dom.autoScale',
    title: () => i18n._({ id: 'hotkey.dom.autoScale.name', message: '价位合并：自动' }),
    category: 'dom',
    scope: 'dom',
    keys: ['Mod+A'],
  },
  {
    id: 'dom.scaleUp',
    title: () => i18n._({ id: 'hotkey.dom.scaleUp.name', message: '价位合并：加大一档' }),
    category: 'dom',
    scope: 'dom',
    keys: ['='],
  },
  {
    id: 'dom.scaleDown',
    title: () => i18n._({ id: 'hotkey.dom.scaleDown.name', message: '价位合并：减小一档' }),
    category: 'dom',
    scope: 'dom',
    keys: ['-'],
  },

  // 热力图（照 ATAS 8.0.15 热力图的热键区：开关热力、开关买一卖一）
  {
    id: 'heatmap.toggleHeatmap',
    title: () => i18n._({ id: 'hotkey.heatmap.toggleHeatmap.name', message: '显示 / 隐藏热力' }),
    category: 'heatmap',
    scope: 'heatmap',
    keys: ['Alt+H'],
  },
  {
    id: 'heatmap.toggleBestPrices',
    title: () => i18n._({ id: 'hotkey.heatmap.toggleBestPrices.name', message: '显示 / 隐藏买一卖一' }),
    category: 'heatmap',
    scope: 'heatmap',
    keys: ['Alt+B'],
  },

  // 表格（账户、仓位、订单、交易、日志等用 DataTable 的面板）
  {
    id: 'table.copy',
    title: () => i18n._({ id: 'hotkey.table.copy.name', message: '复制所选行' }),
    category: 'table',
    scope: 'table',
    keys: ['Mod+C'],
  },
  {
    id: 'table.save',
    title: () => i18n._({ id: 'hotkey.table.save.name', message: '导出 CSV' }),
    category: 'table',
    scope: 'table',
    keys: ['Mod+S'],
  },
  {
    id: 'table.resetColumns',
    title: () => i18n._({ id: 'hotkey.table.resetColumns.name', message: '重置列' }),
    category: 'table',
    scope: 'table',
    keys: ['Mod+R'],
  },
  {
    // 个股预览（#2985）：接了预览的 A 股表（行情明细）里，键盘在一行上按空格打开，同自选。
    id: 'table.preview',
    title: () => i18n._({ id: 'hotkey.table.preview.name', message: '预览所在行的个股' }),
    category: 'table',
    scope: 'table',
    keys: ['Space'],
  },
  {
    id: 'table.contextMenu',
    title: () => i18n._({ id: 'hotkey.table.contextMenu.name', message: '打开行菜单' }),
    category: 'table',
    scope: 'table',
    keys: ['Shift+F10', 'ContextMenu'],
  },

  // Agent 提问卡
  ...REQUEST_CHOICES.map(
    (letter, index) =>
      ({
        id: `request.choose.${index + 1}`,
        title: REQUEST_CHOOSE[index],
        category: 'request',
        scope: 'request',
        keys: [letter],
      }) as const,
  ),
  {
    id: 'request.confirm',
    title: () => i18n._({ id: 'hotkey.request.confirm.name', message: '回答选中的选项' }),
    category: 'request',
    scope: 'request',
    keys: ['Enter'],
  },

  // 个股预览（#2985，TSP W16）：左右键或 J / K 翻（J 下一只、K 上一只，照 vim 与 Gmail 列表的上下），Enter 在来源的联动组里开图，Esc 关。
  {
    id: 'preview.previous',
    title: () => i18n._({ id: 'hotkey.preview.previous.name', message: '上一只' }),
    category: 'preview',
    scope: 'preview',
    keys: ['ArrowLeft', 'K'],
  },
  {
    id: 'preview.next',
    title: () => i18n._({ id: 'hotkey.preview.next.name', message: '下一只' }),
    category: 'preview',
    scope: 'preview',
    keys: ['ArrowRight', 'J'],
  },
  {
    id: 'preview.openChart',
    title: () => i18n._({ id: 'hotkey.preview.openChart.name', message: '在联动图表里打开' }),
    category: 'preview',
    scope: 'preview',
    keys: ['Enter'],
  },
  {
    id: 'preview.close',
    title: () => i18n._({ id: 'hotkey.preview.close.name', message: '关闭预览' }),
    category: 'preview',
    scope: 'preview',
    keys: ['Escape'],
  },
] as const satisfies readonly HotkeyEntry[]

export type HotkeyId = (typeof ENTRIES)[number]['id']

/** 补上现读的 name。 */
export const HOTKEYS: readonly (HotkeyDef & { readonly id: HotkeyId })[] = ENTRIES.map((entry) =>
  Object.defineProperty({ ...entry }, 'name', { get: () => entry.title(), enumerable: true }),
) as unknown as readonly (HotkeyDef & { readonly id: HotkeyId })[]
