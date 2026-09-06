# W1 任务简报：TSP A 股能力对齐 — 统一客户端边界与市场门控

完整需求见同目录 `prd-tsp-ashare-alignment.md`。本文件只描述 W1 这一批的范围、验收和边界。W1 是 W2/W3/W4 的前置，后续三批会并行建立在 W1 交付的接口上，所以接口形状必须一次定对。

## 背景事实（已核实，不要重新调研）

- 仓库已经存在一条通往 TSP（tick-stock-panel）后端的连接：`lib/data-management-service.ts` 中的 `createDataManagementService`，上游地址来自环境变量 `KATANA_DATA_API_URL`，默认 `http://127.0.0.1:3018`。
- 该服务已在调用 TSP 的 `/api/data/status`、`/api/intraday/status`、`/api/pipeline/jobs`、`/api/capabilities`、`/api/settings/capability-matrix`、`/api/ext-data`、`/api/settings/preferences` 等路径。
- 但它目前**只服务于数据管理设置页这一个运维界面**，研究面板完全没有走这条路。
- 客户端接口是 `lib/data-management.ts` 中的 `DataManagementClient`。
- 代理路由是 `app/api/data-management/route.ts`，已实现变更类操作的限流、并发上限、破坏性操作冷却和同源校验。
- 另有一条**重复的** TSP 客户端路径：`lib/tsp-market-flow.ts` 的 `readTspConcepts`，硬编码远端地址 `https://shy313.com/api/plugins/market_flow/exports/ths-concepts`，自带独立缓存与超时，经 `app/api/tsp/concepts/route.ts` 暴露，被 `components/terminal/panels/concept-membership.tsx` 消费。

## W1 范围

### 1. 扩展唯一客户端边界

在 `DataManagementClient` 上新增 A 股研究读方法，覆盖 PRD「新增读方法覆盖的 TSP 能力面」一节列出的能力。**不要新建第二个客户端**。所有新方法复用现有服务实现已经承载的上游地址解析、回环/远端差异化策略（远端强制 HTTPS + bearer token）、超时、响应体积上限与错误分类。

新增读方法是只读的，不进入现有代理路由的变更限流计数，但仍受超时与体积上限约束。

### 2. 统一结果信封

把 `lib/tsp-market-flow.ts` 现有的四态模型提升为所有 TSP 读的通用返回形状：`ok` / `empty` / `partial` / `error`，附带 `fetchedAt`、`source`、`dropped`，以及可选的 `warning` 与 `error`。

硬约束：

- `empty` 与 `error` 必须保持区分。空结果是有效数据，不得折叠成错误。
- `partial` 必须携带被丢弃的记录数。
- 错误结果不进缓存，避免瞬时故障被固化成长时间错误态。

### 3. 折叠重复路径

把概念成分那条独立客户端路径折进统一边界（成为 `getConcepts()` 一类的方法），其路由改为经由统一代理。

其解析与规范化逻辑必须原样保留并继续被契约测试覆盖：交易场所后缀归一（`.SH` → `.SS`）、非法记录丢弃计数、概念标签去重。只是不再自带网络层。

`components/terminal/panels/concept-membership.tsx` 的对外行为不变——同样的四态展示、来源、更新时间。这是本批唯一会碰到的面板，改动应当最小。

### 4. 市场门控

新增一个纯函数判定交易品种是否属于 A 股（沪、深、北交易场所后缀）。

与现有的 `isStandardInstrumentCode` 分离：后者继续服务跨市场校验，不要改它的语义。

硬约束：所有 TSP 支撑面板在非 A 股交易品种上，或在上游失败时，进入显式的「不适用」/错误分支。**禁止回落到 fixture 数据。** 一个伪装成真实数据的演示视图，比一个诚实的空面板危害大得多。W1 只需要提供这个判定函数并在概念成分面板上示范用法，其余面板由 W2/W3 接。

## 验收

- 每个新增读方法有契约测试，覆盖：正常解析、空上游响应产出 `empty` 而非 `error`、部分非法记录产出 `partial` 且丢弃计数正确、上游非 2xx 产出错误态且不缓存、超时产出超时错误态且不缓存、缓存在 TTL 内命中且到期后重取。
- 代理路由测试覆盖：浏览器只见到脱敏错误、上游内部细节（socket、路径、内部地址）不出现在响应体、只读路径不受变更限流影响、既有变更类限流与冷却不被破坏。
- A 股判定纯函数有表驱动测试：沪深北后缀命中；港股、美股、无后缀代码不命中；大小写与空白规范化。
- 概念成分面板的既有测试继续通过，四态渲染行为不变。
- `pnpm test` 与 `pnpm lint` 通过。改动涉及构建面时跑 `pnpm build`。

## 测试原则

只测外部可观察行为：给定上游响应，客户端边界返回什么信封；给定信封，面板渲染什么状态。不测私有函数，不断言内部调用次数，不锁定模块内部结构。网络与时间通过注入的 fetcher 与时钟控制，测试不触真实网络、不依赖挂钟。

现成原型直接抄：`lib/tsp-market-flow.test.ts`（注入 fetcher + 时钟的契约测试）、`lib/data-management-service.test.ts`、`app/api/data-management/route.test.ts`、`components/terminal/panels/concept-membership.test.tsx`。

## 不在本批范围

- 其余研究面板去 fixture（筛选、财务、市场扫描、资金流）——W2。
- RPS 轮动、涨停梯队新面板、轮动 AI 流式分析——W3。
- 告警订阅 TSP 监控规则与推送——W4。
- TSP 的回测端点。回测单一权威留在既有 VectorBT 服务，本批不接。
- 非 A 股市场的数据来源变更。
- 订单流面板（Footprint、DOM、Tape、流动性热图、清算热图、TPO）与渲染栈。
- TSP 后端改造。若消费需要上游不存在的能力，作为阻塞项上报，不要在前端模拟。

## 交付

在分支 `tsp-ashare-w1-client-seam` 上提交。提交信息用正常中文散文，不用缩写。完成后在最终回复里说明：新增的接口方法清单与各自的返回信封、折叠掉的重复路径、门控函数的位置与语义、测试覆盖到的失败路径，以及任何被判定为阻塞的上游缺口。

工单系统当前不可达（Multica 服务器无法连接），所以本批的工单会在服务恢复后补建；PR 描述里预留一行 `Closes CERE-<待补>`，不要自己编造工单号。
