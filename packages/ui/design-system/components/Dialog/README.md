# Dialog

对话框：升起一块盖住界面的面板，要求用户先处理它。

## Provide

DialogTrigger（或代码控制 open）、DialogContent 里的标题 DialogTitle 与说明，关闭按钮的文字由 closeLabel 传。

## Use

需要确认的、会改变数据的、要打断用户的事。

## States

- 收起（预览只摆触发器）；打开后焦点圈在对话框里，Esc 关闭并还回焦点。

## Don't

- 不要用对话框放不重要的通知。
- 对话框必须有标题。
