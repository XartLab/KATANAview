# Loading

加载状态机：500ms 内到了什么也不画；超过了出骨架，2s 说「仍在加载」，10s 转琥珀条加重试。

## Provide

texts（全部文字）与 pending；LoadingBoundary 管 Suspense；LoadingView 只画「在等」这一块。

## Use

面板、对话框里等数据的任何一块。

## States

- loading：骨架加说明；slow：仍在加载；timeout：琥珀条加重试。

## Don't

- 不要自己写计时；不要把取数写进它里面。
