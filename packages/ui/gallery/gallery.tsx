// SPDX-License-Identifier: AGPL-3.0-only
import { Info, Plus } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Input,
  MultiSelect,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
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
} from '../src/index'
import { ChangeText, PnlText, formatPrice } from '../src/quant'

// 组件框架的样板间：每个件的各个状态摆在一页上，改 token 或件的样子在这页一眼看全（配合开发服务器的 token 热更新）。
// 悬停、按下、键盘焦点三个瞬时状态没法静态摆出来：直接用鼠标和 Tab 键去碰页上的件，e2e/ui-gallery.spec.ts 量它们的计算样式。
// 数据和文案都是演示用的。

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="gal-sec" data-gallery={id} aria-label={title}>
      <h2>{title}</h2>
      {children}
      {note ? <p className="gal-note">{note}</p> : null}
    </section>
  )
}

const VARIANTS = ['default', 'primary', 'danger', 'ghost', 'link'] as const
const TIMEFRAMES = [
  ['d', '日'],
  ['w', '周'],
  ['m', '月'],
] as const
const COLUMNS = [
  ['name', '名称'],
  ['value', '值'],
  ['line', '线形图'],
  ['volume', 'Volume'],
] as const

function Buttons() {
  return (
    <Section
      id="button"
      title="Button 按钮"
      note="变体 × 默认 / 禁用；悬停提亮、按下再深一档并缩到 0.97，Tab 到它有焦点环。"
    >
      {VARIANTS.map((variant) => (
        <div className="gal-row" key={variant}>
          <Button variant={variant}>{variant}</Button>
          <Button variant={variant} disabled>
            {variant} 禁用
          </Button>
          <Button variant={variant} size="sm">
            {variant} sm
          </Button>
          <Button variant={variant} size="icon" aria-label={`${variant} 图标`}>
            <Plus />
          </Button>
        </div>
      ))}
      <div className="gal-row">
        <Button variant="icon" size="icon" aria-label="图标按钮">
          <Plus />
        </Button>
        <Button variant="icon" size="icon" disabled aria-label="图标按钮 禁用">
          <Plus />
        </Button>
        <Button>
          <Plus />
          带图标
        </Button>
      </div>
    </Section>
  )
}

function Fields() {
  const [timeframe, setTimeframe] = useState<string | null>('d')
  const [toolbar, setToolbar] = useState<string | null>('w')
  const [volume, setVolume] = useState(40)
  const [committed, setCommitted] = useState(40)
  const [range, setRange] = useState([20, 70])
  const [columns, setColumns] = useState<string[]>(['name'])
  const [kind, setKind] = useState('line')
  return (
    <Section
      id="fields"
      title="Input 输入 · Select 下拉 · ToggleGroup 分段 · Slider 滑块 · MultiSelect 多选"
      note="滑块：拖动跟手，松手 settle 弹簧吸附到步进；键盘 ← → 走一格。分段 sm 的选中块跟着滑。多选点一项只切这一项，列表不收。"
    >
      <div className="gal-row">
        <Input aria-label="输入" placeholder="默认" style={{ width: 160 }} />
        <Input aria-label="输入 sm" size="sm" placeholder="sm" style={{ width: 120 }} />
        <Input aria-label="输入 禁用" disabled defaultValue="禁用" style={{ width: 120 }} />
        <Input aria-label="输入 有值" defaultValue="1,234.50" style={{ width: 120 }} />
      </div>
      <div className="gal-row">
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger aria-label="图表类型" style={{ width: 160 }}>
            <SelectValue>{{ line: '折线', candles: 'K 线', bars: '美国线' }[kind]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="line">折线</SelectItem>
            <SelectItem value="candles">K 线</SelectItem>
            <SelectItem value="bars">美国线</SelectItem>
          </SelectContent>
        </Select>
        <Select value="">
          <SelectTrigger aria-label="还没选" style={{ width: 160 }}>
            <SelectValue placeholder="还没选" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">甲</SelectItem>
          </SelectContent>
        </Select>
        <Select value="a" disabled>
          <SelectTrigger aria-label="禁用的下拉" style={{ width: 160 }}>
            <SelectValue>甲</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="a">甲</SelectItem>
          </SelectContent>
        </Select>
        <MultiSelect
          values={columns}
          options={COLUMNS}
          onValuesChange={setColumns}
          empty="隐藏"
          label="显示的列"
          separator="、"
          width={160}
        />
      </div>
      <div className="gal-row">
        <ToggleGroup value={timeframe} onValueChange={setTimeframe} aria-label="周期（设置页样式）">
          {TIMEFRAMES.map(([id, text]) => (
            <ToggleGroupItem key={id} value={id}>
              {text}
            </ToggleGroupItem>
          ))}
          <ToggleGroupItem value="off" disabled>
            禁用
          </ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup variant="sm" value={toolbar} onValueChange={setToolbar} aria-label="周期（工具条样式）">
          {TIMEFRAMES.map(([id, text]) => (
            <ToggleGroupItem key={id} value={id}>
              {text}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="gal-row">
        <div className="gal-slider">
          <Slider
            value={[volume]}
            min={0}
            max={100}
            step={10}
            thumbLabels={['音量']}
            onValueChange={(next) => setVolume(next[0])}
            onValueCommit={(next) => setCommitted(next[0])}
          />
          <output data-testid="slider-value">{volume}</output>
          <output data-testid="slider-committed">{committed}</output>
        </div>
        <div className="gal-slider">
          <Slider value={range} min={0} max={100} thumbLabels={['起', '止']} onValueChange={(next) => setRange(next)} />
        </div>
        <div className="gal-slider">
          <Slider value={[30]} disabled thumbLabels={['禁用的滑块']} onValueChange={() => {}} />
        </div>
      </div>
    </Section>
  )
}

function Boxes() {
  const [on, setOn] = useState(true)
  return (
    <Section
      id="checkbox-switch"
      title="Checkbox 勾选 · Switch 开关"
      note="选中 / 未选中 / 禁用 / 错误（aria-invalid）。"
    >
      <div className="gal-row">
        <label className="gal-label">
          <Checkbox aria-label="未勾" /> 未勾
        </label>
        <label className="gal-label">
          <Checkbox defaultChecked aria-label="已勾" /> 已勾
        </label>
        <label className="gal-label">
          <Checkbox disabled aria-label="禁用" /> 禁用
        </label>
        <label className="gal-label">
          <Checkbox disabled defaultChecked aria-label="禁用已勾" /> 禁用已勾
        </label>
        <label className="gal-label">
          <Checkbox aria-invalid aria-label="错误" /> 错误
        </label>
      </div>
      <div className="gal-row">
        <label className="gal-label">
          <Switch checked={on} onCheckedChange={setOn} aria-label="受控开关" /> 受控（{on ? '开' : '关'}）
        </label>
        <label className="gal-label">
          <Switch aria-label="关" /> 关
        </label>
        <label className="gal-label">
          <Switch defaultChecked aria-label="开" /> 开
        </label>
        <label className="gal-label">
          <Switch disabled aria-label="禁用关" /> 禁用关
        </label>
        <label className="gal-label">
          <Switch disabled defaultChecked aria-label="禁用开" /> 禁用开
        </label>
      </div>
    </Section>
  )
}

function Overlays() {
  const [grid, setGrid] = useState(true)
  const [mode, setMode] = useState('normal')
  const [ctxGrid, setCtxGrid] = useState(true)
  // 每个菜单项的 onSelect 被调了几次：浏览器测试断言「选一次就是一次」（Radix 的 pointerup 选中加后到的 click 曾经会叫两次）。
  const [calls, setCalls] = useState<Record<string, number>>({})
  const called = (name: string) => () => setCalls((all) => ({ ...all, [name]: (all[name] ?? 0) + 1 }))
  return (
    <Section
      id="overlays"
      title="Tooltip 提示 · Popover 弹层 · Dialog 对话框 · DropdownMenu 菜单 · ContextMenu 右键菜单"
      note="菜单：↓ 走到「更多」按 → 开二级菜单、← 关；二级菜单最多一层。"
    >
      <TooltipProvider>
        <div className="gal-row">
          <Tooltip defaultOpen>
            <TooltipTrigger asChild>
              <Button size="icon" variant="ghost" aria-label="说明">
                <Info />
              </Button>
            </TooltipTrigger>
            <TooltipContent>封板率 = 封住的 ÷ 触及涨停的</TooltipContent>
          </Tooltip>

          <Popover>
            <PopoverTrigger asChild>
              <Button>弹层</Button>
            </PopoverTrigger>
            <PopoverContent align="start">
              <PopoverHeader>
                <PopoverTitle>取数口径</PopoverTitle>
                <PopoverDescription>交易日没选时，按数据集默认的最近一个交易日取。</PopoverDescription>
              </PopoverHeader>
            </PopoverContent>
          </Popover>

          <Dialog>
            <DialogTrigger asChild>
              <Button>对话框</Button>
            </DialogTrigger>
            <DialogContent closeLabel="关闭">
              <DialogHeader>
                <DialogTitle>恢复默认布局</DialogTitle>
              </DialogHeader>
              <DialogBody>
                <DialogDescription>这块看板会回到模板的排法，你加的格子会被移除。</DialogDescription>
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild>
                  <Button>取消</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button variant="primary">恢复</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <TriggerlessDialog />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>菜单</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>看板</DropdownMenuLabel>
              <DropdownMenuItem onSelect={called('添加组件')}>
                添加组件 <DropdownMenuShortcut>A</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem>编辑布局</DropdownMenuItem>
              <DropdownMenuItem disabled>已禁用的一项</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={grid} onCheckedChange={setGrid}>
                显示网格
              </DropdownMenuCheckboxItem>
              <DropdownMenuRadioGroup value={mode} onValueChange={setMode}>
                <DropdownMenuRadioItem value="normal">正常</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dense">紧凑</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>更多</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem>导出为图片</DropdownMenuItem>
                  <DropdownMenuItem>导出为 CSV</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem variant="danger">删除看板</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div className="gal-ctx" data-gallery-ctx>
                右键这里
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent aria-label="面板菜单">
              <ContextMenuLabel>面板</ContextMenuLabel>
              <ContextMenuItem onSelect={called('克隆面板')}>
                克隆面板 <ContextMenuShortcut>C</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem disabled>已禁用的一项</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuCheckboxItem checked={ctxGrid} onCheckedChange={setCtxGrid}>
                显示网格
              </ContextMenuCheckboxItem>
              <ContextMenuSub>
                <ContextMenuSubTrigger>更多</ContextMenuSubTrigger>
                <ContextMenuSubContent aria-label="更多">
                  <ContextMenuItem onSelect={called('导出为图片（右键）')}>导出为图片</ContextMenuItem>
                  <ContextMenuItem>导出为 CSV</ContextMenuItem>
                </ContextMenuSubContent>
              </ContextMenuSub>
            </ContextMenuContent>
          </ContextMenu>
          <output data-gallery-calls>{JSON.stringify(calls)}</output>
        </div>
      </TooltipProvider>
    </Section>
  )
}

function Navigation() {
  return (
    <Section
      id="tabs-accordion"
      title="Tabs 页签 · Accordion 折叠"
      note="页签的选中块是一块跟着滑的底（弹簧）；折叠高度从 0 长出来。"
    >
      <div className="gal-row">
        <Tabs defaultValue="gainers">
          <TabsList>
            <TabsTrigger value="gainers">涨幅榜</TabsTrigger>
            <TabsTrigger value="amount">成交额榜</TabsTrigger>
            <TabsTrigger value="turnover">换手榜</TabsTrigger>
            <TabsTrigger value="off" disabled>
              已禁用
            </TabsTrigger>
          </TabsList>
          <TabsContent value="gainers">涨幅榜的内容</TabsContent>
          <TabsContent value="amount">成交额榜的内容</TabsContent>
          <TabsContent value="turnover">换手榜的内容</TabsContent>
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
      <Accordion type="single" collapsible defaultValue="a" className="gal-wide">
        <AccordionItem value="a">
          <AccordionTrigger>数据从哪来</AccordionTrigger>
          <AccordionContent>A 股公开数据连接，取不到时写原因，不放样本数据。</AccordionContent>
        </AccordionItem>
        <AccordionItem value="b">
          <AccordionTrigger>多久更新一次</AccordionTrigger>
          <AccordionContent>盘中按数据集各自的间隔刷新，盘后停在收盘。</AccordionContent>
        </AccordionItem>
      </Accordion>
    </Section>
  )
}

/** 量化层（@katanaview/ui/quant）：涨跌色跟根上的 data-updown，方向不只靠颜色。数值都是示例，不是行情。 */
function Quant() {
  return (
    <Section
      id="quant"
      title="Quant 量化层 · ChangeText 涨跌幅 · PnlText 盈亏 · formatPrice"
      note="数值都是示例。根元素设 data-updown='cn' 时涨跌色互换（红涨绿跌）；文字自带符号，可选再加箭头。"
    >
      <div className="gal-row">
        <ChangeText data-testid="quant-up" value={1.234} />
        <ChangeText data-testid="quant-down" value={-0.5} />
        <ChangeText data-testid="quant-flat" value={0} />
        <ChangeText data-testid="quant-arrow-up" value={3.2} arrow />
        <ChangeText data-testid="quant-arrow-down" value={-1.1} arrow />
        <PnlText data-testid="quant-pnl-up" value="12.5">
          +12.5 USDT
        </PnlText>
        <PnlText data-testid="quant-pnl-down" value="-3">
          {'\u22123 USDT'}
        </PnlText>
      </div>
      <div className="gal-row">
        <span data-testid="quant-price-ashare">{formatPrice(1688, { tick: 0.01 })}</span>
        <span data-testid="quant-price-future">{formatPrice(4500.25, { tick: 0.25 })}</span>
        <span data-testid="quant-price-crypto">{formatPrice(0.00000123, { tick: 1e-8 })}</span>
      </div>
    </Section>
  )
}

export function Gallery({ theme }: { theme: 'console' | 'graphite' }) {
  return (
    <main className="gal" data-gallery-theme={theme}>
      <header className="gal-head">
        <h1>@katanaview/ui</h1>
        <p>组件框架展示页 · {theme === 'console' ? 'Console' : 'Graphite'} · 演示数据</p>
      </header>
      <Buttons />
      <Fields />
      <Boxes />
      <Overlays />
      <Navigation />
      <Quant />
    </main>
  )
}

/** 代码打开的对话框（没有 DialogTrigger）：应用里大多数对话框是这样开的，焦点回位靠 DialogContent 记下的打开前焦点。 */
function TriggerlessDialog() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>代码开的对话框</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel="关闭">
          <DialogHeader>
            <DialogTitle>由代码打开</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <DialogDescription>没有触发器；关掉以后焦点回到打开前的按钮。</DialogDescription>
            <input aria-label="示例输入" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button>带提示的按钮</Button>
              </TooltipTrigger>
              <TooltipContent>对话框里的提示</TooltipContent>
            </Tooltip>
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button>取消</Button>
            </DialogClose>
            <DialogClose asChild>
              <Button variant="primary">确定</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
