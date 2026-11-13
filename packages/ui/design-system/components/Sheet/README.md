# Sheet

贴着窗口一边滑出来的面板，行为同对话框（Radix Dialog）：Esc 关、焦点锁在里面、点背板关、关了焦点回打开前拿着它的元素。左右宽 360，上下最高半屏。

## Provide

### Sheet

其余属性透传给 Radix Dialog.Root。

### SheetContent

其余属性透传给 Radix Dialog.Content。要有 SheetTitle（读屏靠它报名字），不想显示就加 sr-only。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `side` | `'right' \| 'left' \| 'top' \| 'bottom'` | `'right'` | 贴哪一边；入场从那一边滑进来。 |
| `closeLabel` | `string` | — | 给了就在右上角画关闭钮，读屏读这个名字。 |

### SheetHeader / SheetBody / SheetFooter / SheetTitle / SheetDescription

## Composition

```
Sheet
  SheetTrigger
  SheetContent
    SheetHeader
      SheetTitle
      SheetDescription
    SheetBody
    SheetFooter
      SheetClose
```

## Keyboard

- `Tab`：焦点在抽屉里走一圈，不会出去
- `Esc`：关闭，焦点回触发器
