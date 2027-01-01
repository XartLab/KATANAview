// SPDX-License-Identifier: AGPL-3.0-only
//! KATANAview 的本机历史数据层（#2499）与数据源运行时（#2500）。
//!
//! 分层：
//! - `storage`：存储接口（`scan` / `append` / `days`），后端只管按交易日与代码筛、读写 Arrow（这里是 Polars 的帧）。
//! - `lake`：本地湖后端。Parquet 按 `date=YYYY-MM-DD` 分区，目录是 DuckLake（SQLite 一个文件）。
//! - `schema`：表的定义（列名、类型）。表由我们定，不从文件里猜。
//! - `ashare`：A 股盘面计算（情绪周期阶段、主线，照 tick-stock-panel）与模拟全市场。
//! - `node`：Node 绑定（napi），`--features node` 才编。
//!
//! 目录的读写用 `ducklake-storage`（MIT），不自己拼 DuckLake 的 SQL；Parquet 的读写用 Polars 自带的。

#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

pub mod ashare;
pub mod error;
pub mod lake;
pub mod schema;
pub mod storage;

#[cfg(feature = "node")]
mod node;

pub use error::{EngineError, Result};
pub use lake::LocalLake;
pub use schema::{ColumnDef, ColumnType, DAILY_RAW, TableDef};
pub use storage::{AppendOutcome, ScanRequest, Storage};
