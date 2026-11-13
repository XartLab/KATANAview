# Popover

弹层：点触发器在旁边打开一块可以放内容、可以操作的小面板。

## Provide

PopoverTrigger 与 PopoverContent；内容里可以放表单与按钮。

## Use

一个控件的更多选项、小表单。要挡住整个界面的确认用 Dialog。

## States

- 收起（预览只摆触发器，弹层在服务端不渲染）；打开后焦点落进去，Esc 收起并还回焦点。

## Don't

- 不要在弹层里再开弹层。
