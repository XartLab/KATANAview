# 怎么加一家交易所

照币安那份抄（`packages/service/src/exchanges/binance/account/`，#3579）。加的是能看账户、能下单的加密交易所；只接行情不用看这页。
QMT、BIT、Alpaca 不走这一套。

## 共用的已经管了什么

`createExchangeAccounts`（`packages/service/src/exchanges/exchange-accounts.ts`）一次装好下面这些，新的一家不用再写：

- 一家连几个账户，各走各的会话，密钥各存一格保险箱。
- 连上、断开、重连退避、重连以后对账、成交补齐和去重。
- 场所：下单前的检查、按步长取整、没有回话时去核实而不是重下、撤单确认。
- 止盈止损由网关代管：入场成交多少挂多少，一边成交撤另一边。
- 急停和平仓不看推送，直接问交易所。
- 只有模拟环境能下单。实盘那边只读，放不放开由用户定，不在这里改。

## 自己要写的

先读官方文档，把地址、权重、错误码、成交能往前查多久记进代码注释，写明出处和读的日期，读不到的写「待核对」。然后在 `exchanges/<id>/account/` 里写：

| 文件 | 做什么 |
| --- | --- |
| `rest.ts` | 签名请求。拒了和不知道成没成要分开：超时、断线、5xx 一律是不知道 |
| `mapping.ts` | 交易所的字段换成 `wire/account.ts` 的样子。数量是基础币，认不出的品种 `ref` 给 null |
| `reader.ts` | 权限、余额、持仓、挂单、成交，还有断线期间结束了的单 |
| `stream.ts` | 账户推送。断了要报 `down`，不能装作还连着 |
| `trade.ts` | 下单、改单、撤单、按客户端号查单（`TradePort`）。只有它和 `direct.ts` 能发写请求 |
| `direct.ts` | 急停用的全撤、平仓、查还剩什么 |
| `driver.ts`、`index.ts` | 拼成 `AccountDriver`，交给 `createExchangeAccounts` |

**先写规则表 `rules.ts`。** 限速、每个接口的权重、下单次数、建连次数、收单时限都写在这一张表里（`exchanges/rate-rules.ts` 的 `RulesByEnv`），模拟盘和实盘各一份，漏一份编译不过；限速的数字不手抄：在 `scripts/venue-rules.mjs` 加一个抓官方来源的函数，`pnpm rules:venues` 生成 `limits.generated.ts`，`--check` 比对官方变了没有；来源里没有的几条才手写，注释写出处和读的日期。真连接从表里取数，假交易所用 `createRateMeter` 照同一张表拒绝，请求了表里没有的接口就报错。改规则只改这张表。排队只用于平常的读；下单、撤单、急停的读只记账。交易所说超限、表里却还有余量时，把 `onRateMismatch` 接上，连接那一行会提示，表不会自己改。

**没回话不等于没下成。** `createExchangeAccounts` 的 `venue.landsMs` 要写：一个下单请求发出去以后，这家最晚多久还可能收下它。照官方的请求有效期算，加上两边的钟允许差多少，注释写出处。没写编译不过，写短了随机检查会红。过了这个时限仍查不到才记「未送达」，判定在 `exchanges/unanswered.ts`，自己的代码里不要另写一份。

## 要登记的地方

1. `packages/ledger/src/portfolio/venue-books.ts` 的 `DIRECT_EXCHANGES` 加 id。平仓确认、现货卖出、急停报告都认它。
2. `production.ts` 和 `dev/run.ts`：行情适配器收 `account`，场所交给 `createTrading`，再接 `attachLedger`、`accountsOf`、连接管理、`channelOf`、`close`。
3. 界面 `src/connections/connect/connection.ts` 的 `PROVIDERS` 写要填哪几项；有免密钥行情的加进 `PUBLIC_PICKS`，并让 `isPublicMarket` 分得清行情和账户。`ProviderPicker.tsx` 的 `ACCOUNT` 排个位置，`exchange-errors.ts` 写错误码的说法，`AlertToasts.tsx` 的 `EXCHANGE_SOURCES` 加数据源。
4. `contracts/protected_paths.v1.txt` 已经管住 `exchanges/*/account/*`，放在别处的要自己加。
5. `scripts/order-lab-exchange.ts` 的 `SIDES` 加一份会丢回话的假交易所，时限照官方文档另写一遍。没加编译不过；加了，下单检查台就自动连它一起查（`pnpm check:orders`）。

## 怎么算做完

先写假交易所（照 `dev/fake-binance-account.ts`），再照 `trading/binance-trading.test.ts` 逐条过，这些一条不能少：

- 下单、改单、撤单、止盈止损，以及被拒时写明原因。
- 没有回话的三种：其实成了、其实没成、一直查不到。都不许重下。
- 断线时成交的，重连以后补上，不重复。
- 同一家连两个账户，单子不串，断一个不影响另一个。
- 只读密钥、只有现货权限的密钥。
- 急停撤干净，没撤掉的说得出是哪张。
- 改到一半撤单、改到一半急停：撤的是最新那张，不会过后又冒出来。
- 正在补成交历史时按急停：限频器给急停留了额度（`limiter.ts` 的 `reserve`），不用等。
- 别的电脑上下的单也看得到、撤得掉。

最后在真界面里连假交易所点一遍，截图贴进 PR。碰下单的代码由没写它的人审过再合。

## 币安留下的坑

- 改不了的单要换一张新的，客户端号跟着换代（`client-ids.ts`），台账里还是同一张。
- 拿的币很多（大约 100 个以上）时，第一次读历史会用完一分钟的额度，要等到下一分钟才显示已连接。
- 条件单触发以后会变成另一张普通单，编号不同，要对回原来那张。
- 币安查现货成交要给品种名。断线期间在别处买了又卖光、账户里又从没出现过的品种，查不到。
- 现货手续费从买到的币里扣，所以币安现货不能随单带止盈止损（`noLinkedExits`）。
