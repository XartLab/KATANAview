// SPDX-License-Identifier: AGPL-3.0-only
import { ChevronDown, Info } from 'lucide-react'
import { useState } from 'react'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './components/ui/accordion'
import { Button } from './components/ui/button'
import { Checkbox } from './components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from './components/ui/popover'
import { Switch } from './components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './components/ui/tooltip'

// 试做页的第二块：shadcn 的九个基础件，行为底座是 Radix，再由 animate-ui 的命令把底座换成带动效的那一套
//（npx @animate-ui/cli animate all，2026-11-11 跑的）。颜色全走我们的 token，所以上面的配色切换对它们同样生效。
// 文案是演示用的。

const ROWS: readonly (readonly [string, string, number, string])[] = [
  ['贵州茅台', '1,569.73', 0.3, '1.7B'],
  ['宁德时代', '261.62', -1.32, '279.9M'],
  ['中芯国际', '83.72', 4.0, '89.6M'],
  ['平安银行', '11.51', 0.26, '12.3M'],
]

export function Showcase() {
  const [sync, setSync] = useState(true)
  const [cols, setCols] = useState(true)
  return (
    <TooltipProvider>
      <div className="grid w-full max-w-[920px] grid-cols-1 gap-6 md:grid-cols-2">
        <section className="flex flex-col gap-4 rounded-xl border border-line bg-surface-1 p-4">
          <h3 className="m-0 text-[11px] font-medium tracking-wider text-ink-3">按钮 · 菜单 · 对话框 · 提示</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm">主要</Button>
            <Button size="sm" variant="secondary">
              次要
            </Button>
            <Button size="sm" variant="outline">
              描边
            </Button>
            <Button size="sm" variant="ghost">
              幽灵
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline">
                  更多 <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-52">
                <DropdownMenuLabel>看板</DropdownMenuLabel>
                <DropdownMenuItem>
                  添加组件 <DropdownMenuShortcut>A</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  编辑布局 <DropdownMenuShortcut>E</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem checked={cols} onCheckedChange={(value) => setCols(value === true)}>
                  显示成交额列
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Dialog>
              <DialogTrigger asChild>
                <Button size="sm" variant="outline">
                  对话框
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                  <DialogTitle>恢复默认布局</DialogTitle>
                  <DialogDescription>这块看板会回到模板的排法，你加的格子会被移除。</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button size="sm" variant="ghost">
                      取消
                    </Button>
                  </DialogClose>
                  <DialogClose asChild>
                    <Button size="sm">恢复</Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline">
                  弹层
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-60 text-[12px] text-ink-2">
                交易日没选时，按数据集默认的最近一个交易日取。
              </PopoverContent>
            </Popover>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label="说明">
                  <Info />
                </Button>
              </TooltipTrigger>
              <TooltipContent>封板率 = 封住的 ÷ 触及涨停的</TooltipContent>
            </Tooltip>
          </div>
          <div className="flex flex-col gap-2.5 text-[13px] text-ink-2">
            <label className="flex items-center justify-between gap-3">
              组内同步品种
              <Switch checked={sync} onCheckedChange={setSync} />
            </label>
            <label className="flex items-center gap-2.5">
              <Checkbox defaultChecked /> 只看主板
            </label>
            <label className="flex items-center gap-2.5">
              <Checkbox /> 排除 ST
            </label>
          </div>
        </section>
        <section className="flex flex-col gap-4 rounded-xl border border-line bg-surface-1 p-4">
          <h3 className="m-0 text-[11px] font-medium tracking-wider text-ink-3">页签 · 表格 · 折叠</h3>
          <Tabs defaultValue="gainers">
            <TabsList>
              <TabsTrigger value="gainers">涨幅榜</TabsTrigger>
              <TabsTrigger value="amount">成交额榜</TabsTrigger>
              <TabsTrigger value="turnover">换手榜</TabsTrigger>
            </TabsList>
            {(['gainers', 'amount', 'turnover'] as const).map((tab, shift) => (
              <TabsContent key={tab} value={tab}>
                <table className="w-full border-collapse font-mono text-[12px] tabular-nums">
                  <tbody>
                    {[...ROWS.slice(shift), ...ROWS.slice(0, shift)].map(([name, last, change, amount]) => (
                      <tr key={name} className="border-b border-line last:border-0">
                        <td className="h-[26px] font-sans text-ink">{name}</td>
                        <td className="text-right text-ink">{last}</td>
                        <td className={`text-right ${change >= 0 ? 'text-[var(--pnl-up)]' : 'text-[var(--pnl-down)]'}`}>
                          {change >= 0 ? '+' : ''}
                          {change.toFixed(2)}%
                        </td>
                        {cols ? <td className="text-right text-ink-3">{amount}</td> : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TabsContent>
            ))}
          </Tabs>
          <Accordion type="single" collapsible defaultValue="a" className="text-[13px]">
            <AccordionItem value="a">
              <AccordionTrigger>数据从哪来</AccordionTrigger>
              <AccordionContent className="text-ink-3">A 股公开数据连接，取不到时写原因，不放样本数据。</AccordionContent>
            </AccordionItem>
            <AccordionItem value="b">
              <AccordionTrigger>多久更新一次</AccordionTrigger>
              <AccordionContent className="text-ink-3">盘中按数据集各自的间隔刷新，盘后停在收盘。</AccordionContent>
            </AccordionItem>
          </Accordion>
        </section>
      </div>
    </TooltipProvider>
  )
}
