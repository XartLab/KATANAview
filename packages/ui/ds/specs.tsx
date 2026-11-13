// SPDX-License-Identifier: AGPL-3.0-only
import { Info, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  BadgeGroup,
  Button,
  Checkbox,
  DateTimeInput,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuTrigger,
  DotMatrix,
  Input,
  Kbd,
  Lcd,
  Led,
  LoadingView,
  MultiSelect,
  NumberInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RollingText,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Slider,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  menuContainerClass,
  menuRowClass,
  menuSeparatorClass,
  tooltipContentClass,
  type LoadingTexts,
} from '../src/index'
import { ChangeText, PnlText } from '../src/quant'

// 设计系统包（packages/ui/design-system/，design-pipeline 的格式）里每个件的说明与静态预览的数据源，由 ds-build.mjs 经 vite 的 ssrLoadModule 载入。
// 预览是 react-dom/server 把真实的件渲染成静态 HTML：状态靠属性摆（禁用、已勾、错误），悬停、按下、焦点这些瞬时状态不静态摆，
// 在 e2e/ui-gallery.spec.ts 里用真浏览器量。弹层（Portal）服务端不渲染，所以浮层类的件摆触发器，再用导出的样式类摆一份打开后的样子。
// 文案与数值都是演示用的示例，不是行情。

export interface DsState {
  label: string
  node: ReactNode
}

export interface DsSpec {
  /** 文件夹名，也是预览的标题：大驼峰。 */
  name: string
  /** 预览卡的分组（@dsCard group）。 */
  group: 'Controls' | 'Overlays' | 'Navigation' | 'Katana' | 'Quant'
  /** 预览卡的高度（px）：按各状态摆出来的实际高度留，不留空白。 */
  height: number
  /** 一句话：它是什么。README 的第一句。 */
  summary: string
  /** 调用方要给什么。 */
  provide: string
  /** 什么时候用。 */
  use: string
  /** 每个状态一行的说明（README 的 States）。 */
  states: readonly string[]
  dont: readonly string[]
  /** 这个件管着包出口里的哪些名字：精确名，或以 * 结尾的前缀。出口测试靠它保证新加的件不会漏掉设计系统包。 */
  owns: readonly string[]
  /** 预览里摆出来的各个状态。 */
  preview: readonly DsState[]
}

const FIELD_OPTIONS = [
  ['line', '折线'],
  ['candles', 'K 线'],
  ['bars', '美国线'],
] as const

const TIMEFRAMES = ['1m', '5m', '1h', '1D'] as const

const noop = () => {}

const LOADING_TEXTS: LoadingTexts = {
  skeleton: '加载骨架',
  content: '内容',
  noResponse: '没有响应',
  loadingLed: '加载中',
  retry: '重试',
  loading: (name, source) => (source ? `加载 ${name} · ${source}` : `加载 ${name}`),
  slow: (source) => (source ? `仍在加载 · ${source}` : '仍在加载'),
  timeout: (source) => (source ? `${source} 没有响应` : '没有响应'),
}

export const specs: readonly DsSpec[] = [
  {
    name: 'Button',
    group: 'Controls',
    height: 190,
    summary: '按钮：一个动作一个按钮，有默认、主要、危险、幽灵、图标、链接六种。',
    provide: '按钮上的字（或带 aria-label 的图标）和点击处理；要当链接用时 asChild 包一个 a。',
    use: '主要按钮每个区域最多一个，放在最该做的那个动作上；删除、平仓这类动作用危险；工具条里的小动作用图标或幽灵。',
    states: [
      '默认：4% 白底 8% 白边，悬停提亮，按下缩到 0.97。',
      '禁用：45% 不透明度，不响应指针。',
      '焦点：键盘 Tab 到时画 focus-ring 的外框。',
    ],
    dont: ['不要在一个区域放两个主要按钮。', '图标按钮必须带 aria-label。', '不要用颜色以外没有字的危险按钮。'],
    owns: ['Button', 'buttonVariants'],
    preview: [
      {
        label: 'default · primary · danger · ghost · link',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
            <Button>默认</Button>
            <Button variant="primary">主要</Button>
            <Button variant="danger">平仓</Button>
            <Button variant="ghost">幽灵</Button>
            <Button variant="link">链接</Button>
          </div>
        ),
      },
      {
        label: 'sm · 带图标 · 图标按钮 · 禁用',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
            <Button size="sm">小号</Button>
            <Button>
              <Plus />
              新建
            </Button>
            <Button variant="icon" size="icon" aria-label="详情">
              <Info />
            </Button>
            <Button disabled>禁用</Button>
            <Button variant="primary" disabled>
              主要禁用
            </Button>
          </div>
        ),
      },
    ],
  },
  {
    name: 'Input',
    group: 'Controls',
    height: 110,
    summary: '输入框：单行文本，默认与小号两档，凹陷底。',
    provide: '受控的 value 与 onChange，或 defaultValue；aria-label 或关联的 label。',
    use: '一行文字或数字的输入。多行用 textarea，选项固定用 Select。',
    states: ['默认、有值、禁用。', 'aria-invalid 时边框变危险色。', '焦点：focus-ring。'],
    dont: ['不要不带 label 就放出去。', '不要在占位符里放必须读的信息。'],
    owns: ['Input', 'inputVariants'],
    preview: [
      {
        label: '默认 · sm · 有值 · 禁用 · 错误',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <Input aria-label="默认" placeholder="默认" style={{ width: 120 }} />
            <Input aria-label="小号" size="sm" placeholder="sm" style={{ width: 90 }} />
            <Input aria-label="有值" defaultValue="1,234.50" style={{ width: 100 }} />
            <Input aria-label="禁用" disabled defaultValue="禁用" style={{ width: 90 }} />
            <Input aria-label="错误" aria-invalid defaultValue="abc" style={{ width: 90 }} />
          </div>
        ),
      },
    ],
  },
  {
    name: 'Select',
    group: 'Controls',
    height: 110,
    summary: '下拉：从固定的几个选项里选一个，Radix 做行为，列表在弹层里。',
    provide: 'value 与 onValueChange；SelectItem 子项；SelectValue 里放已选项的显示文字或占位。',
    use: '三到十个选项里选一个。选项很少用 ToggleGroup，可多选用 MultiSelect。',
    states: ['默认、已选、未选（占位）、禁用。', '展开：列表项左侧留一列放勾。'],
    dont: ['不要把可以直接点的两三个选项藏进下拉。'],
    owns: ['Select*', 'selectItemClass', 'selectTriggerVariants'],
    preview: [
      {
        label: '已选 · 未选 · 禁用',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <Select value="candles">
              <SelectTrigger aria-label="图表类型" style={{ width: 130 }}>
                <SelectValue>K 线</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {FIELD_OPTIONS.map(([id, text]) => (
                  <SelectItem key={id} value={id}>
                    {text}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value="">
              <SelectTrigger aria-label="还没选" style={{ width: 130 }}>
                <SelectValue placeholder="还没选" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="a">甲</SelectItem>
              </SelectContent>
            </Select>
            <Select value="a" disabled>
              <SelectTrigger aria-label="禁用" style={{ width: 130 }}>
                <SelectValue>甲</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="a">甲</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ),
      },
    ],
  },
  {
    name: 'MultiSelect',
    group: 'Controls',
    height: 110,
    summary: '多选下拉：弹层加勾选，触发器写已选项的名字。',
    provide: 'values、options（[id, 显示的字]）、onValuesChange，以及 empty、separator 这两段文案。',
    use: '从一组选项里选任意几个，如表格显示哪些列。',
    states: [
      '一个都没选：写 empty。',
      '已选若干：按选项的顺序写名字，separator 隔开。',
      '点一项只切这一项，列表不收。',
    ],
    dont: ['不要在包里写死分隔符与空态文案，由调用方传。'],
    owns: ['MultiSelect'],
    preview: [
      {
        label: '已选两项 · 一个都没选',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <MultiSelect
              values={['name', 'last']}
              options={[
                ['name', '名称'],
                ['last', '最新'],
                ['chg', '涨跌'],
              ]}
              onValuesChange={noop}
              empty="隐藏"
              label="显示的列"
              separator="、"
              width={160}
            />
            <MultiSelect
              values={[]}
              options={[['name', '名称']]}
              onValuesChange={noop}
              empty="隐藏"
              label="显示的列"
              separator="、"
              width={160}
            />
          </div>
        ),
      },
    ],
  },
  {
    name: 'ToggleGroup',
    group: 'Controls',
    height: 120,
    summary: '分段：几个互斥的选项排成一排，选中块是一块跟着滑的底。',
    provide: 'value 与 onValueChange；每项一个 ToggleGroupItem；整组的 aria-label。',
    use: '二到五个常用选项的切换，如周期。设置页用默认样式，工具条里用 sm。',
    states: ['选中、未选、禁用项。', '键盘 ← → 在项间走。'],
    dont: ['超过五项换 Select。'],
    owns: ['ToggleGroup*', 'toggleGroupVariants', 'toggleItemVariants'],
    preview: [
      {
        label: '默认样式 · sm（工具条）',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <ToggleGroup value="5m" onValueChange={noop} aria-label="周期">
              {TIMEFRAMES.map((id) => (
                <ToggleGroupItem key={id} value={id}>
                  {id}
                </ToggleGroupItem>
              ))}
              <ToggleGroupItem value="off" disabled>
                禁用
              </ToggleGroupItem>
            </ToggleGroup>
            <ToggleGroup variant="sm" value="1h" onValueChange={noop} aria-label="周期（工具条）">
              {TIMEFRAMES.map((id) => (
                <ToggleGroupItem key={id} value={id}>
                  {id}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        ),
      },
    ],
  },
  {
    name: 'Slider',
    group: 'Controls',
    height: 130,
    summary: '滑块：在一段数值里选一个值或一个区间，拖动跟手，松手吸附到步进。',
    provide: 'value（数组：一个值或两个端点）、min、max、step、onValueChange，每个滑钮的 thumbLabels。',
    use: '数值有范围而且大概就行时用；要精确数字用 Input。',
    states: ['单值、区间、禁用。', '键盘 ← → 走一格。'],
    dont: ['滑钮必须有 thumbLabels。'],
    owns: ['Slider'],
    preview: [
      {
        label: '单值 · 区间 · 禁用',
        node: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', width: 220 }}>
            <Slider value={[40]} min={0} max={100} step={10} thumbLabels={['音量']} onValueChange={noop} />
            <Slider value={[20, 70]} min={0} max={100} thumbLabels={['起', '止']} onValueChange={noop} />
            <Slider value={[30]} disabled thumbLabels={['禁用的滑块']} onValueChange={noop} />
          </div>
        ),
      },
    ],
  },
  {
    name: 'Checkbox',
    group: 'Controls',
    height: 100,
    summary: '勾选框：一个独立的是或否。',
    provide: 'checked 与 onCheckedChange，或 defaultChecked；aria-label 或旁边的 label。',
    use: '多个互不相干的开关项，或「同意」这类确认。立即生效的设置用 Switch。',
    states: ['未勾、已勾、禁用、禁用已勾、错误（aria-invalid）。'],
    dont: ['不要让勾选框单独承载状态而不带文字。'],
    owns: ['Checkbox'],
    preview: [
      {
        label: '未勾 · 已勾 · 禁用 · 禁用已勾 · 错误',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Checkbox aria-label="未勾" />
            <Checkbox defaultChecked aria-label="已勾" />
            <Checkbox disabled aria-label="禁用" />
            <Checkbox disabled defaultChecked aria-label="禁用已勾" />
            <Checkbox aria-invalid aria-label="错误" />
          </div>
        ),
      },
    ],
  },
  {
    name: 'Switch',
    group: 'Controls',
    height: 100,
    summary: '开关：拨一下立即生效的二选一设置，拨杆滑块越过中点落位。',
    provide: 'checked 与 onCheckedChange，或 defaultChecked；aria-label。',
    use: '设置项的开与关，拨了就生效。要点「保存」才生效的用 Checkbox。',
    states: ['关、开、禁用关、禁用开。'],
    dont: ['不要用开关做「提交」这类一次性动作。'],
    owns: ['Switch'],
    preview: [
      {
        label: '关 · 开 · 禁用关 · 禁用开',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Switch aria-label="关" />
            <Switch defaultChecked aria-label="开" />
            <Switch disabled aria-label="禁用关" />
            <Switch disabled defaultChecked aria-label="禁用开" />
          </div>
        ),
      },
    ],
  },
  {
    name: 'Tabs',
    group: 'Navigation',
    height: 190,
    summary: '页签：同一块区域里在几组内容间切换，选中块是一块跟着滑的底。',
    provide: 'defaultValue 或 value；TabsList 里的 TabsTrigger 与对应的 TabsContent。',
    use: '同一个对象的几个并列视图，如榜单的不同排序。换页面用路由，不用页签。',
    states: ['选中、未选、禁用页签。', '默认与 line 两种样式。'],
    dont: ['页签名保持短，一行放得下。'],
    owns: ['Tabs*', 'tabsListVariants'],
    preview: [
      {
        label: '默认 · line',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'flex-start' }}>
            <Tabs defaultValue="gainers">
              <TabsList>
                <TabsTrigger value="gainers">涨幅榜</TabsTrigger>
                <TabsTrigger value="amount">成交额榜</TabsTrigger>
                <TabsTrigger value="off" disabled>
                  已禁用
                </TabsTrigger>
              </TabsList>
              <TabsContent value="gainers">涨幅榜的内容</TabsContent>
              <TabsContent value="amount">成交额榜的内容</TabsContent>
            </Tabs>
            <Tabs defaultValue="a">
              <TabsList variant="line">
                <TabsTrigger value="a">日线</TabsTrigger>
                <TabsTrigger value="b">周线</TabsTrigger>
              </TabsList>
              <TabsContent value="a">日线的内容</TabsContent>
              <TabsContent value="b">周线的内容</TabsContent>
            </Tabs>
          </div>
        ),
      },
    ],
  },
  {
    name: 'Accordion',
    group: 'Navigation',
    height: 190,
    summary: '折叠：把次要内容收起来，点标题展开，高度从 0 长出来。',
    provide: 'type（single 或 multiple）；AccordionItem 里的 AccordionTrigger 与 AccordionContent。',
    use: '说明、高级选项这类大多数时候不用看的内容。',
    states: ['展开、收起。', '键盘 ↑ ↓ 在标题间走，Enter 或 Space 展开。'],
    dont: ['不要把用户必须读的内容收起来。'],
    owns: ['Accordion*'],
    preview: [
      {
        label: '展开一项',
        node: (
          <Accordion type="single" collapsible defaultValue="a" style={{ width: 320 }}>
            <AccordionItem value="a">
              <AccordionTrigger>数据从哪来</AccordionTrigger>
              <AccordionContent>A 股公开数据连接，取不到时写原因，不放样本数据。</AccordionContent>
            </AccordionItem>
            <AccordionItem value="b">
              <AccordionTrigger>多久更新一次</AccordionTrigger>
              <AccordionContent>盘中按数据集各自的间隔刷新，盘后停在收盘。</AccordionContent>
            </AccordionItem>
          </Accordion>
        ),
      },
    ],
  },
  {
    name: 'Tooltip',
    group: 'Overlays',
    height: 150,
    summary: '提示：悬停或聚焦一个控件时浮出来的一句说明。',
    provide: '外层一个 TooltipProvider；TooltipTrigger 包住触发的控件，TooltipContent 里写一句话。',
    use: '给图标按钮、被截断的文字补一句说明。',
    states: ['触发器静止；悬停或聚焦后浮出提示。预览里下面一行是提示打开后的样子。'],
    dont: ['提示里不放可点的东西，要放用 Popover。', '重要的信息不要只放在提示里。'],
    owns: ['Tooltip*', 'tooltipContentClass'],
    preview: [
      {
        label: '触发器 · 打开后的提示',
        node: (
          <TooltipProvider>
            <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'center' }}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="icon" size="icon" aria-label="说明">
                    <Info />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>最小变动价位 0.01</TooltipContent>
              </Tooltip>
              <div className={tooltipContentClass}>最小变动价位 0.01</div>
            </div>
          </TooltipProvider>
        ),
      },
    ],
  },
  {
    name: 'Popover',
    group: 'Overlays',
    height: 100,
    summary: '弹层：点触发器在旁边打开一块可以放内容、可以操作的小面板。',
    provide: 'PopoverTrigger 与 PopoverContent；内容里可以放表单与按钮。',
    use: '一个控件的更多选项、小表单。要挡住整个界面的确认用 Dialog。',
    states: ['收起（预览只摆触发器，弹层在服务端不渲染）；打开后焦点落进去，Esc 收起并还回焦点。'],
    dont: ['不要在弹层里再开弹层。'],
    owns: ['Popover*'],
    preview: [
      {
        label: '触发器',
        node: (
          <Popover>
            <PopoverTrigger asChild>
              <Button>更多选项</Button>
            </PopoverTrigger>
            <PopoverContent>弹层的内容</PopoverContent>
          </Popover>
        ),
      },
    ],
  },
  {
    name: 'Dialog',
    group: 'Overlays',
    height: 100,
    summary: '对话框：升起一块盖住界面的面板，要求用户先处理它。',
    provide:
      'DialogTrigger（或代码控制 open）、DialogContent 里的标题 DialogTitle 与说明，关闭按钮的文字由 closeLabel 传。',
    use: '需要确认的、会改变数据的、要打断用户的事。',
    states: ['收起（预览只摆触发器）；打开后焦点圈在对话框里，Esc 关闭并还回焦点。'],
    dont: ['不要用对话框放不重要的通知。', '对话框必须有标题。'],
    owns: ['Dialog*'],
    preview: [
      {
        label: '触发器',
        node: (
          <Dialog>
            <DialogTrigger asChild>
              <Button>打开对话框</Button>
            </DialogTrigger>
            <DialogContent closeLabel="关闭">
              <DialogHeader>
                <DialogTitle>确认平仓</DialogTitle>
                <DialogDescription>此操作不可撤销。</DialogDescription>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        ),
      },
    ],
  },
  {
    name: 'Menu',
    group: 'Overlays',
    height: 190,
    summary: '菜单：下拉菜单与右键菜单共用一套行样式，行里有勾、图标、说明与快捷键。',
    provide: 'DropdownMenu 或 ContextMenu 的触发器，内容里的 Item、CheckboxItem、RadioItem、Label、Separator、Sub。',
    use: '一个对象上的一组动作。常用动作也要有按钮入口，不只放在右键里。',
    states: ['行：默认、悬停、禁用、危险。', '勾选行左侧占一列放勾。预览里下面一块是菜单打开后的样子。'],
    dont: ['菜单项不超过一屏，更长的换命令面板。'],
    owns: ['DropdownMenu*', 'ContextMenu*', 'menu*', 'useMenuParts', 'MenuCheckColumn', 'MenuItem*'],
    preview: [
      {
        label: '触发器 · 打开后的菜单',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'flex-start' }}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>操作</Button>
              </DropdownMenuTrigger>
            </DropdownMenu>
            <div className={menuContainerClass} style={{ position: 'static', width: 160 }}>
              <div className={menuRowClass}>重命名</div>
              <div className={menuRowClass}>复制</div>
              <div className={menuSeparatorClass} />
              <div className={menuRowClass}>删除</div>
            </div>
          </div>
        ),
      },
    ],
  },
  {
    name: 'Led',
    group: 'Katana',
    height: 150,
    summary: '状态灯：8 见方的圆点，五个状态与四个联动组颜色；小灯、空心灯、旁边没有文字的熄灭灯是三种形态。',
    provide: 'label（读屏读的话，必填）；state 或 group 二选一决定颜色；hollow、bare、small 改形态。',
    use: '连接状态、告警、联动组标记。状态只靠颜色说不清时旁边要有字。',
    states: [
      'off 暗灰；on 橙色带发光；ok 绿；warn 琥珀；danger 红。',
      '联动组 A 到 D 各用自己的颜色；空心灯画 1px 边；bare 的熄灯画一圈环。',
    ],
    dont: ['不要省 label。', '不要用灯色单独表达涨跌：涨跌用 ChangeText、PnlText。'],
    owns: ['Led', 'LINK_GROUPS'],
    preview: [
      {
        label: 'off · on · ok · warn · danger',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Led state="off" label="off" />
            <Led state="on" label="on" />
            <Led state="ok" label="ok" />
            <Led state="warn" label="warn" />
            <Led state="danger" label="danger" />
          </div>
        ),
      },
      {
        label: '联动组 · hollow · small',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Led group="A" label="组 A" />
            <Led group="B" label="组 B" />
            <Led group="C" label="组 C" />
            <Led group="D" label="组 D" />
            <Led hollow state="ok" label="空心" />
            <Led small state="on" label="小灯" />
          </div>
        ),
      },
    ],
  },
  {
    name: 'Lcd',
    group: 'Katana',
    height: 190,
    summary: 'LCD 读数窗：标签用点阵字，数字用 LCD 字；涨、跌、强调、警告四种数字色，没有数据写「—」。',
    provide: 'label 与 value（字符串，已经格式化好；null 表示没有数据）；tone、note、inline、fill 可选。',
    use: '工具条与面板头里的关键读数：最新价、盈亏、回撤。',
    states: ['neutral 默认；up、down 跟涨跌色；accent 橙；warn 琥珀。', 'value 为 null：灰色的「—」。'],
    dont: ['不要把整张表塞进 Lcd：它是单个读数。', '没有数据不要传 0。'],
    owns: ['Lcd'],
    preview: [
      {
        label: '色调（数值是示例）',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Lcd label="PNL" value="+1,284.50" tone="up" />
            <Lcd label="DD" value="-3.2%" tone="down" />
            <Lcd label="LAST" value="106,977.4" />
            <Lcd label="WARN" value="0.82" tone="warn" />
            <Lcd label="LAST" value={null} />
          </div>
        ),
      },
      {
        label: 'inline · 带小字',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Lcd label="BID" value="106,969.4" inline />
            <Lcd label="PNL" value="+1,284.50" tone="up" note="USDT" />
          </div>
        ),
      },
    ],
  },
  {
    name: 'DotMatrix',
    group: 'Katana',
    height: 150,
    summary: '点阵纹理：SVG 的 pattern，4 实 2 空的方点，点距 6；用来填面、做条形的底纹。',
    provide: 'id（pattern 的 id，页上唯一）与 color（默认顺序色 seq-300）。放进 svg 的 defs，再用 fill="url(#id)"。',
    use: '回撤面、点阵条、不占色的纹理。',
    states: ['默认顺序色；color 可换成任一 token。'],
    dont: ['不要写色值，传 var(--token)。', '同一页上不要重复同一个 id。'],
    owns: ['DotMatrix', 'DOT_SIZE', 'DOT_PITCH'],
    preview: [
      {
        label: '默认 · 橙色',
        node: (
          <svg width="220" height="72" role="img" aria-label="点阵纹理">
            <defs>
              <DotMatrix id="ds-dots-default" />
              <DotMatrix id="ds-dots-orange" color="var(--signal-orange)" />
            </defs>
            <rect x="0" y="0" width="100" height="72" fill="url(#ds-dots-default)" />
            <rect x="120" y="0" width="100" height="72" fill="url(#ds-dots-orange)" />
          </svg>
        ),
      },
    ],
  },
  {
    name: 'RollingText',
    group: 'Katana',
    height: 110,
    summary: '滚动数字：值变了，变的那几位旧字滚出、新字滚入，涨往上、跌往下，整串闪一下涨色或跌色。',
    provide: 'text（格式化好的字）、value（数值，用来判涨跌）、animate。距上次滚动不到 1 秒直接换字。',
    use: '低频变化的读数（最新价、净值）。逐笔刷新的表格不用。',
    states: ['animate 为假：直接显示 text。', '涨：k-flash-up；跌：k-flash-down。'],
    dont: ['不要用在每秒几十次刷新的格子里。'],
    owns: ['RollingText'],
    preview: [
      {
        label: '静态（示例数值）',
        node: <RollingText text="106,977.4" value={106977.4} animate={false} />,
      },
    ],
  },
  {
    name: 'BadgeGroup',
    group: 'Katana',
    height: 120,
    summary: '徽标：品种名后面的上标小字，次要文字色，悬停写全称，读屏读全称。',
    provide: 'items：每项 id、label（上标小字）、text（全称）；items 为空什么都不画。',
    use: '板块、风险警示、退市整理这类品种属性。',
    states: ['一个或多个徽标并排；没有徽标不占位。'],
    dont: ['不要用徽标表达涨跌。'],
    owns: ['BadgeGroup'],
    preview: [
      {
        label: '单个 · 多个',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'center' }}>
            <span>
              科创正股
              <BadgeGroup items={[{ id: 'star', label: '科', text: '科创板：涨跌幅 20%' }]} />
            </span>
            <span>
              某某退市
              <BadgeGroup
                items={[
                  { id: 'st', label: 'ST', text: '风险警示：涨跌幅 5%' },
                  { id: 'delist', label: '退', text: '退市整理期' },
                ]}
              />
            </span>
          </div>
        ),
      },
    ],
  },
  {
    name: 'Kbd',
    group: 'Katana',
    height: 110,
    summary: '快捷键方块：一个键一块，组合键并排；读屏读完整写法。',
    provide: 'parts（拆好的键名）与 label（读屏读的整串）。按平台拆键由调用方做。',
    use: '菜单项、命令提示、帮助里的快捷键。',
    states: ['单键、组合键。'],
    dont: ['不要自己拼 Ctrl 或 ⌘：由调用方按平台给。'],
    owns: ['Kbd'],
    preview: [
      {
        label: '组合 · 单键',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Kbd parts={['Ctrl', 'Shift', 'H']} label="Ctrl+Shift+H" />
            <Kbd parts={['Esc']} label="Esc" />
          </div>
        ),
      },
    ],
  },
  {
    name: 'NumberInput',
    group: 'Katana',
    height: 190,
    summary: '数字框：打字、上下键、按住左右拖都能改值（Shift 粗调、Alt 精调），越界夹进范围；可带单位与「自动」值。',
    provide: 'value 与 onValue；min、max、step、unit；autoValue 与 autoText 做「自动」；label 是读屏名。',
    use: '价格、数量、线宽这类要精确也要快调的数。',
    states: ['默认、sm；禁用；非法（invalid）；自动。'],
    dont: ['不要用 type=number 的原生输入代替它。', '单位与「自动」的字由调用方传。'],
    owns: ['NumberInput'],
    preview: [
      {
        label: '默认 · sm · 禁用 · 非法',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <NumberInput label="线宽" value={14} onValue={noop} min={1} max={40} unit="px" />
            <NumberInput label="步长" value={0.5} onValue={noop} step={0.1} size="sm" width={80} />
            <NumberInput label="禁用" value={3} onValue={noop} disabled />
            <NumberInput label="非法" value={3} onValue={noop} invalid />
          </div>
        ),
      },
    ],
  },
  {
    name: 'DateTimeInput',
    group: 'Katana',
    height: 150,
    summary: '日期时间框：日期与时刻两段输入加日历弹层；可只要日期、可带秒、可限范围。',
    provide: 'date 与 onDate（YYYY-MM-DD）；time 与 onTime（可选）；label、labels（全部文字）、locale。',
    use: '回放起点、查询区间、成交时间。',
    states: ['日期加时刻；只有日期；带秒；sm。'],
    dont: ['文字不写死在包里：labels 由调用方按界面语言给。'],
    owns: ['DateTimeInput'],
    preview: [
      {
        label: '日期加时刻 · 只有日期',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <DateTimeInput
              label="起点"
              labels={{
                date: (label) => `${label}的日期`,
                pickDate: (label) => `选${label}的日期`,
                calendar: (label) => `${label}的日历`,
                time: (label) => `${label}的时刻`,
                previousMonth: '上个月',
                nextMonth: '下个月',
              }}
              locale="zh-CN"
              date="2026-11-14"
              onDate={noop}
              time="09:30"
              onTime={noop}
            />
          </div>
        ),
      },
    ],
  },
  {
    name: 'Skeleton',
    group: 'Katana',
    height: 180,
    summary: '加载骨架：等数据的那一块用点阵画几行，不脉冲、不转圈。',
    provide: 'label（读屏读的话）与 lines；rows 为真时每行占一个表格行高。',
    use: '数据没到之前占位。要自动计时与换内容用 Loading。',
    states: ['几行；撑满面板主体的表格行高。'],
    dont: ['不要加脉冲或旋转的动效。'],
    owns: ['Skeleton'],
    preview: [{ label: '三行', node: <Skeleton label="加载中" lines={3} /> }],
  },
  {
    name: 'Loading',
    group: 'Katana',
    height: 260,
    summary: '加载状态机：500ms 内到了什么也不画；超过了出骨架，2s 说「仍在加载」，10s 转琥珀条加重试。',
    provide: 'texts（全部文字）与 pending；LoadingBoundary 管 Suspense；LoadingView 只画「在等」这一块。',
    use: '面板、对话框里等数据的任何一块。',
    states: ['loading：骨架加说明；slow：仍在加载；timeout：琥珀条加重试。'],
    dont: ['不要自己写计时；不要把取数写进它里面。'],
    owns: ['Loading', 'LoadingBoundary', 'LoadingView'],
    preview: [
      {
        label: 'loading · timeout',
        node: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <LoadingView
              phase="loading"
              texts={LOADING_TEXTS}
              what="行情"
              source="本机"
              rows={2}
              measured={false}
              fill={false}
            />
            <LoadingView
              phase="timeout"
              texts={LOADING_TEXTS}
              what="行情"
              source="本机"
              rows={2}
              measured={false}
              fill={false}
              onRetry={noop}
            />
          </div>
        ),
      },
    ],
  },
  {
    name: 'ChangeText',
    group: 'Quant',
    height: 150,
    summary: '涨跌幅文字：写成「+1.50%」，涨红跌绿（或涨绿跌红）跟根上的 data-updown，方向不只靠颜色。',
    provide: 'value（已经是百分数，1.5 就是 1.5%）与 digits（小数位，默认 2）；arrow 要不要加 ▲ ▼。',
    use: '行情列表、品种搜索、工具条里的当日涨跌。盈亏金额用 PnlText。',
    states: [
      '涨：带 + 号，颜色取 pnl-up；跌：带 - 号，颜色取 pnl-down。',
      '平：舍入到 digits 位后是 0 就不带号、不着色，继承周围的字色。',
      '根元素设 data-updown="cn" 时 pnl-up 与 pnl-down 互换（红涨绿跌），件不用改。',
    ],
    dont: ['不要自己写 is-up、is-down 类去着色。', '不要把已经乘过 100 的值再乘一次。', '没有行情时不要传 0，写 — 。'],
    owns: ['ChangeText'],
    preview: [
      {
        label: '涨 · 跌 · 平（数值是示例）',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'center' }}>
            <ChangeText value={1.234} />
            <ChangeText value={-0.5} />
            <ChangeText value={0} />
            <ChangeText value={0.004} />
          </div>
        ),
      },
      {
        label: '带箭头 · 三位小数',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'center' }}>
            <ChangeText value={3.2} arrow />
            <ChangeText value={-1.1} arrow />
            <ChangeText value={1.23456} digits={3} />
          </div>
        ),
      },
    ],
  },
  {
    name: 'PnlText',
    group: 'Quant',
    height: 150,
    summary: '盈亏文字：文字由调用方格式化好，方向由数值的符号定，涨跌色跟 data-updown。',
    provide:
      'value（数字或字符串，只用来定方向）与 children（格式化好的字：币种、位数、符号由调用方定）；tone 可以盖掉方向；as 可换成 strong。',
    use: '持仓盈亏、统计卡里的盈利与亏损额。涨跌幅用 ChangeText。',
    states: ['盈：pnl-up；亏：pnl-down；零或没有值：不着色。', '亏损额写成正数时传 tone="down"。'],
    dont: ['不要在件里拼币种与位数，由调用方传。', '不要用颜色以外没有符号或箭头的写法表达盈亏。'],
    owns: ['PnlText'],
    preview: [
      {
        label: '盈 · 亏 · 零 · 带箭头（数值是示例）',
        node: (
          <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'center' }}>
            <PnlText value="12.5">+12.5 USDT</PnlText>
            <PnlText value="-3">{'\u22123 USDT'}</PnlText>
            <PnlText value="0">0 USDT</PnlText>
            <PnlText value="8" arrow>
              +8.00
            </PnlText>
            <PnlText value="-8" arrow>
              {'\u22128.00'}
            </PnlText>
          </div>
        ),
      },
    ],
  },
]

const sectionStyle = [
  'display:flex',
  'flex-direction:column',
  'gap:var(--space-2)',
  'padding:var(--space-3)',
  'border-bottom:1px solid var(--line-100)',
].join(';')
const labelStyle = ['font:var(--text-caption) var(--font-sans)', 'color:var(--ink-300)', 'margin:0'].join(';')
const bodyStyle = [
  'margin:0',
  'background:var(--bg-100)',
  'color:var(--ink-200)',
  'font:var(--text-body) var(--font-sans)',
].join(';')

/** 一个件的预览页（不含第 1、2 行的标记与许可证头，由 ds-build.mjs 加）。 */
export function renderPreviewBody(spec: DsSpec): string {
  const sections = spec.preview
    .map(
      ({ label, node }) =>
        `<section style="${sectionStyle}"><p style="${labelStyle}">${label}</p>${renderToStaticMarkup(node)}</section>`,
    )
    .join('\n')
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${spec.name}</title></head>`,
    `<body style="${bodyStyle}">`,
    sections,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
