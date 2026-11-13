# Tooltip

提示：悬停或聚焦一个控件时浮出来的一句说明。

## Provide

外层一个 TooltipProvider；TooltipTrigger 包住触发的控件，TooltipContent 里写一句话。

## Use

给图标按钮、被截断的文字补一句说明。

## States

- 触发器静止；悬停或聚焦后浮出提示。预览里下面一行是提示打开后的样子。

## Don't

- 提示里不放可点的东西，要放用 Popover。
- 重要的信息不要只放在提示里。
