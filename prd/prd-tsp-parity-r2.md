# PRD：TSP 全量能力对齐（第二期）

## Problem Statement

第一期（CERE-378 / W1–W4）把 TSP 上游从运维面扩到了 8 个 A 股研究面板，但覆盖的只是 TSP 能力面的一个子集：16 条读、5 个方向。参考项目 `tickflow-stock-panel` 有约 150 个端点、25 个 router、13 个 A 股一级工作流，我们接了其中筛选、财务读、市场快照、RPS 轮动、涨停梯队、概念成分、告警推送这几块。

结果是使用者仍然无法在 KATANAview 里完成 TSP 已经支持的日常动作：看盘中异动、读龙虎榜与盘前风向标、判断情绪周期处在第几阶段、看个股关键价位与 AI 四维、翻昨天的告警记录、在终端里建一条监控规则、从概念点进成分股。这些都要回到 TSP 的界面去做，第一期想消灭的"离开终端"问题只解决了一半。

裁定已明确：**TSP 有的能力，KATANAview 都要有。** 第一期 PRD 的隐式取舍（只挑研究面板、静默跳过异动/复盘/情绪周期/个股纵深/监控写侧）不再成立。

## Solution

以第一期建立的边界为唯一通道，把 TSP 剩余的产品能力全部接过来。

不变的契约：唯一客户端边界 `DataManagementClient`、四态结果信封 `TspResult`、A 股门控 `isAShareInstrumentCode`、`/api/data-management` 单一代理、禁止 fixture 回落、provenance 显式。第二期不新建第二条路径，不引入第二套抽象，只做能力面的扩张。

能力分三类处理：

- **产品能力** —— 逐条接入并落到面板。这是第二期的主体。
- **上游运维面**（TSP 自身的鉴权、数据源 YAML 管理、插件安装、管道调度、备份）—— KATANAview 已有等价的数据管理设置页，按等价映射补齐缺口，不复制 TSP 的页面结构。
- **需裁定项**（回测与因子挖掘）—— 与"回测单一权威留 VectorBT"这条既有决策直接冲突，单独裁定，不在本 PRD 内隐式引入第二套回测结论。

## 差集台账（第二期范围）

### A. 客户端边界扩展（其余各批的前置）

在 `DataManagementClient` 上新增下列读/写方法，全部返回四态信封，全部经 `/api/data-management` 代理：

| 能力 | TSP 上游 | 形态 |
|---|---|---|
| 盘中异动聚合 | `/api/abnormal/intraday` | 读 |
| 异动边缘总览 | `/api/abnormal/overview` | 读 |
| 市场环境最新/历史/状态分布 | `/api/regime/{latest,history,states}` | 读 |
| 情绪周期 6 阶段 | `/api/regime/phases` | 读 |
| 概念/行业主线 | `/api/regime/mainline` | 读 |
| 龙虎榜三榜 | `/api/market-recap/dragon-tiger` | 读 |
| 盘前风向标 | `/api/market-recap/auction-benchmark` | 读 |
| 盘后 AI 复盘 | `/api/market-recap/analyze` | NDJSON 流 |
| 复盘报告库 | `/api/market-recap/reports` | 读 + 写 |
| 个股 9 类关键价位 | `/api/stock-analysis/levels` | 读 |
| 个股 AI 四维分析 | `/api/stock-analysis/analyze` | NDJSON 流 |
| 个股报告库 | `/api/stock-analysis/reports` | 读 + 写 |
| 财务 AI 解读 | `/api/financials/analyze` | NDJSON 流 |
| 财务报告库 | `/api/financials/reports` | 读 + 写 |
| 财务同步状态 | `/api/financials/status` | 读 |
| 告警历史 | `/api/alerts` | 读 + 删 |
| 监控规则写 | `/api/monitor-rules` POST/DELETE | 写 |
| 封单规则模拟/触发 | `/api/monitor-rules/{test-ladder,trigger-ladder}` | 写 |
| 概念/行业成分穿透 | `/api/ext-data/{id}/dimension-members` | 读 |
| 成分当日分时 | `/api/ext-data/{id}/dimension-intraday` | 读 |
| 拼音/代码/名称搜股 | `/api/kline/instruments/search` | 读 |
| 批量查名称 | `/api/kline/instruments/names` | 读 |
| 自选 enriched 行 | `/api/watchlist/enriched` | 读 |
| 自选分组 CRUD | `/api/watchlist/groups*` | 读 + 写 |
| 自选截图 OCR 导入 | `/api/watchlist/{ocr-status,import-image}` | 读 + 写 |
| 指数日 K / 分时 | `/api/index/{daily,minute}` | 读 |
| 指数实时行情 | `/api/intraday/indices` | 读 |
| 看板聚合 | `/api/overview/market` | 读 |
| 自定义信号库 | `/api/custom-signals/*` | 读 + 写 + AI 生成流 |
| 策略管理 | `/api/strategies/*` | 读 + 写 + AI 生成流 |

写方法进入现有代理的变更限流与破坏性冷却计数；读方法不进。文件上传类（OCR 图片）单独设体积上限。

### B. 异动与情绪周期

新面板：**盘中异动**（涨停/炸板/翘板/跌停/新高/新低/放量聚合 + 交易所偏离值边缘两个视图）、**情绪周期**（regime 5 档环境分 + 6 阶段分段 + 概念/行业主线排名）。

### C. 市场复盘

新面板：**龙虎榜**、**盘前风向标**、**盘后 AI 复盘**（NDJSON 增量渲染 + 报告库归档）。

### D. 个股纵深

现有面板扩展 + 新面板：**关键价位**（9 类，叠加到 K 线面板）、**个股 AI 四维**（技术/基本面/财务/消息面，NDJSON 流）、**财务 AI 解读**（落到 financials 面板）、三处共用的**报告库**。

### E. 监控闭环

`alerts` 面板补齐：**告警历史读取与删除**（当前刷新即丢）、**监控规则 CRUD**（当前只读）、**封单规则模拟与触发**、**推送渠道设置**（飞书/企业微信 webhook，落到设置页）。前端仍不实现规则引擎，只做规则的编辑与提交。

### F. 检索与自选

**拼音首字母搜股**接入 GO bar 与自选；**自选 enriched 列 / 分组 / 截图 OCR 导入**；**成分穿透弹窗**（概念/行业 → 成分股 → 当日分时）；**指数面板**；**看板聚合**替换 market-scan 自行拼接 snapshot+concepts 的做法。

### G. 策略与信号库

**自定义信号库**（CRUD + AI 从自然语言生成条件）与**策略管理**（列表/详情/源码/代码校验/复合策略/AI 生成/保存/删除/重载）。screener 当前只能读策略列表并运行，不能创建与编辑。

### H. 需裁定：回测与因子挖掘

TSP 的 `/api/backtest/*`（信号回测、因子 IC/IR 与分层、策略全周期、参数优化、walk-forward）与 `/api/backtest/mining/*`（嵌套样本外挖掘、候选库、发布）与既有决策"回测单一权威留 VectorBT 服务"直接冲突。

两条路互斥：接过来 = 终端里出现第二套回测结论，需要定义两套结果不一致时谁说了算；不接 = 与"TSP 有的都要有"不一致。**本 PRD 不做隐式选择，单独开裁定票。**

## Implementation Decisions

**边界不变。** 所有新增能力走 `DataManagementClient` + `/api/data-management`。浏览器不直连 TSP。远端上游仍强制 HTTPS + bearer token。

**四态覆盖全部新增读。** `empty` 与 `error` 保持可区分，`partial` 带丢弃计数，错误不进缓存。写方法返回操作结果信封，失败不静默。

**流式统一走既有 NDJSON 通道。** 复盘、个股四维、财务解读、AI 生成信号/策略复用 `lib/tsp-rotation-analysis.ts` 建立的解码与结算形状（增量渲染、中断保留已收内容进 `partial`、非法行跳过、体积与超时上限）。不为每条流写一套解析。

**A 股门控照旧。** 全部新面板在非 A 股交易品种上进入显式"不适用"。市场级视图（异动、情绪周期、复盘、看板）以工作区市场范围而非单一品种判定，判定逻辑作为纯函数与 `isAShareInstrumentCode` 并列，不改后者语义。

**面板注册照旧。** 新面板按 `PanelSpec` 完整声明数据来源、`quoteBound`、多实例策略、设置 schema、风险边界，注册进 `components/terminal/panel-registry.tsx`。不在 dashboard 里另建分支。

**上游空数据不是缺陷。** 本机 TSP 财务五表 0 行、非交易日梯队为空，面板显示 `empty` 即为正确行为。数据同步归 TSP 侧，作为上游缺口上报，不在前端补数。

**不引入 TSP 的图表库。** 渲染栈仍是 lightweight-charts + 现有 GPU 光栅路线。

## Testing Decisions

沿用第一期标准：只测外部可观察行为；网络与时间通过注入的 fetcher 与时钟控制；每个新增读方法覆盖正常/空/部分非法/非 2xx/超时/缓存 TTL 六种形状；每个面板覆盖四态 + 不适用分支 + "上游失败时 fixture 不出现"的负向断言；每条流覆盖增量、中断转 `partial`、非法行跳过；写方法覆盖成功、上游拒绝、限流命中三种结果。原型继续抄 `lib/tsp-market-flow.test.ts` 与 `components/terminal/panels/concept-membership.test.tsx`。

## Out of Scope

- TSP 后端改造。消费端 PRD，上游缺能力作为阻塞项上报。
- TSP 自身的鉴权页、onboarding、品牌页、Dev 工具页 —— KATANAview 有自己的等价物或不适用。
- TSP 的数据源 YAML 编辑与插件安装 —— 已有数据管理设置页承载，按等价映射补缺口，不复制页面。
- 非 A 股市场的数据来源变更。
- 订单流面板（Footprint、DOM、Tape、流动性热图、清算热图、TPO）与渲染栈。
- 交易执行、账户与交易锁。
- 回测与因子挖掘 —— 见 H，另行裁定后再决定是否立项。

## Further Notes

第二期开工前必须先修 CERE-383：A 股品种下 `/api/atrade` 502 无退避重试风暴会打垮 dev server，任何 A 股面板的真机验收都做不成。

第一期的父票 CERE-378 仍在 in_review，尚未做过对活 TSP 实例的端到端走查。第二期不等它收口即可开工（边界已在树里），但两者的验收要分别留证。
