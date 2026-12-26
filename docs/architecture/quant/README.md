# 从量化研究到策略复盘

**先选要回答的问题。** 查一次启动从哪里来，读[业务总纲](../../product/ard/README.md#每次交接要带什么)。查实例为什么没成交，走[运行诊断](../../user/engine.md#运行中却没有成交)。这里用 [SSoT](https://github.com/mouriya-s-lab/SSoT) 核对跨工作区的业务规则。

## 三张图怎么用

在本机站点打开「视图与模型」。逐层点击「子视图」，选「策略运行」或「成交复盘」，再点「阅读完整契约」。每页开头的「行为规约」用场景说明结果，后面的定义供查证。图上箭头表示谁发起请求。

1. **系统上下文图**　看行情和执行来自谁。以 OKX 和 UTA 并用为例，图表数据和模拟引擎订阅是两条链路。一个来源更新，不能证明另一个也在更新。其他提供方看[接入说明](../../user/getting-started.md#快速接入)。
2. **容器图**　浏览器组织工作区。本机服务承接脚本回测，转发行情和执行请求。模拟引擎负责托管实例和撮合。
3. **组件图**　研究区把待确认的参数交给运行区，把脚本回测请求交给本机服务。这两条线靠得很近，点箭头可以核对起点和终点。成交复盘同时读取实例回报和台账明细。交易台账在图中指浏览器查账能力，图不规定物理存储位置。

[结构源文件](structure/workspaces.c4) · [原始需求与归属](requirements.md) · [运行规则](contract/katana.browser.run.vdmsl) · [复盘规则](contract/katana.browser.review.vdmsl)

## 用一笔交易读懂边界

同一账户有甲、乙两个策略实例。甲开仓一张委托、平仓一张委托，各成交两次。先选甲，再选它的开仓委托。

| 要判断什么 | 应看到的结果 | 哪种结果表示出了问题 |
| --- | --- | --- |
| 刷新后看的是谁 | 实例完整身份不变，列表换序仍选甲。甲消失就清空原焦点 | 自动选乙，或把全账户的成交放在甲名下 |
| 运行数能否采用 | 两条链路在线，当前引擎连接收到的快照距今不超过 3 秒。未收帧和已断线都待核对 | 拿旧连接的帧报正常，或把未知写成零 |
| 筛选后有几笔成交 | 委托明细只看开仓的两笔。图上复盘保留开平四笔，持仓仍是甲的总持仓 | 只用开仓费用解释整笔交易，或把乙的仓位算给甲 |
| 能否连线 | 每一笔都属于甲，合约和账户一致，能追到开仓成交。缺一笔归属或有两个匹配时，仍可查明细 | 用期初仓位推算开仓时刻，或把归属不明的交易画成完整一段 |
| 两个合约共用客户单号 | 筛选同时限定账户、合约、客户单号 | 另一合约的交易也被选中 |
| 滑点能否计算 | 有到达时的有效基准，才可继续比较。缺少时保留未知 | 用限价或最新价补到达价，或把缺失写成零 |

这是设计约束及其反例。模型从已配对的交易、候选归属和已换成同一精度的价格出发，不复做撮合、费用换算或账务。引擎有心跳不能证明市场有新行情。运行区追踪成交前仍要核实数据源、订单和持仓。

## 现状与验收范围

- 2026-12-25 对照工作台 `976ebc64a`。研究报告的启动入口只预填参数，必须另行确认。当前核实的映射见[手册](../../user/README.md#从回测到运行)。原有模拟实测记录见[策略运行](../../product/ard/05-execution.md)。
- **同址重连（#3162）。** 引擎桥在新连接打开时清空快照与收帧时间。断开后 1 毫秒重连，首帧前运行数仍不可用。收到有效空快照才显示 0。
- **跨合约同号（#3163）。** 同账户同实例的 BTC 和 ETH 复用客户单号、成交号时，按合约与客户单号选择 BTC，只计入 BTC 的 0.1 USDT，不计 ETH 的 9 USDT。按外部快照复现，未确认引擎会主动产生该组合。
- **额度恢复仍有缺口（2026-12-26）。** 在隔离进程中，以持仓 0、买入 2、持仓上限 1 调用实例检查。正常返回 max_position。让 createInstanceBudgets 读盘失败后再观察运行实例，得到空额度，checkEngineOrder 返回 null。只验证了实例这一关，账户风控和全局锁另行生效。对照 [#3197](https://github.com/XartLab/KATANAview/pull/3197) 时需单独验证重启后首次加仓、只减仓和额度恢复。
- [需求](requirements.md)中，REQ-1 至 REQ-3 延续 [#3082](https://github.com/XartLab/KATANAview/issues/3082)。REQ-4、REQ-6 取自[运行 E07、E01](../../product/ard/05-execution.md)，REQ-5 取自[复盘 C03](../../product/ard/07-review.md)。约束由模型检查，运行效果仍按[工作区](../../product/ard/01-workspace.md)、[研究](../../product/ard/04-research.md)、运行和复盘的验收动作确认。

## 在本机重现

在已安装 SSoT 的仓库根目录运行。最后一条打印本站地址，页面随模型改动更新。只需要静态图时运行 `ssot render docs/architecture/quant`。

```sh
ssot gen docs/architecture/quant
ssot check docs/architecture/quant
ssot explain check docs/architecture/quant
ssot serve docs/architecture/quant
```

以下两个表达式只在模型中求值，不会连接账户或发单。前者返回 `false`，因为刚收到的帧来自旧连接。后者返回 `nil`，因为当前价和限价均不能补出到达基准。

```sh
ssot eval docs/architecture/quant katana_browser_run 'currentSnapshot(mk_token(1), <Online>, <Online>, mk_Received(mk_token(2), 1))'
ssot eval docs/architecture/quant katana_browser_review 'arrivalBasis(mk_Prices(nil, 101, 99))'
```
