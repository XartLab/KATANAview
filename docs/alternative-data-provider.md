# Alternative data 行情 provider

`POST /api/alternative-data/slices` 默认使用确定性的 `INITIAL_NEWS` fixture，保持现有开发和演示行为。通过服务端环境变量显式切换只读行情来源：

```text
ALTERNATIVE_DATA_PROVIDER=fixture   # 默认；fixture candles + fixture news
ALTERNATIVE_DATA_PROVIDER=offline   # 不访问网络；offline provider candles，无新闻
ALTERNATIVE_DATA_PROVIDER=binance   # 访问 Binance USDS-M 公开 REST klines
```

新闻来源由独立的 `ALTERNATIVE_DATA_NEWS_PROVIDER` 控制：

```text
ALTERNATIVE_DATA_NEWS_PROVIDER=fixture  # 默认；不访问网络
ALTERNATIVE_DATA_NEWS_PROVIDER=rss     # 仅允许已登记、已接受 ToS 的 RSS 配置
ALTERNATIVE_DATA_NEWS_PROVIDER=opencli  # 仅允许已有 OpenCLI 安全配置
```

`rss` 或 `opencli` 返回通过 schema、instrument mapping、sequence、cursor 和 freshness 校验的 observations 后，slice POST 会等待异步 provider 完成并将 observations 合并到 canonical slice。新闻 provider 仍保持 `OFFLINE PROVIDER`，不会被提升为 `LIVE`。新闻请求失败时，slice 保留嵌套 `provenance.news.sourceMode = UNAVAILABLE`、错误原因和 `quality.status = unavailable`；不会用 fixture 新闻补齐，也不会伪造 `LIVE`。

`binance` 模式仅请求 Binance 公共 `GET /fapi/v1/klines`，不使用密钥、不创建订单。返回的 kline 行会严格转换为 canonical `Candle`（秒级 UTC `time`、`open/high/low/close/volume`），并在 slice provenance 中保留 `provider`、`observedAt`、`sequence`、`cursor`、`freshnessSec` 和 `asOf`。

- 上游成功：`provenance.sourceMode = LIVE`。
- 首次网络、HTTP 或 payload 失败：`sourceMode = UNAVAILABLE`，`candles = []`，不会回退到 fixture 冒充 LIVE。
- 同一个 source 实例已有成功缓存但本次请求失败：返回缓存 candles，`quality.status = stale` 且 `sourceMode = UNAVAILABLE`，错误保存在 provider 结果中。
- `binance` 模式不产生或伪造新闻 observations；新闻为空时 slice 的 alternative-data quality 仍会明确报告不可用。

仅在部署环境允许访问该公开 endpoint 时启用 `binance`。该 provider 是只读行情通道，与交易账户和 Execution Gateway 无关。

## 真实行情 provider 与账户连接

行情 provider 使用固定的公开 `GET` endpoints，不读取或发送任何账户密钥：

- `binance`：`GET https://fapi.binance.com/fapi/v1/klines`（由 slices route 支持）。
- `okx`：`GET https://www.okx.com/api/v5/market/ticker`（quote lane 客户端 source）。

`POST /api/alternative-data/slices` 的 `ALTERNATIVE_DATA_PROVIDER` 只接受 `fixture`、`offline`、`binance`；`binance-account` 和 `okx-account` 不是有效的 route provider，也不会进入 active slice。账户 API key 不应为获取公开行情而配置。

如需单独验证账户连接，必须由未来明确隔离的 read-only connectivity 工具实现，不能复用行情 provider、不能将密钥用于 public ticker、不能调用交易、提现、划转或其他写入 API。当前行情实现不保存、读取或记录账户凭证。撤销任何曾配置的 key 时，在交易所控制台删除/禁用它，并从部署环境移除变量；错误文案不得包含 key、secret 或签名。
