## Why

CERE-357 的 TanStack 初评（Multica 评论 2026-09-06）核实仓库声明了 15 个 `@tanstack/*` 依赖，但仓库级 grep 显示只有 `app/providers.tsx` 一个文件消费其中 2 个包（`react-query` 挂载了 `QueryClientProvider` 但零查询消费、`react-devtools`），其余 13 个包零 import。`docs/compatibility/status.md` 差距 #10 已独立记录此为"死依赖"。

同时，`components/backtest/registry-manager.tsx`（`/lab/manage` 因子与策略管理页）存在一个已确认的真实缺陷：参数/权重 JSON 文本框校验失败时，`parseJson()` 静默回退到旧值，但 `save()` 仍照常提交并显示"已保存，新版本已生成"——用户编辑的内容在校验失败时被静默丢弃，且收到虚假成功反馈。该页面手写的 fetch 生命周期也没有请求去重/取消，重复点击"刷新"可能产生乱序覆盖；Save/Archive 按钮没有 pending 态禁用，可双击产生重复请求。

## What Changes

- `components/backtest/registry-manager.tsx` 的因子/策略列表读取、创建、更新、归档改用 `@tanstack/react-query`（`useQuery` + `useMutation` + `invalidateQueries`），替换手写 `useEffect`/`useState` 生命周期，获得请求去重、取消、pending/error 状态和乐观按钮禁用。
- 因子/策略编辑表单改用 `@tanstack/react-form`，参数/权重 JSON 字段增加 `onChange` 校验器：校验失败时阻断提交并显示行内错误，不再静默丢弃用户输入或显示虚假成功提示。
- 新增 `components/backtest/use-vbt-registry.ts` 承载 query key、`useQuery`/`useMutation` 封装，供组件与测试复用。
- 新增回归测试 `components/backtest/registry-manager.test.tsx`，锁定"无效 JSON 阻断保存"和"保存后列表通过 query 缓存更新"两条行为。
- 产出仓库级 TanStack 生态消费者审计矩阵：`docs/research/tanstack-adoption/adoption-matrix.md`。

**Non-goals：** 不迁移 Router/Start、不替换 Next.js；不改动 `app/lab/page.tsx`（CERE-358 owned）、`app/settings/**`、终端任一区域、TradingView 两条 worker 路径、订单流引擎、账户/行情权威、OpenAlice 迁移或全局主题；不引入 Table/Virtual（当前 registry 列表条目数量小，矩阵中记录为下一前沿，待列表规模证据出现后再评估）；不移除仍未接线的 `@tanstack/db`/`charts`/`markdown`/`highlight`/`hotkeys` 等依赖声明（移除属于依赖治理决定，超出本 change 的产品接线范围，留给矩阵中的 owner 分派）。

## Capabilities

### New Capabilities

- `registry-manager-server-state`：因子/策略 registry 页面的服务端状态生命周期（加载、保存、归档的 pending/error/一致性语义）与表单校验阻断行为。

### Modified Capabilities

无。仓库当前没有覆盖此页面的已归档 OpenSpec capability。

## Impact

- `components/backtest/registry-manager.tsx`：内部实现改写，外部 DOM 结构、CSS class、可访问性属性（`role="tab"`、`aria-selected`、`aria-label`）保持不变，避免影响 `app/lab/manage/registry.css` 或未来可访问性测试。
- `lib/vbt-client.ts`：不修改；`use-vbt-registry.ts` 只做薄封装。
- `app/providers.tsx`：不修改；复用现有根级 `QueryClientProvider`。
- 新增测试文件，不影响其他面板或终端测试基线。
