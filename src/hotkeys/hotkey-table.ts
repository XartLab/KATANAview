// SPDX-License-Identifier: AGPL-3.0-only
// 快捷键表：全应用所有键盘命令的唯一出处（#239 第一步）。动作 ID、中文名、分类、作用范围、默认键都写在这里；
// 按键处理（match.ts 的 matchHotkey）、菜单与提示上标的键（hotkeyKeys / hotkeyText）都从这张表读，别处不再写死键。
// 键的写法照 @tanstack/hotkeys：'Mod' 在 macOS 是 ⌘、别处是 Ctrl；字母用大写，其余用 KeyboardEvent.key 的名字（'ArrowLeft'、'Escape'、'F10'）。
//
// 不在这张表里的：控件自己的方向键与回车（列表、表格选行、标签条、分隔条、输入框里的 Enter / Esc、对话框的确认与取消）。
// 它们是控件的 ARIA 操作约定，不是用户会去改的命令（ATAS 的 Hot keys 里也没有）。
// 图表"直接打字开品种搜索"（字母开头）和"直接敲数字开改周期小框"（数字或逗号开头）是兜底，不是一个键，也不在表里。
//
// 依赖：本目录是最底层（跟 styles、logging 并列），不依赖应用里的其他目录。

/** 分类：设置窗口里分组的依据，顺序即显示顺序。分类名照 ATAS X 的 Hot keys，实际有的才列（出处待在 ATAS X 里核对，#239）。 */
export const HOTKEY_CATEGORIES = {
  global: '全局',
  chart: '图表',
  drawing: '绘图',
  screenshot: '截图',
  watchlist: '自选',
  tape: '磁带',
  dom: '市场深度',
  heatmap: '热力图',
  table: '表格',
  agent: 'Agent',
  request: 'Agent 提问卡',
} as const
export type HotkeyCategory = keyof typeof HOTKEY_CATEGORIES

/** 作用范围：哪里按这个键才算数。global 是整个窗口；其余是对应那一类面板获得焦点时。 */
export const HOTKEY_SCOPES = {
  global: '全局',
  /** 当前聚焦的面板（图表、表格、日志各自取自己选中的东西）；焦点在文字输入框里时不算（不打断打字）。 */
  panel: '当前聚焦的面板',
  chart: '图表面板',
  table: '表格面板',
  watchlist: '自选面板',
  tape: '磁带面板',
  dom: '市场深度面板',
  heatmap: '热力图面板',
  request: 'Agent 提问卡',
} as const
export type HotkeyScope = keyof typeof HOTKEY_SCOPES

export type HotkeyDef = {
  /** 动作 ID：`<范围或模块>.<动作>`，稳定，将来个人偏好里按它存改过的键。 */
  readonly id: string
  readonly name: string
  readonly category: HotkeyCategory
  readonly scope: HotkeyScope
  /** 默认键；第一个是菜单与提示上标的，其余是同一动作的别名。空数组 = 没有默认键。 */
  readonly keys: readonly string[]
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

export const HOTKEYS = [
  // 全局
  ...WORKSPACE_DIGITS.map(
    (n) =>
      ({
        id: `workspace.switch.${n}`,
        name: `切到第 ${n} 个工作区`,
        category: 'global',
        scope: 'global',
        keys: [`Mod+${n}`],
      }) as const,
  ),
  { id: 'workspace.next', name: '下一个工作区', category: 'global', scope: 'global', keys: ['Ctrl+Tab'] },
  { id: 'workspace.previous', name: '上一个工作区', category: 'global', scope: 'global', keys: ['Ctrl+Shift+Tab'] },
  // 命令搜索（#697）：照 TradingView 的 Quick Search（Ctrl / ⌘ + K，2026-10-26 读自帮助中心 support/solutions/43000659671）。
  { id: 'quickSearch.open', name: '命令搜索', category: 'global', scope: 'global', keys: ['Mod+K'] },
  // 打开「设置 › 快捷键」页（#698）：照 TradingView 的 Ctrl+/ 打开 Keyboard shortcuts，但不另做列表窗，直接落在我们已有的快捷键页（可搜、可改键）。
  // 图上的裸 `/`（chart.indicators）不带修饰键，两者按键事件不同，互不抢。
  { id: 'app.shortcuts', name: '快捷键列表', category: 'global', scope: 'global', keys: ['Mod+/'] },

  // 问 Agent（#786）：把当前聚焦的面板里选中的东西（图表十字光标下那根、表格选中的行、日志选中的行）写成一段话放进 Agent 对话的输入框，不自动发送。
  // 照 Cursor 的 Add to chat（Ctrl+L）、VS Code Copilot 的 Ask：选中一段，一个快捷键或右键就带进对话。Ctrl+I 是用户 2026-10-27 在 #786 里定的。
  { id: 'agent.ask', name: '问 Agent', category: 'agent', scope: 'panel', keys: ['Mod+I'] },

  // 图表：视图
  // 撤销、重做（#696，照 TradingView 的 Ctrl+Z / Ctrl+Y；Ctrl+Shift+Z 是很多编辑器的重做，一并认）
  { id: 'chart.undo', name: '撤销', category: 'chart', scope: 'chart', keys: ['Mod+Z'] },
  { id: 'chart.redo', name: '重做', category: 'chart', scope: 'chart', keys: ['Mod+Y', 'Mod+Shift+Z'] },
  { id: 'chart.scrollLeft', name: '向左滚动 1 根', category: 'chart', scope: 'chart', keys: ['ArrowLeft'] },
  { id: 'chart.scrollRight', name: '向右滚动 1 根', category: 'chart', scope: 'chart', keys: ['ArrowRight'] },
  { id: 'chart.scrollLeftFar', name: '向左滚动 10 根', category: 'chart', scope: 'chart', keys: ['Alt+ArrowLeft'] },
  { id: 'chart.scrollRightFar', name: '向右滚动 10 根', category: 'chart', scope: 'chart', keys: ['Alt+ArrowRight'] },
  {
    id: 'chart.scrollToRealtime',
    name: '回到最新一根',
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+Shift+ArrowRight'],
  },
  // 读数模式（#474）：绘图区聚焦时 Enter 进入，←/→ 逐根移十字线并读出，Esc 退出（Esc 是下面的 chart.cancelTool）。
  // 模式外 PageUp / PageDown 翻一屏（ATAS X 的 Navigation，#835），Home / End 不拦；模式内 ←/→ 是上面的 chart.scrollLeft / scrollRight 改成逐根读。
  { id: 'chart.readout.toggle', name: '读数模式：进入 / 退出', category: 'chart', scope: 'chart', keys: ['Enter'] },
  { id: 'chart.readout.first', name: '读数模式：第一根可见', category: 'chart', scope: 'chart', keys: ['Home'] },
  { id: 'chart.readout.last', name: '读数模式：最新一根', category: 'chart', scope: 'chart', keys: ['End'] },
  {
    id: 'chart.readout.back10',
    name: '向左翻一屏（读数模式里是向左 10 根）',
    category: 'chart',
    scope: 'chart',
    keys: ['PageUp'],
  },
  {
    id: 'chart.readout.forward10',
    name: '向右翻一屏（读数模式里是向右 10 根）',
    category: 'chart',
    scope: 'chart',
    keys: ['PageDown'],
  },
  { id: 'chart.zoomIn', name: '放大', category: 'chart', scope: 'chart', keys: ['Mod+ArrowUp'] },
  { id: 'chart.zoomOut', name: '缩小', category: 'chart', scope: 'chart', keys: ['Mod+ArrowDown'] },
  { id: 'chart.resetView', name: '重置图表视图', category: 'chart', scope: 'chart', keys: ['Alt+R'] },
  // 重置时间坐标：照 TradingView 时间轴右键菜单里的 Reset time scale（Ctrl + Alt + Q；#294 那条实测评论，2026-10-15）。
  { id: 'chart.resetTimeScale', name: '重置时间坐标', category: 'chart', scope: 'chart', keys: ['Mod+Alt+Q'] },
  { id: 'chart.goToDate', name: '转到日期', category: 'chart', scope: 'chart', keys: ['Alt+G'] },
  // 多图之间切当前图（#706）：照 TradingView「Shift+Tab 切到上一张图」（博客 faster-and-more-convenient-hotkeys-for-working-with-charts-20914，
  // 2020-09-23 发，2026-10-26 读）；Tab 切到下一张是对称补上的（TradingView 的 Tab 待核对）。只在焦点就在绘图区上、而且那个方向还有图时才拦
  // （工作区画布里判断，WorkspaceCanvas.tsx），到头了或焦点在图里的按钮上，Tab 照常走浏览器的焦点顺序，不困住键盘（WCAG 2.1.2）。
  { id: 'chart.nextChart', name: '切到下一张图', category: 'chart', scope: 'chart', keys: ['Tab'] },
  { id: 'chart.previousChart', name: '切到上一张图', category: 'chart', scope: 'chart', keys: ['Shift+Tab'] },
  // 回放（照 TradingView 的 Bar Replay，2026-10-11 读自帮助中心 support/solutions/43000712747）：回放开着时才拦这两个键。
  { id: 'chart.replayPlay', name: '回放：播放 / 暂停', category: 'chart', scope: 'chart', keys: ['Shift+ArrowDown'] },
  { id: 'chart.replayStep', name: '回放：前进一根', category: 'chart', scope: 'chart', keys: ['Shift+ArrowRight'] },
  ...FAVORITE_DIGITS.map(
    (digit) =>
      ({
        id: `chart.favorite.${digit}`,
        name: `切到第 ${digit === '0' ? 10 : digit} 个收藏周期`,
        category: 'chart',
        scope: 'chart',
        keys: [`Alt+${digit}`],
      }) as const,
  ),

  // 图表：价格轴、图层、对话框
  { id: 'chart.priceScalePercent', name: '价格轴：百分比', category: 'chart', scope: 'chart', keys: ['Alt+P'] },
  { id: 'chart.priceScaleLog', name: '价格轴：对数', category: 'chart', scope: 'chart', keys: ['Alt+L'] },
  { id: 'chart.invertScale', name: '价格轴：反转', category: 'chart', scope: 'chart', keys: ['Alt+I'] },
  { id: 'chart.addAlert', name: '在现价添加告警', category: 'chart', scope: 'chart', keys: ['Alt+A'] },
  { id: 'chart.heatmapLayer', name: '订单簿热力', category: 'chart', scope: 'chart', keys: ['Alt+Shift+H'] },
  { id: 'chart.hideAll', name: '隐藏全部绘图和指标', category: 'chart', scope: 'chart', keys: ['Mod+Alt+H'] },
  { id: 'chart.objects', name: '对象树', category: 'chart', scope: 'chart', keys: ['Alt+Shift+O'] },
  { id: 'chart.indicators', name: '添加指标', category: 'chart', scope: 'chart', keys: ['/'] },
  { id: 'chart.settings', name: '图表设置', category: 'chart', scope: 'chart', keys: ['?'] },

  // 图表：图型（照 ATAS X 图表右键菜单的 Mode 子菜单）
  { id: 'chart.type.candles', name: '图型：蜡烛', category: 'chart', scope: 'chart', keys: ['Shift+C'] },
  { id: 'chart.type.footprint', name: '图型：成交量轨迹', category: 'chart', scope: 'chart', keys: ['Shift+K'] },
  { id: 'chart.type.hollow', name: '图型：空心蜡烛', category: 'chart', scope: 'chart', keys: ['Shift+T'] },
  { id: 'chart.type.line', name: '图型：线', category: 'chart', scope: 'chart', keys: ['Shift+L'] },
  { id: 'chart.type.bars', name: '图型：美国线', category: 'chart', scope: 'chart', keys: ['Shift+B'] },
  { id: 'chart.type.hidden', name: '图型：隐藏', category: 'chart', scope: 'chart', keys: ['Shift+H'] },
  { id: 'chart.type.area', name: '图型：面积', category: 'chart', scope: 'chart', keys: ['Shift+M'] },
  // 图表：Footprint 内容与显示方式
  { id: 'chart.footprint.volume', name: '足迹内容：成交量', category: 'chart', scope: 'chart', keys: ['Alt+V'] },
  { id: 'chart.footprint.trades', name: '足迹内容：成交笔数', category: 'chart', scope: 'chart', keys: ['Alt+T'] },
  { id: 'chart.footprint.bidAsk', name: '足迹内容：Bid × Ask', category: 'chart', scope: 'chart', keys: ['Alt+B'] },
  {
    id: 'chart.footprint.deltaProfile',
    name: '足迹显示：Delta 分布',
    category: 'chart',
    scope: 'chart',
    keys: ['Alt+D'],
  },

  // 绘图（沿用 TradingView 的 Alt 组合；id 的最后一段是绘图工具的 id）
  { id: 'chart.draw.horizontal-line', name: '水平线', category: 'drawing', scope: 'chart', keys: ['Alt+H'] },
  { id: 'chart.draw.horizontal-ray', name: '水平射线', category: 'drawing', scope: 'chart', keys: ['Alt+J'] },
  { id: 'chart.draw.cross-line', name: '十字线', category: 'drawing', scope: 'chart', keys: ['Alt+C'] },
  { id: 'chart.draw.fib-retracement', name: '斐波那契回撤', category: 'drawing', scope: 'chart', keys: ['Alt+F'] },
  { id: 'chart.draw.anchored-vwap', name: '锚定 VWAP', category: 'drawing', scope: 'chart', keys: ['Alt+W'] },
  { id: 'chart.draw.rectangle', name: '矩形', category: 'drawing', scope: 'chart', keys: ['Alt+Shift+R'] },
  {
    id: 'chart.cancelTool',
    name: '取消绘图工具、选中、读数模式或聚焦的交易',
    category: 'drawing',
    scope: 'chart',
    keys: ['Escape'],
  },
  // 复制、粘贴、克隆选中的绘图：Ctrl+C / Ctrl+V 照 OpenTrader；Ctrl+D 是 OpenTrader 没有的（它只有右键「克隆」与 Ctrl 拖动），这里补上。
  // 都只在图上有选中的绘图（粘贴是剪贴板里有绘图）时才拦，否则留给浏览器（复制文字、粘贴进输入框、加书签）。
  { id: 'chart.copyDrawing', name: '复制选中的绘图', category: 'drawing', scope: 'chart', keys: ['Mod+C'] },
  { id: 'chart.pasteDrawing', name: '粘贴绘图', category: 'drawing', scope: 'chart', keys: ['Mod+V'] },
  { id: 'chart.cloneDrawing', name: '克隆选中的绘图', category: 'drawing', scope: 'chart', keys: ['Mod+D'] },
  {
    id: 'chart.deleteDrawing',
    name: '删除选中的绘图',
    category: 'drawing',
    scope: 'chart',
    keys: ['Delete', 'Backspace'],
  },

  // 截图
  { id: 'chart.screenshot', name: '图表截图', category: 'screenshot', scope: 'chart', keys: ['Mod+Shift+S'] },

  // 自选
  {
    id: 'watchlist.remove',
    name: '从列表移除所选',
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Delete', 'Backspace'],
  },
  {
    id: 'watchlist.contextMenu',
    name: '打开行菜单',
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Shift+F10', 'ContextMenu'],
  },
  // 手动排顺序（#704）：照 OpenMarket 自选的 Alt+Up / Alt+Down 与 WAI-ARIA APG 的 Rearrangeable Listbox（2026-10-26 读）。
  { id: 'watchlist.moveUp', name: '所选上移一行', category: 'watchlist', scope: 'watchlist', keys: ['Alt+ArrowUp'] },
  {
    id: 'watchlist.moveDown',
    name: '所选下移一行',
    category: 'watchlist',
    scope: 'watchlist',
    keys: ['Alt+ArrowDown'],
  },

  // 磁带（智能磁带、Bid/Ask Tape）
  { id: 'tape.clear', name: '清空成交', category: 'tape', scope: 'tape', keys: ['Mod+R'] },

  // 市场深度（照 ATAS X Smart DOM 的 Hot keys 动作，2026-10-22 读自其知识库；默认键只有 Ctrl/Cmd+A 是 ATAS 写明的，其余待在 ATAS X 里核对）
  { id: 'dom.center', name: '回到中间', category: 'dom', scope: 'dom', keys: ['C'] },
  { id: 'dom.centerAll', name: '全部市场深度回到中间', category: 'dom', scope: 'dom', keys: ['Shift+C'] },
  { id: 'dom.clearTrades', name: '清空主动买卖', category: 'dom', scope: 'dom', keys: ['Mod+R'] },
  { id: 'dom.clearChanges', name: '清空挂单增减', category: 'dom', scope: 'dom', keys: ['Mod+Shift+R'] },
  // ATAS 直方轮廓 R 恢复、Reset Volume Profile 热键（[KB-cols]、[KB-hotkeys]，见 docs/parity/atas-x.md）；
  // ATAS 的 X 清空在这里是 Mod+R（dom.clearTrades），重置不撞面板里已有的键取 Alt+R。
  { id: 'dom.restoreTrades', name: '恢复主动买卖', category: 'dom', scope: 'dom', keys: ['R'] },
  { id: 'dom.resetProfile', name: '重置轮廓', category: 'dom', scope: 'dom', keys: ['Alt+R'] },
  { id: 'dom.autoScale', name: '价位合并：自动', category: 'dom', scope: 'dom', keys: ['Mod+A'] },
  { id: 'dom.scaleUp', name: '价位合并：加大一档', category: 'dom', scope: 'dom', keys: ['='] },
  { id: 'dom.scaleDown', name: '价位合并：减小一档', category: 'dom', scope: 'dom', keys: ['-'] },

  // 热力图（照 ATAS 8.0.15 热力图的热键区：开关热力、开关买一卖一）
  { id: 'heatmap.toggleHeatmap', name: '显示 / 隐藏热力', category: 'heatmap', scope: 'heatmap', keys: ['Alt+H'] },
  {
    id: 'heatmap.toggleBestPrices',
    name: '显示 / 隐藏买一卖一',
    category: 'heatmap',
    scope: 'heatmap',
    keys: ['Alt+B'],
  },

  // 表格（账户、仓位、订单、交易、日志等用 DataTable 的面板）
  { id: 'table.copy', name: '复制所选行', category: 'table', scope: 'table', keys: ['Mod+C'] },
  { id: 'table.save', name: '导出 CSV', category: 'table', scope: 'table', keys: ['Mod+S'] },
  { id: 'table.resetColumns', name: '重置列', category: 'table', scope: 'table', keys: ['Mod+R'] },
  {
    id: 'table.contextMenu',
    name: '打开行菜单',
    category: 'table',
    scope: 'table',
    keys: ['Shift+F10', 'ContextMenu'],
  },

  // Agent 提问卡
  ...REQUEST_CHOICES.map(
    (letter, index) =>
      ({
        id: `request.choose.${index + 1}`,
        name: `选第 ${index + 1} 个选项`,
        category: 'request',
        scope: 'request',
        keys: [letter],
      }) as const,
  ),
  { id: 'request.confirm', name: '回答选中的选项', category: 'request', scope: 'request', keys: ['Enter'] },
] as const satisfies readonly HotkeyDef[]

export type HotkeyId = (typeof HOTKEYS)[number]['id']
