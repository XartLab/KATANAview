# TanStack 生态消费者审计矩阵

领域: KATANAview / TanStack 生态消费者审计与产品接线 · CERE-357 增量派发

审计基线：baseSha `d9580a8cb2a569ec6198ba461e726ad2996808a3`（origin/main）。方法：`Get-Content package.json` 程序化核对声明、仓库级 `grep -r '@tanstack/'` 核对真实 import、`pnpm view <pkg> dist-tags` 核对每个声明版本相对当前 npm `latest` 的位置。官方来源：<https://tanstack.com/libraries/react>、<https://tanstack.com/libraries>、<https://github.com/TanStack/table>、<https://github.com/TanStack/virtual>（主页曾直连超时，索引页可用）。

## 声明清单核验

`package.json` dependencies 13 个 + devDependencies 2 个 = **15 个**（此前 Multica 评论口径的"17个"有误，已在本轮评论中更正）。全部 15 个声明版本经 `pnpm view` 核对均等于当前 npm `latest`，无版本漂移；`@tanstack/react-table@9.2.4` 是真实当前 GA（v9 主版本已发布并 GA，非笔误——`table-core@9.2.4` 依赖 `@tanstack/react-store`，印证 v9 的 store 化重写，不是仍在用 v8 文档能覆盖的 API）。

全仓库级 `grep -r '@tanstack/' --include='*.ts' --include='*.tsx'` 的唯一命中文件是 `app/providers.tsx`。其余全部包零 import——与仓库既有独立文档结论一致（`docs/compatibility/status.md` 差距 #10："死依赖 @tanstack/* 零 import → 移除"；`docs/architecture/TRADING_PLATFORM_WHEELS.md`："不把 @tanstack/db 当作持久化层：没有使用配置，也没有 server DB/driver/migration"）。

## 矩阵

| 包 | 声明/解析版本 | 真实 import | 可达产品入口 | 现状 | 重复本地逻辑 | 缺失消费者/证据缺口 | 具体用户收益 | 兼容/成熟度不确定性 | 优先级 | Owner path | 验收 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `@tanstack/react-query` | 5.102.8（=latest） | 是——`app/providers.tsx` 挂载 `QueryClientProvider`；本轮新增 `components/backtest/use-vbt-registry.ts` 消费 | `/lab/manage`（本轮已接线）；其余面板（`positions-orders.tsx`、`vbt-*` 面板）仍手写 fetch 生命周期 | **本轮已接线**：registry 列表/保存/归档全部走 `useQuery`/`useMutation` | 修复前：`registry-manager.tsx` 手写 `useEffect`+`useState` 生命周期，无去重/取消 | 其余消费 `lib/vbt-client.ts`/`lib/kd-feed.ts` 的手写 fetch 面板未迁移，是本 change 之后的下一前沿 | 请求去重/取消、pending/error 分离、保存后缓存自动一致，不再需要手动"刷新" | v5 API 稳定；已验证 `isPending`/`isError`/`invalidateQueries`/`mutate` 与 v5.90.3 官方文档一致 | **P0（已交付）** | `components/backtest/registry-manager.tsx`、`use-vbt-registry.ts` | 3 条回归测试（本轮新增）+ `pnpm build` + 浏览器 QA（见收尾章节） |
| `@tanstack/react-devtools` | 0.10.12（=latest） | 是——`app/providers.tsx` | 仅开发态浮层 | 已接线，无问题 | 无 | 无 | 开发期可见 query 状态 | 无 | 已完成，无需动作 | `app/providers.tsx` | 现状即验收 |
| `@tanstack/react-query-devtools` | 5.102.8（=latest） | 是——`app/providers.tsx` | 仅开发态浮层 | 已接线，无问题 | 无 | 无 | 开发期可见 query 缓存 | 无 | 已完成，无需动作 | `app/providers.tsx` | 现状即验收 |
| `@tanstack/react-form` | 1.33.5（=latest） | **本轮新增**——`registry-manager.tsx` 的 `FactorForm`/`StrategyForm` | `/lab/manage` | **本轮已接线**：字段级 JSON 校验替换 `parseJson()` 静默回退 | 修复前：`parseJson()` try/catch 静默丢弃无效编辑但仍提交"已保存" | `/settings` 的表单（若存在保存链路）、其他管理表单尚未评估——超出本轮 owned paths | 校验失败阻断提交+行内错误，不再有虚假成功反馈 | v1 API（`useForm`/`form.Field`/`validators.onChange`/`form.Subscribe`）已经 context7 核对，`handleSubmit` 校验失败时不调用 `onSubmit` | **P0（已交付）** | 同上 | 同上 |
| `@tanstack/react-table` | 9.2.4（=latest，v9 GA） | 否 | 无 | 死依赖 | 无（registry 列表是手写 button 列表，非表格） | `/lab/manage` 列表条目数量目前小（因子/策略各数十条量级），尚未构成"大列表不可用"的实测证据；`app/lab` gallery 6 项也不构成表格场景 | 若未来 registry/watchlist 列表增长到需要排序/筛选/分栏，v9（store 化重写）提供 headless 排序/筛选/分组 | **高**——v9 是 2025 年才 GA 的主版本重写，官方 v8→v9 迁移指南与本仓库现有心智模型（v8 时代教程）不同源，必须先读 v9 实际文档而非套用记忆中的 v8 API | P1（下一前沿，未实施） | 待派：`/lab/manage` 列表转表格，或未来 watchlist/结果表 | 需求：列表规模证据（数据来源：vbt.pro registry 增长）+ 排序/筛选真实用户请求 |
| `@tanstack/react-virtual` | 3.14.10（=latest） | 否 | 无 | 死依赖 | 无 | 同上，配合 Table 使用；当前无已知超长列表（终端面板的虚拟滚动如有需求，属终端只读区域，本轮不得触碰） | 大列表（成百上千行）保持渲染性能 | 低——API 长期稳定 | P1（与 Table 同批评估，未实施） | 同上 | 同上 |
| `@tanstack/react-pacer` | 0.23.0（=latest） | 否 | 无 | 死依赖 | `lib/kd-feed.ts`、多个面板存在手写节流/防抖模式（订单流引擎，终端只读区域，本轮未逐一清点） | 非终端侧目前没有搜索框/过滤输入需要防抖——`registry-manager.tsx` 无搜索框 | 若未来加搜索/过滤输入，可替代手写 `setTimeout` 防抖 | 低——API 简单直接 | P2（无当前非终端消费者，待场景出现） | 未分配 | 需要先出现真实防抖/节流需求 |
| `@tanstack/hotkeys` + `@tanstack/react-hotkeys` | 0.8.0 / 0.10.0（均=latest） | 否 | 无 | 死依赖 | 终端已有独立热键分发（`components/terminal/*` 的全局交易热键，见 `unify-execution-gateway`），**终端为只读禁区**，本轮不评估是否替换 | 非终端页面（`/lab/manage`）目前无快捷键需求 | 若终端热键作用域/冲突治理成为议题，可作为候选，但需先与 Execution Gateway 的现有热键契约核对，不能引入第二套热键权威 | 中——需先确认是否与终端现有热键系统冲突，涉及交易安全边界，不属于本轮非终端范围 | P3（终端范围，本轮禁止触碰） | 不在本轮 owner 范围 | 需终端 owner 评估 |
| `@tanstack/db` | 0.8.7（=latest） | 否 | 无 | 死依赖 | 无——`docs/architecture/TRADING_PLATFORM_WHEELS.md` 已裁定"不把 `@tanstack/db` 当作持久化层" | 无消费者，且已有明确架构裁决（Drizzle + SQLite/PostgreSQL 是唯一 ORM/持久化路线） | 无——与 `TRADING_PLATFORM_WHEELS.md` 的既定选型冲突 | 高——该包定位是本地优先响应式集合，与仓库账本一致性/事务要求（`decimal.js`、append-only events）不匹配 | **建议移除声明**（依赖治理决定，超出本轮产品接线范围） | 未分配——需 coordinator 裁定是否移除 | `docs/compatibility/status.md` 差距 #10 已记录 |
| `@tanstack/react-db` | 0.3.7（=latest） | 否 | 无 | 死依赖 | 同上 | 同上 | 同上 | 同上 | **建议移除声明** | 同上 | 同上 |
| `@tanstack/react-store` | 0.11.1（=latest） | 否（仅作为 `react-form`/`react-table`/`react-hotkeys`/`react-pacer` 的间接依赖） | 无直接消费 | 传递依赖，非死依赖 | 无 | 无——不需要直接消费者，它是其余包的内部实现细节 | 无需直接接入 | 无 | 无需动作（间接依赖） | 不适用 | 不适用 |
| `@tanstack/charts` | 0.16.0（=latest） | 否 | 无 | 死依赖 | 仓库已用 `recharts`（真实消费：`components/backtest/equity-curve.tsx`、`monthly-heatmap.tsx` 等）覆盖回测图表场景 | 无独立消费者；与 `recharts` 功能重叠，替换需要充分理由（`recharts` 已工作且被验收） | 无明确收益——重复轮子，AGENTS.md delivery rule 禁止"顺手引入平行库" | 中——0.x 版本（0.16.0），比 `recharts`（已在 v3 稳定）更不成熟 | **建议保留声明但不接入**，除非未来有 `recharts` 无法满足的具体图表需求 | 不适用 | 不适用 |
| `@tanstack/markdown` | 0.0.13（=latest） | 否 | 无 | 死依赖 | 无 | 无已知 markdown 渲染消费者（README/`说明`字段是纯文本 textarea，非 markdown 渲染） | 若未来 `/lab` 或研究文档需要渲染 markdown 内容，可评估；当前无此产品入口 | 高——0.0.x 版本，处于早期阶段，官方生态列表中 markdown 包成熟度最低 | P3（无当前消费者） | 未分配 | 需要先出现 markdown 渲染的产品需求 |
| `@tanstack/highlight` | 0.0.10（=latest） | 否 | 无 | 死依赖 | 无 | 无代码高亮消费场景（`registry-manager.tsx` 的表达式输入是纯 textarea，非语法高亮编辑器） | 若未来给"安全表达式"输入加语法高亮，可评估；当前 AST 白名单校验在服务端，前端无高亮需求的产品验收标准 | 高——0.0.x 版本，早期阶段 | P3（无当前消费者） | 未分配 | 需要先出现代码高亮的产品需求 |

## 官方生态中尚未声明、本轮评估为当前不适用的候选

- **TanStack Router / TanStack Start**：架构迁移级别的候选，替换 Next.js 路由不在本轮或 CERE-357 授权范围内（用户明确排除）。不建议引入。
- **TanStack Ranger / TanStack Config**：仓库无滑块/范围选择器消费场景（Ranger）；Config 是内部工具链，不适用于产品代码。均无当前证据支持引入。

## 本轮交付范围内的结论

1. **P0 已交付**：`react-query` + `react-form` 在 `/lab/manage`（`components/backtest/registry-manager.tsx`）真实接线，修复已确认的"broken save feedback"缺陷（JSON 校验失败时静默丢弃编辑但显示虚假成功），并让手写 fetch 生命周期获得请求去重/取消/pending/error 语义。见 `openspec/changes/tanstack-adoption/`。
2. **P1 下一前沿（未实施，已记录验收契约）**：`react-table` + `react-virtual` 用于 registry 列表或未来 watchlist/结果表——当前列表规模不构成"不可用大列表"的实测证据，强行引入会违反"不得以依赖数量冒充现代化"的红线；触发条件写入本文件供下一轮领用。
3. **P2/P3（无当前消费者，非本轮范围）**：`react-pacer`（等搜索/过滤输入出现）、`hotkeys`/`react-hotkeys`（终端范围，只读禁区）、`markdown`/`highlight`（无渲染消费场景）。
4. **建议依赖治理（超出本轮产品接线范围，留给 coordinator 裁定）**：`@tanstack/db`/`@tanstack/react-db` 与 `TRADING_PLATFORM_WHEELS.md` 的既定持久化架构（Drizzle + SQLite/PostgreSQL）冲突，建议移除声明而非接入；`@tanstack/charts` 与已验收的 `recharts` 功能重叠，建议保留声明但不接入，除非出现 `recharts` 无法满足的具体需求。

本文件不宣称"TanStack 生态已全面接线"或"死依赖已清零"——15 个声明中，2 个（`react-query`、`react-form`）本轮从零消费变为真实产品接线，1 个（`react-store`）本为合理的传递依赖，其余 12 个仍是零 import 状态，逐条列出了各自的触发条件、优先级和 owner 分派建议，不做笼统的"待办"堆砌。
