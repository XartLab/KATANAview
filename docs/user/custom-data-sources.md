# 按配置接的数据源

内置的 [A 股公开数据](ashare-public-data.md)不够用（取不到、想用自己买的接口）时，写一份配置把自己的 HTTP 接口接进来。配置把上游返回的字段映射到 KATANA 的**标准数据集**（涨停池、指数、复权因子……），接进来以后分析组件按标准数据集取表，用起来和内置的一样。

配置的写法沿用 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的自定义数据源（`response_path`、`field_map`、`rpm`、`timeout` 这些键名一样）。和它不一样的地方是：单位、时间、代码的写法必须写明，KATANA 不猜。

## 怎么加

1. 打开「连接」，往下翻到「按配置接的数据源」，点「添加自定义数据源」。
2. 把配置贴进文本框，或者点「从文件导入」选一个 `.yaml` 文件。
3. 接口要 token 的，在「Token（可选）」里填上。
4. 「试取的数据集」里选配置里写了的一个数据集。要日期、品种参数的，填上参数（不填日期就是今天），然后点「试取一次」：
   - 取到了，下面列出前几行，列已经换成标准列，列头带单位。先核对一下：涨跌幅是不是 3.66 而不是 0.0366，成交额是不是以元为单位，时间对不对。
   - 配置不对，就逐条写出哪一项、怎么了，例如「datasets › cn.indices › formats：changePercent 要写明上游的写法」。
   - 上游没取到，写出原因（超时、没给 token、返回的格式对不上……）。
5. 点「保存」。存好就能用，不用再去点「连接」。

存好的数据源在列表里一行一个，可以改配置、导出配置（下载 `.yaml`）、清掉 token、删除（要再点一次确认）。

token 交给本机服务后，加密存在这台电脑上，界面不再显示。配置文件里不写 token。

## 一份完整的配置

```yaml
# 一个连接：id 是小写字母开头，可以有字母、数字、短横线；不能和内置的（okx、binance、ashare；开发入口里还有 sim）重名
id: my-quotes
name: 我的行情接口
note: 自己买的数据接口，每分钟 30 次
auth: { type: bearer }          # 鉴权方式，见下面「token 怎么带」
datasets:
  # 主要指数：没有参数
  cn.indices:
    url: https://api.example.com/v1/indices
    response_path: data          # 行数组在响应里的位置，点分路径；响应本身就是数组时不写
    field_map:                   # 上游字段 → 标准字段；嵌套的上游字段用点分（quote.last）
      code: symbol
      title: name
      quote.last: last
      pct: changePercent
      amt: amount
    formats:                     # 每个带单位、时间、代码的标准字段都要写上游是怎么写的
      symbol: suffix             # 000001.SH
      changePercent: percent     # 0.52 表示 0.52%
      amount: 100mCNY            # 以亿元为单位
    rpm: 30                      # 每分钟最多请求几次（默认 60）
    timeout: 10                  # 秒（默认 30）

  # 涨停池：参数 date 是交易日
  cn.limitUp:
    url: https://api.example.com/v1/limit-up
    method: GET                  # GET 的参数放在查询串里；POST 的放在 JSON 正文里
    params:
      date: { name: trade_date, format: compact_date }   # 标准参数 date → 上游参数 trade_date，写成 20261023
    query: { market: a }         # 每次都带上的固定参数
    response_path: data.list
    field_map:
      ts_code: symbol
      name: name
      close: price
      pct_chg: changePercent
      amount: amount
      first_time: firstSealedAt
      last_time: lastSealedAt
      limit_times: streak
    formats:
      symbol: suffix
      price: CNY
      changePercent: percent
      amount: 10kCNY             # 以万元为单位
      firstSealedAt: beijing_datetime   # 2026-10-23 09:31:05（北京时间）
      lastSealedAt: beijing_datetime
```

没映射的标准字段是空的（显示成「—」），不会填 0。

## 能映射到哪些数据集

| 数据集 | 是什么 | 参数 |
| --- | --- | --- |
| `cn.limitUp` | 涨停池 | `date` |
| `cn.broken` | 炸板池 | `date` |
| `cn.limitDown` | 跌停池 | `date` |
| `cn.prevLimitUp` | 昨日涨停今日表现 | `date` |
| `cn.ladder` | 连板天梯 | `date` |
| `cn.sentiment` | 市场情绪 | `date` |
| `cn.limitUpReasons` | 涨停原因 | `date` |
| `cn.themes` | 题材热点 | `date` |
| `cn.dragonTiger` | 龙虎榜日榜 | `date` |
| `cn.dragonTigerSeats` | 一只票的龙虎榜席位 | `date`、`symbol`（`600519.XSHG`） |
| `cn.snapshot` | 全市场快照 | `venue`（`XSHG` / `XSHE` / `BJSE`，不写是全部） |
| `cn.indices` | 主要指数 | 无 |
| `cn.adjustFactors` | 复权因子 | `symbol`（`600519.XSHG`） |
| `cn.fundFlow` | 板块资金流向 | `type`（`industry` / `concept`） |
| `cn.stockFlow` | 个股资金流向 | `side`（`inflow` / `outflow`，不写是 `inflow`） |
| `cn.hotStocks` | 人气榜、飙升榜 | `list`（`popularity` / `soaring`） |
| `cn.intraday` | 分时 | `symbol`（`600519.XSHG`，不写是看板用的五个指数） |
| `cn.news` | 财经快讯 | 无 |

每个数据集有哪些标准字段，在「试取一次」的结果表头里能看到，也可以先随便写一个字段，看校验报的问题。品种、时间这两类字段必须映射。

## 写法

| 标准字段的类型 | 可以写的值 |
| --- | --- |
| 品种（`symbol`） | `ref`（600519.XSHG）、`code`（600519，按代码规则认交易所，只认股票）、`suffix`（600519.SH）、`prefix`（sh600519） |
| 时间 | `epoch_ms`（毫秒）、`epoch_s`（秒）、`iso`（要带时区）、`beijing_datetime`（北京时间 `YYYY-MM-DD HH:MM[:SS]`）、`date`（`YYYY-MM-DD`）、`compact_date`（`YYYYMMDD`） |
| 百分比（单位 %） | `percent`（3.66 表示 3.66%）、`fraction`（0.0366） |
| 金额（单位元） | `CNY`（元）、`10kCNY`（万元）、`100mCNY`（亿元） |
| 量（单位股） | `shares`（股）、`lots`（手，100 股） |
| 日期参数 | `date`（`2026-10-23`）、`compact_date`（`20261023`） |

上游的值认不出时（该是数字的给了文字、时间格式不对），整张表报「格式变了」，不会丢行，也不会把认不出的值当成 0。空值（`null`、空串、`-`）是空的。

## token 怎么带

| `auth` | token 放在哪 |
| --- | --- |
| `{ type: none }` | 不要 token |
| `{ type: bearer }` | 请求头 `Authorization: Bearer <token>` |
| `{ type: header, header: X-Token }` | 请求头 `X-Token: <token>` |
| `{ type: query, param: token }` | 查询串 `?token=<token>` |

要 token 的连接还没存 token 时，取表会报「未配置」，不会发出请求。

## 一个数据集有几个来源时

同一个数据集，内置的 A 股公开数据和你接的都能给时，「连接」窗最下面会出现「数据集来源」，在那里给每个数据集选一个来源：

- **自动**（默认）：用第一个能取到的来源。内置的 A 股公开数据要在上面的卡片里连上才算能取到。
- **选定一个**：只用这一个。它没连上、或者不再提供这个数据集时，用到它的分析组件会停下来，写明「选定的来源取不到」，不会悄悄换成别的来源。想换，在这里改，或者改回自动。

这个选择存在个人偏好里，换工作区也一样。

## 限制

- 数据描述的是哪一刻，通用的接口说不清，所以表的时点记成取到的那一刻。
- 每个数据集的请求按配置的 `rpm` 排队，不会超过限额；连续出错会先停一会儿，再试。
- 只能映射到上面那些标准数据集，K 线、实时报价还不能按配置接。
