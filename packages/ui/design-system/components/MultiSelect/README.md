# MultiSelect

多选下拉：弹层加勾选，触发器写已选项的名字。

## Provide

values、options（[id, 显示的字]）、onValuesChange，以及 empty、separator 这两段文案。

## Use

从一组选项里选任意几个，如表格显示哪些列。

## States

- 一个都没选：写 empty。
- 已选若干：按选项的顺序写名字，separator 隔开。
- 点一项只切这一项，列表不收。

## Don't

- 不要在包里写死分隔符与空态文案，由调用方传。
