# 按配置接的数据源

内置的 [A 股公开数据](ashare-public-data.md)不够用（取不到、想用自己买的接口）时，写一份配置把自己的 HTTP 接口接进来。配置把上游返回的字段映射到 KATANA 的**标准数据集**（涨停池、指数、复权因子……），接进来以后分析组件按标准数据集取表，用起来和内置的一样；标准里没有的表，可以写成[自定义扩展表](#自定义扩展表自己建一张表)。

配置的写法沿用 [tick-stock-panel](https://github.com/shy3130/tick-stock-panel) 的自定义数据源（`response_path`、`field_map`、`rpm`、`timeout` 这些键名一样）。和它不一样的地方是：单位、时间、代码的写法必须写明，KATANA 不猜。

## 怎么加

1. 打开「连接」，往下翻到「按配置接的数据源」，点「添加自定义数据源」。
2. 把配置贴进文本框，或者点「从文件导入」选一个 `.yaml` 文件。新加时选了文件会先出「导入预览」：这份配置会登记哪些数据集和记录型 schema、要不要 token、id 有没有被用。id 撞了已有的或内置的，可以填一个新的 id（默认建议 `<id>-2`）再预览，点「载入到配置框」才把它放进文本框；不载入就什么都不变。载入后仍要点「保存」，重名时保存会被拒，不会覆盖已有的配置和 token。
3. 接口要 token 的，在「Token（可选）」里填上。
4. 配置里写了 `datasets` 的，在「试取的数据集」里选一个数据集。要日期、品种参数的，填上参数（不填日期就是今天），然后点「试取一次」：
   - 取到了，下面列出前几行，列已经换成标准列，列头带单位。先核对一下：涨跌幅是不是 3.66 而不是 0.0366，成交额是不是以元为单位，时间对不对。
   - 配置不对，就逐条写出哪一项、怎么了，例如「datasets › cn.indices › formats：changePercent 要写明上游的写法」。
   - 上游没取到，写出原因（超时、没给 token、返回的格式对不上……）。
   只接行情（配置里只有 `records`，见下面「把行情接进来」）的源没有这一步：点「保存」时服务先做一致性检查。
5. 点「保存」。存好就能用，不用再去点「连接」。

存好的数据源在列表里一行一个，可以改配置、导出配置（下载 `.yaml`）、清掉 token、删除（要再点一次确认）。

改一个存好的数据源时，编辑器下面有「检测」：点**重新检测**，本机服务把配置里的每个数据集用存好的配置与 token 真取一次（按配置的 `rpm` 排队，要品种参数的拿贵州茅台试，日期用默认的今天），
一行一个数据集，写结果、耗时、上次成功和限频（就是配置里的 `rpm`；按配置接的源没有批量上限），失败的那一格点开看错误原文；下面是最近的检测日志。
跟「试取一次」不同：它取的是已经存下的配置，用来隔一阵子核一下接口还通不通；改参数试取仍用「试取一次」。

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

## 自定义扩展表：自己建一张表

标准数据集里没有的表（自己算的因子、择时状态、自建的榜单），写在同一份配置的 `tables:` 节里，跟 `datasets:` 并列。接进来以后这张表的编号是 `ext.<连接 id>.<表名>`（连接 id 里的短横线去掉、后一个字母大写：`my-feed` 的 `factors` 是 `ext.myFeed.factors`），
「数据」面板、分析组件、AI 助手不用另配就能读到它，来源写「<连接名>（按配置接，非官方）」。这里只按需取数：打开、刷新时去问一次你的接口，不定时拉取、不存进本地仓库。

```yaml
id: my-feed
name: 我的因子
auth: { type: bearer }
tables:
  factors:                       # 表名：小写字母开头的小驼峰，最长 24 个字
    name: 每日因子                # 给人看的表名
    shape: table                 # table（一行一只票，默认）、series（一行一个日期）、event（一行一件事）
    fields:                      # 每列：name、label、type（text / number / time / boolean）、role、unit
      - { name: symbol, label: 代码, type: text, role: key }        # 代码列：文本、role 是 key，一张表正好一个
      - { name: score, label: 综合分, type: number, role: value, unit: 分 }
      - { name: amount, label: 成交额, type: number, role: value, unit: CNY }
      - { name: pct, label: 涨跌幅, type: number, role: percent, unit: '%' }
    url: https://api.example.com/v1/factors
    params:
      date: { name: trade_date, format: compact_date }
      symbol: { name: ts_code, format: suffix }
    response_path: data
    field_map: { ts_code: symbol, score: score, amt: amount, pct_chg: pct }
    formats: { symbol: suffix, amount: 10kCNY, pct: fraction }
    rpm: 30
  timing:
    name: 择时状态
    shape: series
    market_level: true           # 市场级：没有代码列，一个交易日一行
    fields:
      - { name: day, label: 交易日, type: time, role: time }
      - { name: position, label: 建议仓位, type: number, role: percent, unit: '%' }
      - { name: state, label: 状态, type: text, role: category }
    url: https://api.example.com/v1/timing
    field_map: { trade_date: day, pos: position, state: state }
    formats: { day: compact_date, position: fraction }
```

规矩：

- **数值列必须写 `unit`**，没写算配置问题，不猜。单位是 `%`、`CNY`（元）、`shares`（股）的，还要在 `formats` 里写上游怎么写（见上面「写法」：`percent` / `fraction`、`CNY` / `10kCNY` / `100mCNY`、`shares` / `lots`），取回来统一换成百分数、元、股；别的单位（`分`、`倍`）写在列上就是声明，值原样收。
- **代码列**（文本、`role: key`）要写代码的写法，只能是 `code`（600519）、`suffix`（600519.SH）、`prefix`（sh600519）、`ref`（600519.XSHG，只收 A 股的 6 位代码）；不收 `as_is` 与模板（它们会把上游任意文字原样当成代码）。取回来统一成「代码.场所」：600519、sh600519、600519.SH 都成 600519.XSHG；北交所 920、8、4 开头的都认成 BJSE。不是市场级的表要有正好一个代码列，市场级的表不能有。
- **时间列**写时间的写法（同上面「写法」）。日期按北京时间的交易日。
- **参数**只有 `date`（交易日）、`symbol`（品种，市场级的表没有）、`startDate`、`endDate`，都可以不写；上游的参数名与写法照 `params` 映射。
- `role` 可写 `key`、`label`、`time`、`value`、`percent`、`category`，图表组件按它挑列。`series` 要有时间列，`event` 要有时间列。`matrix` 形状这一版不开。

**清洗**：跟标准数据集不同，扩展表里认不出的行只丢那一行，不整张报错；丢了什么都写出来，不悄悄丢。「试取一次」在「试取的数据集」里选「扩展表 …」，结果下面有一块「清洗了什么」：上游几行、留下几行，
每类原因（代码认不出、时间解析失败、数值认不出、代码换了写法、单位换算、落在休市日）几行，点开看前三条原样。丢了行的表，来源里带一句「清洗时丢了 N 行代码认不出……」，AI 助手读表时看得到。
按日的 `series` 表，首尾之间的休市日（周末与节假日，按 A 股交易日历）只记一句说明，不插空行。

**AI 助手怎么读**：`datasets_list` 里有这张表（带列与单位）、`datasets_read` 能读。只有代码列、其余都是数值、时间、布尔的扩展表算平台数据：代码列只收上面四种严格写法，清洗后只会是「6 位代码.场所」，里面混不进上游写的文字；按品种查遍（`datasets_lookup`）只扫这种表。带名称、说明这类文字列的表，文字是上游写的，按外部内容算：不进按品种查遍，读过之后助手的改动要先问你。

**编号撞了**：连接 id 去掉短横线后可能相同（`a1` 与 `a-1`、`my-feed` 与 `my--feed`），两个连接里同名的表就会撞成同一个编号。后存的那个会被拒，问题写在 `tables › <表名>` 上，换个表名或连接 id 就行。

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

## 把行情接进来：K 线、逐笔、盘口

`records` 下写 KATANA 的行情标准里的记录（决策记录 0044）：`ohlcv-1s`、`ohlcv-1m`、`ohlcv-1h`、`ohlcv-1d`、`trades`、`mbp-1`（每行是一刻的最优买卖价）、`definition`、`statistics`、`x-liquidation`。配好以后图表里选得到这个源的品种，画得出历史 K 线，有轮询就接着往后画；逐笔、盘口、定义、统计现在进一致性检查与数据检查，不进图表。

```yaml
id: my-exchange
name: 我的交易所
venue: MYEXCH                    # 供数的场所：内置的，或在「场所」里登记的（见下）
instruments:                     # 这个源提供的品种；图表的品种目录就是它
  - { code: BTCUSDT, base: BTC, quote: USDT, tick: 0.01, precision: 2 }
records:
  ohlcv-1m:
    history:
      url: https://api.example.com/v1/klines
      partition: { param: symbol, format: 'template:{base}-{quote}' }   # 品种怎么传给上游，见下
      params:                    # 标准的时间窗 start、end、limit → 上游的参数名与写法
        start: { name: startTime, format: epoch_ms }
        end: { name: endTime, format: epoch_ms }
        limit: limit
      query: { interval: 1m }
      field_map: { '0': ts_event, '1': open, '2': high, '3': low, '4': close, '5': volume }   # 上游返回数组行时用下标
      formats: { ts_event: epoch_ms }   # 时间与买卖方向必须写上游的写法，不按数值猜
      paginator: { type: time, page_size: 500 }
      rpm: 600
    poll: { interval: 5, lookback: 180 }   # 实时：每 5 秒再取一遍最近 180 秒
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:10:00Z', end: '2026-10-06T09:20:00Z', min_records: 5 }
```

- **品种怎么传（`partition`）**：`as_is`（我们的代码原样）、`code`、`ref`（`BTCUSDT.MYEXCH`）、`suffix`、`prefix`，或 `template:…`，占位 `{code}`、`{venue}`、`{ref}`、`{base}`、`{quote}`（后两个取自 `instruments`）。上游把品种放在网址里就写 `{symbol}`。
- **时间窗**：`start`、`end` 是 `[start, end)`（终点那一根不给）。上游的时间窗多半是闭区间，多出来的 KATANA 会按窗口再切一遍。
- **翻页（`paginator`）或单页上限（`single_page`），二选一，必须写一个**：
  - `paginator`：`cursor`（响应里给下一页的游标）、`page`（页码）、`offset`（偏移）、`time`（下一页从上一页最后一条的时间起，重复的那一条自动去掉），翻到上游给完为止。
  - `single_page: { max_records: N }`：上游没法翻页时，照上游文档写它一次最多给多少条。这时一次请求只发一次，上游给满 `N` 条就说明窗口里可能还有，请求报 `truncated`（「上游单页上限 N 条，这个时间窗可能不全，请配 paginator 或缩小时间窗」），不会拿前 `N` 条冒充整个窗口。K 线（`ohlcv-*`）的 `N` 至少写 3：取 K 线时每页要比上限少两根（闭区间的上游窗口两头各可能多给一根，不然满页就报 `truncated`），上限太小一根也取不出来，保存时会拒绝。
  - 两样都不写，保存时就报错：只发一次请求又不声明上限，窗口里的记录比上游一页多时会被悄悄截断。两样都写也报错。
- **`limit` 取最早还是最近（`limit_order`，只在 `single_page` 时写）**：KATANA 的 `limit` 要的是窗口里最早的几条。上游的 `limit` 也是最早的几条，就不用写（`earliest`）。上游只给「最近 N 条」就写 `latest`：这时发给上游的 `limit` 一律是 `max_records`，只有上游给的条数不到 `max_records`、或者页里已经有早于起点的记录，才算取全，否则同样报 `truncated`。
- **数值与时间**：价格、数量不经浮点，十进制照写的位数换成 1e-9 定点；时间写法可以是 `epoch_ns` / `epoch_us` / `epoch_ms` / `epoch_s` / `iso`（带时区）/ `beijing_datetime` / `date` / `compact_date`。认不出的值整批报「格式变了」，不丢行、不补 0。
- **实时是轮询，不是推送**：写了 `poll` 才有实时。每隔 `interval` 秒重新取一遍最近 `lookback` 秒的历史，只推新的与变了的；K 线推走动中的那一根，同一根变了会再推一次，比已经推过的更老的不推。数据源说明里会写「实时靠轮询，每 N 秒取一次」。`lookback` 要盖得住两次轮询之间可能新出的记录，不能比 `interval` 短（短了保存时报错）。间隔不能短于 `rpm` 允许的最小间隔（`60 / rpm` 秒，按毫秒向上取整；`rpm` 不写是 60，间隔至少 1 秒），短了保存时报错并写明下限：每次轮询是一次历史请求，要过 `rpm` 的限频，再短也只是在排队。这是推导出的临时下限，合适的值还没测。一次轮询取不到，状态显示断开并带原因，下一次取到了恢复。没写 `poll` 的周期，图表上显示「没有实时更新」。
- **WebSocket 实时**：这一版没有。

### 登记前的一致性检查

声明了 `records` 的源，点「保存」时服务先把每项能力拿 [数据接口标准](../architecture/adr/0044-data-interface-standard-v1.md) 的一致性套件（内置数据源体检用的同一套）问一遍，问的窗口是每个 schema 的 `probe`（至少要取到 `min_records` 条，防止「空」也算过）。有一条不合格就不保存，并写明哪个 schema、哪一条规则、哪一行（记录按时间升序、从 0 起），例如 `ohlc-order[2]`：第 3 条的最高价比收盘价低。实时那一项会订阅一次，要求连上、收到的记录合标准、退订后不再收到；休市或这一刻没成交收不到记录时只记一条提示，不判不合格。

连接详情里逐个 schema 列出来源（HTTP 或本地文件）、实时的轮询间隔、历史与实时各自的检查结果，没核对到的事也列在下面。检查是登记那一刻做的；之后上游变了，取数时会报「响应对不上配置」，不会悄悄给错的数据。

### 登记自己的场所

品种是「代码.场所」，内置的场所有 `XSHG`、`XSHE`、`BJSE`、`BINANCE`、`OKX` 等。接 Bybit、Kraken、期货交易所这类内置里没有的，在配置编辑器下面的「场所」里登记：代码大写字母开头，3 到 16 位大写字母与数字，不能和内置的重名。登记的场所存在数据目录的 `venues.json`；还有数据源在用的场所删不掉。场所的 MIC 与时区现在只登记与显示，解析不用它们，每个源在配置里自己写时间的写法。

### 本地文件作为源

配置顶层写 `dir`（目录的绝对路径），`records` 里用 `file` 代替 `history`：

```yaml
dir: /data/my-exchange
records:
  trades:
    file: { format: dbn, path: '{code}.trades.dbn.zst' }      # {code} 换成品种的代码
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:10:00Z' }
  ohlcv-1m:
    file:
      format: csv                                              # 或 parquet
      path: 'bars/{code}.csv'
      field_map: { ts: ts_event, o: open, h: high, l: low, c: close, v: volume }
      formats: { ts_event: epoch_ms }
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:00:00Z', end: '2026-10-06T09:10:00Z', min_records: 10 }
```

- `dir` 要写完整的绝对路径（Windows 上以盘符开头，如 `D:\data\my-exchange`；`.`、`..`、`~` 与网络共享 `\\server\share` 都不收）。它决定能读哪些文件，所以下面这些保存时会拒绝，请写到具体的数据目录：
  - 根目录、用户主目录本身（里面有密钥与各种令牌）、主目录的上级（如 `/home`，会把别的用户的目录圈进来）；
  - 应用数据目录：本服务自己的数据目录（及它的上级）、Windows 的 `%USERPROFILE%\AppData`（系统临时目录除外）、macOS 的 `~/Library`；
  - 系统目录（如 `/etc`、`/proc`、`C:\Windows`、`C:\ProgramData`）；
  - 点开头的目录（如 `~/.ssh`、`~/.aws`、`~/.config`）。

  先解开符号链接再判，不分大小写（Windows 上 `c:\users\me` 与 `C:\Users\Me` 是同一个目录），指向这些目录的链接同样被拒。每次读文件时还会按同一套规则再判一遍。
- 只读这个目录下的文件，路径经符号链接换算之后也必须在目录里面，也不能落在点开头的目录或文件里；路径不许是绝对的、不许有点开头的一段（含 `..`）、必须含 `{code}`，品种代码只许字母数字与 `.` `_` `-`。
- 文件名的扩展名要对上 `format`（不分大小写）：`dbn` 是 `.dbn` 或 `.dbn.zst`，`parquet` 是 `.parquet`，`csv` 是 `.csv` 或 `.tsv`；解开链接后的真实文件也要是这个扩展名。
- 只有历史，没有实时。
- `dbn`：Databento 的标准 DBN 文件（版本 1 到 3；`ohlcv-*`、`trades`、`mbp-1`；可以是 `.dbn.zst`，也可以不压缩）。价格原样（本来就是 1e-9 定点）；数量（`size`、`volume`）按整数个单位读，换成 1e-9 定点时乘 1e9。布局固定，不写 `field_map`。一个文件只放一个品种：文件里有不止一个 `instrument_id`（比如按父代码下载的期货）会被拒绝，先按品种拆开（`dbn` 命令行或 `databento` 的 Python 包都能拆）。
- `csv`：第一行是列名，逗号分隔（`delimiter` 可换成分号 `';'`、制表符 `"\t"` 或竖线 `'|'`，别的不收），引号与 CRLF 照 RFC 4180；列数对不上的行整个文件报错，报的是文件里的行号（空行、引号里的换行都数）。
- `parquet`：列照 `field_map`；时间戳类型的列按 UTC 转成 ISO 8601，写法用 `iso`，整数时间列照常用 `epoch_*`。
- 整个文件读进内存再按窗口切，没有索引；单个文件最大约 512 MiB（V8 单个字符串的上限，csv 要整个解成一个字符串），超过的读之前就报错并写明大小。很大的文件会慢，这一版没测。

## 请求哪些地址

配置里的 `url` 由本机服务去请求。本机（`127.0.0.1`、`localhost`）与内网的地址照常可以，自己的数据服务常跑在那里；这也意味着一份配置能让服务去请求你网络里的任何地址，所以只用自己写的、信得过的配置。下面这些不连：

- 链路本地与云主机的元数据地址：`169.254.0.0/16`、`fe80::/10`（多数云主机的元数据服务在 `169.254.169.254`）、AWS 的 `fd00:ec2::254`、阿里云的 `100.100.100.200`。网址里直接写这些地址，保存时就拒；写的是域名，每次请求前解析一遍，解析出这些地址同样不连。
- 跳转：上游回 3xx 时按失败报（「上游回了 302」），不跟过去；把 `url` 写成跳转后的地址。

## 也能接的数据集

除了 A 股的 `cn.*`，`datasets` 下也可以写 `crypto.tickers`、`crypto.funding`、`crypto.openInterest`、`us.sessions`、`macro.calendar` 这些标准数据集；非 A 股的数据集要写 `venue`。持仓量副图读到的就是 `crypto.openInterest` 的数据。

## 在「数据」面板里看

「新建 › 新面板」，搜「数据」。一个数据集一行：来源、覆盖区间、缺口数、最近一次取数，点一行展开缺口列表（每个缺口写缺几个交易日、上次取数的结果）、缺口按月的分布和各分区最近一次的取数记录。灯是绿（正常）、黄（有缺口）、红（最近一次取数失败，压过缺口）。

- **只有本地仓库里取过的数据有覆盖与缺口**：内置的 A 股、币安、OKX 的历史 K 线。按配置接的数据源（本地文件、HTTP）的数据不进本地仓库（上面「限制」里写了），所以它们在面板里只列出声明了什么（记录型 schema 与表格数据集、来自文件还是 HTTP），覆盖、缺口、最近取数写「—」，鼠标放上去写原因。
- **重新取**：缺口旁的「重新取」按这个序列原来的来源把这一段取一遍，写进仓库，结果记进取数记录；取不到就写原因，缺口还在、灯变红。它只补缺口，不改已存的值，也不做版本。「重新取全部缺口」一次取这个序列的全部缺口。别的进程持有仓库的写入锁时面板只读，重新取按钮灰着。
- **取数记录**：仓库每个分区只留最近一次取数（决策记录 0045），所以详情里列的是各分区最近一次的记录，最多 20 条，多的写「另有 N 条」。
- **限速排队**：现在写「—」，各数据源的限频器还没有对外的排队计数。
- 面板不定时刷新：开面板、点「刷新」、重新取完、窗口回到前台时才读。
- 命令行的 `pnpm data:check`（体检）与面板读同一份缺口与取数记录的逻辑。

### A 股体检

面板工具条上的「数据集 / 体检」切到「体检」页：对本地仓库里 A 股（沪、深、北）的日 K 与分钟 K 跑一遍判据，判据的口径照 tick-stock-panel 的日 K 自检与分钟缺口体检（数字一致，见决策记录 0046 第 10 条）。

- **画像**：顶上一排写覆盖区间、交易日数（按 A 股交易日历，节假日不算，不按工作日近似）、坏行、盘中快照残留、分钟缺口、停牌各几条；点有数的格跳到那一组。左上的下拉只看一个品种。
- **四组问题**：
  - **坏行**：日 K 的数不合判据——非停牌日有零价或负价、最高价小于开收低、最低价大于开收高、价或量缺值、这一天不是交易日。
  - **盘中快照残留**：北京时间 15:30 定版之前就写进仓库的日 K（可能是盘中的价格与半天的量）；今天的不查。收盘前写入的零成交行算停牌残留，不算这一组。
  - **分钟缺口**：某个交易日的分钟线不到应有根数（一天 240 根，今天按已开盘的分钟算、午休不算）的 90%；覆盖了却一根都没有的日子也算。
  - **停牌**：日 K 量为 0、开高低为 0（或开高低收相等的「零量平价」），或分钟整日零成交、同日日 K 也没成交。停牌不是坏数据，灰着单列，不能勾、不能重取。
- **点开一条**：看仓库里存的那一行（开高低收量）、命中的判据原文、写入时刻或根数、来源。「在图上看」让同一联动组里的图表换到这个品种、摆到那一天（先给「数据」面板和图表选同一个联动组）。
- **批量重取**：勾几条（组名旁的勾选是全选这一组）点「批量重取」，一条一条按原来的来源把那一天整天再取一遍，进度条下面逐条写结果：好了、源给的还是这样、源回了空、取不到（写原因）、没取（已经不报了、来源没连上、仓库只读、点了停下）。取完自动重新体检。重取拿到什么就存什么，不手改值、不留版本；只认这一刻还报着的问题。
- 每组最多列 2000 条，多的写出另有几条；先画 100 条，「再显示」加 100 条。
- 现在只查 A 股的日 K 与分钟 K；加密货币、小时线与按配置接的数据源不在体检范围，顶上写出跳过了几个序列。仓库不存成交额，「整日零成交」只看量。

## 限制

- 数据描述的是哪一刻，通用的接口说不清，所以表的时点记成取到的那一刻。
- 每个数据集、每个 schema 的请求按配置的 `rpm` 排队，不会超过限额；连续出错会先停一会儿，再试。
- 一次历史请求最多翻 1000 页，再多就停下报错（起步值，没有实测，防的是上游一直给下一页）。
- 行情的实时只有轮询；`mbp-10`、`x-book-delta`（逐档逐事件）、`status` 与 `cn-*` 这些没有通用的上游形状，不能按配置接。
- 图表只用 K 线；逐笔、盘口、定义、统计目前只进一致性检查与数据检查。
- 用户场所上的 K 线不进本地历史仓库的存档（仓库只认内置场所）。
- 本地文件源只有历史。
