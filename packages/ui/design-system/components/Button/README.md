# Button

30 高的默认按钮，六种变体与三种尺寸；悬停提亮、按下缩到 0.97，禁用降到 45% 不透明度。

## Provide

### Button

其余属性透传给原生 button；type 默认 button，放进表单不会误提交。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `variant` | `'default' \| 'primary' \| 'danger' \| 'ghost' \| 'icon' \| 'link'` | `'default'` | primary 是实心浅色主按钮；danger 字色走危险色；icon 是 28 见方无边的图标钮。 |
| `size` | `'default' \| 'sm' \| 'icon'` | `'default'` | default 30 高；sm 26 高圆角 8；icon 28 见方。 |
| `asChild` | `boolean` | `false` | 渲染成子元素自己（链接、菜单触发器），不套一层 button。 |

### buttonVariants

返回类名的函数，给不是 button 的元素画成按钮（包着文件输入的 label 之类）。

| 属性 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `variant` | `同 Button` | — | 同上。 |
| `size` | `同 Button` | — | 同上。 |

## Composition

```
Button
```

## Keyboard

- `Tab`：聚焦，焦点环 2px
- `Enter / Space`：触发点击
