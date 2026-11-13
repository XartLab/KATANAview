# ToggleGroup

分段：几个互斥的选项排成一排，选中块是一块跟着滑的底。

## Provide

value 与 onValueChange；每项一个 ToggleGroupItem；整组的 aria-label。

## Use

二到五个常用选项的切换，如周期。设置页用默认样式，工具条里用 sm。

## States

- 选中、未选、禁用项。
- 键盘 ← → 在项间走。

## Don't

- 超过五项换 Select。
