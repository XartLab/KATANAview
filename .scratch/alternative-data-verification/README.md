# Alternative data verification

The contract harness in `lib/alternative-data-verification.ts` is intentionally live-like, not production data. It fixes a sequence of observations covering delayed availability, duplicate/revision, withdrawal, and freshness metadata. `lib/alternative-data-verification.test.ts` verifies event-time/as-of filtering, OHLC alignment, event-study horizons, emotion aggregation, and snapshot tamper detection/recovery.

## Read-only shadow verification

`pnpm verify:alternative-data` runs `scripts/verify-alternative-data.mjs`. The vendor-neutral shadow envelope validates:

- `sourceMode` (and rejects `FIXTURE PLAYBACK`), `observedAt` as a UTC `Z` timestamp, non-empty `provider`/`dataset`;
- non-negative finite `freshnessSec` and strictly increasing `sequence` (single value or sequence array);
- optional observations, including `instrumentRef` consistency, UTC `eventTime`/`availableTime`/`effectiveTime`/`asOf`, and `eventTime <= availableTime`, `effectiveTime`, and `asOf`;
- optional candles, including finite OHLC values and the OHLC invariant (`high` is the maximum and `low` is the minimum).

The command prints `status=pass`, `status=fail`, or `status=unavailable` as JSON and always includes `writes=false`; it performs only a read-only HTTP GET and never writes, trades, or replaces fixtures. Invalid JSON or a failed contract returns `fail` with exit code 2. Network errors, non-2xx responses, and an unconfigured endpoint return `unavailable` with exit code 0. `sourceMode` is never reported as `FIXTURE PLAYBACK`.

Evidence: `pnpm vitest run scripts/verify-alternative-data.test.ts` — 8 tests passed. With no `ALTERNATIVE_DATA_SHADOW_URL`, `pnpm verify:alternative-data` produced `status=unavailable`, `writes=false`, `sourceMode=UNAVAILABLE`; this is a credential/permission blocker, not a production pass. A permitted endpoint plus its required credentials/licence/terms-of-use approval is required for production verification.

## OpenCLI 可选只读桥接

本机未发现 `opencliadmin`；已确认 PATH 中存在 `@jackwener/opencli` 提供的 `opencli` 1.8.6。`opencli --help` 显示 `sinafinance news` 与 `binance klines` 均为 read 命令并支持 `--format json`，但 vendor 输出本身不保证包含本切片所需的实体、sequence、cursor、观察时钟和许可元数据。

`scripts/opencli-alternative-data.mjs` 是默认离线的桥接：只允许 `sinafinance/news` 或 `binance/klines`，使用固定 argv 数组和 `shell:false`，限制超时与 stdout 大小，只接受 JSON；它要求显式 `OPENCLI_SOURCE`、`OPENCLI_TOS_URL`、`OPENCLI_TOS_ACCEPTED=1`，缺少任一项返回 `unavailable`。规范化结果为 `alternative-data.provider-envelope.v1`，sourceMode 固定为 `OFFLINE PROVIDER`，可被 `validateShadowEnvelope` 校验，绝不宣称 LIVE、写数据库或接交易。

配置示例（凭据/许可由本机 secret store 管理，不进入仓库）：

```text
OPENCLI_BIN=<approved absolute path>
OPENCLI_SOURCE=sinafinance
OPENCLI_COMMAND=news
OPENCLI_TOS_URL=https://<vendor>/terms
OPENCLI_TOS_ACCEPTED=1
pnpm verify:alternative-data:opencli
```

未配置 bin 或 ToS 时，该命令以 exit 0 输出 `status=unavailable`；坏 JSON、缺 sequence/cursor/UTC/entity/许可、非法 OHLC 输出 `status=fail`（exit 2）。当前环境仅调用了 `opencli --version` 与 `opencli --help -f json`；没有使用 cookies/秘密，也没有调用网络数据命令。真实生产接入仍被 source rights、ToS/许可、稳定 vendor schema 与凭据阻断。

## Real news provider adapter seam

`lib/real-news-provider.ts` exposes `fetchConfiguredNewsProvider(plan)` for a future server ingestion caller without changing the synchronous slice builder. `ALTERNATIVE_DATA_NEWS_PROVIDER` defaults to `fixture`; fixture output remains `FIXTURE PLAYBACK` and does not perform network I/O. `opencli` requires the existing `OPENCLI_BIN`, `OPENCLI_SOURCE`, `OPENCLI_TOS_URL`, `OPENCLI_TOS_ACCEPTED=1` gates plus `NEWS_OPENCLI_INSTRUMENT_VENUE`/`NEWS_OPENCLI_INSTRUMENT_SYMBOL`. Sina/OpenCLI output is accepted only when the strict provider envelope contains UTC clocks, provider sequence/cursor/freshness, and provider-supplied instrument mapping; generic `id,time,content,views` output is returned as `UNAVAILABLE`, never promoted to `LIVE`.

The RSS path is opt-in and only allows the exact HTTPS Sina RSS URL in `PUBLIC_RSS_ALLOWLIST`. It requires `NEWS_RSS_TOS_URL`, `NEWS_RSS_TOS_ACCEPTED=1`, an explicit venue/symbol, and a non-empty `NEWS_RSS_INSTRUMENT_MATCH` selector. RSS `guid`/`id` is the cursor; sequence is explicitly marked as derived from ascending feed order; freshness is `observedAt - eventTime`; source mode stays `OFFLINE PROVIDER`, not `LIVE`. HTTP errors, no matching instrument selector, invalid XML, future timestamps, missing ToS, and mapping mismatches return `sourceMode=UNAVAILABLE`.

No real news network request was made while implementing this seam. Focused evidence: `pnpm exec vitest run lib/real-news-provider.test.ts scripts/opencli-alternative-data.test.ts` — 20 tests passed. The local investigation called only `opencli --version` and `opencli sinafinance news --help`; running a real data command still requires operator-provided source rights, ToS acceptance, and explicit mapping.

`pnpm exec vitest run scripts/opencli-alternative-data.test.ts scripts/verify-alternative-data.test.ts` — 22 tests passed. `package.json` retains the restored `predev` and `dev` scripts, alongside `prebuild`, `verify:alternative-data`, `verify:alternative-data:opencli`, `build`, `start`, and `test`.
