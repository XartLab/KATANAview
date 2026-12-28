// SPDX-License-Identifier: AGPL-3.0-only
//! 表的定义。列与含义照 #2499「表（第一批）」；每张表每行都带来源、连接器版本、`as_of`、`available_at`
//! （#2500「热更新」：湖里每行带来源、连接器版本、asOf、availableAt；不变量：复盘时不把后来才有的数当成当时就有）。

use polars::prelude::DataType;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnType {
    Text,
    Date,
    Float,
    Int,
}

impl ColumnType {
    pub fn polars(self) -> DataType {
        match self {
            ColumnType::Text => DataType::String,
            ColumnType::Date => DataType::Date,
            ColumnType::Float => DataType::Float64,
            ColumnType::Int => DataType::Int64,
        }
    }

    /// DuckLake 目录里写的类型名（DuckLake 1.0 规范 Data Types 一节）。
    pub fn ducklake(self) -> &'static str {
        match self {
            ColumnType::Text => "varchar",
            ColumnType::Date => "date",
            ColumnType::Float => "float64",
            ColumnType::Int => "int64",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ColumnDef {
    pub name: &'static str,
    pub kind: ColumnType,
    pub nullable: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct TableDef {
    pub name: &'static str,
    pub columns: &'static [ColumnDef],
}

/// 分区列：每张表都按交易日分区，一天一个文件（照 tick-stock-panel 的 `kline_daily_enriched/date=YYYY-MM-DD/part.parquet`，`backend/app/tickflow/repository.py`，MIT，4b2d154，2026-11-30 读）。
pub const DATE_COLUMN: &str = "date";
/// 代码列：`代码.交易所`（如 `600000.XSHG`），`scan` 的代码筛选下推在它上面。
pub const SYMBOL_COLUMN: &str = "symbol";

const fn col(name: &'static str, kind: ColumnType, nullable: bool) -> ColumnDef {
    ColumnDef { name, kind, nullable }
}

/// 原始日线：不复权的开高低收、昨收（交易所口径）、量（股）、额（元）、简称。
pub const DAILY_RAW: TableDef = TableDef {
    name: "daily_raw",
    columns: &[
        col(SYMBOL_COLUMN, ColumnType::Text, false),
        col(DATE_COLUMN, ColumnType::Date, false),
        col("name", ColumnType::Text, true),
        col("open", ColumnType::Float, true),
        col("high", ColumnType::Float, true),
        col("low", ColumnType::Float, true),
        col("close", ColumnType::Float, true),
        col("prev_close", ColumnType::Float, true),
        col("volume", ColumnType::Float, true),
        col("amount", ColumnType::Float, true),
        col("source", ColumnType::Text, false),
        col("connector_version", ColumnType::Text, true),
        // 毫秒时间戳（UTC）。as_of：这行数说的是哪个时刻的事；available_at：我们什么时候拿到它。
        col("as_of", ColumnType::Int, false),
        col("available_at", ColumnType::Int, false),
    ],
};

pub const TABLES: &[TableDef] = &[DAILY_RAW];

pub fn table(name: &str) -> Option<&'static TableDef> {
    TABLES.iter().find(|table| table.name == name)
}

impl TableDef {
    pub fn column(&self, name: &str) -> Option<&ColumnDef> {
        self.columns.iter().find(|column| column.name == name)
    }
}
