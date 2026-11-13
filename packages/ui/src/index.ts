// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/ui 的出口：应用只从这里引（dependency-cruiser 的 ui-only-via-entry）。样式走 `@katanaview/ui/tokens.css` 与 `@katanaview/ui/ui.css`，
// 动效参数走 `@katanaview/ui/motion`。

export { cn } from './lib/cn'
export { focusRing, focusRingInset } from './lib/focus'
export { useHoverOpen } from './lib/hover-open'
export { InlineOverlays } from './lib/overlay'

export { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './primitives/accordion'
export { Button, buttonVariants } from './primitives/button'
export { Checkbox } from './primitives/checkbox'
export { menuContainerClass, menuRowClass, menuSeparatorClass } from './primitives/menu-parts'
export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPortal,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from './primitives/context-menu'
export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from './primitives/dialog'
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './primitives/dropdown-menu'
export { useMenuParts } from './primitives/menu-any'
export { MenuCheckColumn, MenuItemHint, MenuItemIcon, MenuItemLabel } from './primitives/menu-parts'
export {
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from './primitives/popover'
export { Input, inputVariants } from './primitives/input'
export {
  Select,
  SelectArrow,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  selectItemClass,
  selectTriggerVariants,
} from './primitives/select'
export { Slider } from './primitives/slider'
export { Switch } from './primitives/switch'
export { Tabs, TabsContent, TabsList, TabsTrigger, tabsListVariants } from './primitives/tabs'
export { ToggleGroup, ToggleGroupItem, toggleGroupVariants, toggleItemVariants } from './primitives/toggle-group'
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, tooltipContentClass } from './primitives/tooltip'
export { MultiSelect } from './patterns/multi-select'

// KATANA 自有件（#1860 从 src/ui 搬来）：读数、状态灯、点阵、快捷键方块、徽标、滚动数字、数字框、日期时间框、加载骨架。
export { DotMatrix, DOT_PITCH, DOT_SIZE } from './katana/dot-matrix'
export { Lcd, type LcdTone } from './katana/lcd'
export { Led, LINK_GROUPS, type LedState, type LinkGroup } from './katana/led'
export { Kbd } from './katana/kbd'
export { BadgeGroup, type BadgeItem } from './katana/badge'
export { RollingText, rollSlots } from './katana/rolling-text'
export { NumberInput } from './katana/number-input'
export { DateTimeInput, type DateTimeLabels } from './katana/date-time-input'
export { Skeleton } from './katana/skeleton'
export { Loading, LoadingBoundary } from './katana/loading'
export { LoadingView, type LoadingTexts } from './katana/loading-view'
export type { LoadingPhase } from './katana/loading-gate'
