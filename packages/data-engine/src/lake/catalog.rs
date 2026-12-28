// SPDX-License-Identifier: AGPL-3.0-only
//! DuckLake 目录库（SQLite）的读写，全部经 `ducklake-storage`（MIT，tobilg/datafusion-ducklake-provider）。
//! 这里只做我们用得到的几件事：建表并按交易日分区、登记一天的文件、整天替换、列出有效文件、清掉失效文件。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use ducklake_catalog::{
    ColumnId, DataFileId, FileColumnStats, FilePartitionValue, PartitionId, PartitionTransform, Snapshot, TableId,
};
use ducklake_storage::sqlite::SqliteCatalog;
use ducklake_storage::{
    AppendFile, CatalogBackend, CreateTableColumn, CreateTableCommit, DuckLakeCatalogInitOptions,
    ExpireSnapshotsOptions, PartitionColumnCommit, PartitioningCommit, RewriteDataFilesCommit,
};

use super::PARTITION_COLUMN;
use super::write::StagedFile;
use crate::error::{EngineError, Result, broken};
use crate::schema::TableDef;

const SCHEMA: &str = "main";

pub(crate) struct Catalog {
    backend: SqliteCatalog,
    /// 目录库的接口是异步的（它底下用 spawn_blocking 跑 SQLite）；我们的接口是同步的，自己带一个运行时。
    runtime: tokio::runtime::Runtime,
}

/// 一张已经建好的表在目录库里的身份。
pub(crate) struct TableHandle {
    pub table_id: TableId,
    /// 表目录相对 `files/` 的路径，如 `main/daily_raw/`。
    pub directory: String,
    /// 列名 → 列号，顺序同表定义。列号写进 Parquet 的 field_id。
    pub columns: Vec<(String, ColumnId)>,
    pub partition_id: PartitionId,
}

impl TableHandle {
    pub fn relative_path(&self, day: &str, file_name: &str) -> String {
        format!("{}{PARTITION_COLUMN}={day}/{file_name}", self.directory)
    }
}

pub(crate) struct LiveFile {
    pub id: DataFileId,
    pub day: String,
    /// 相对 `files/`。
    pub relative_path: String,
}

impl Catalog {
    pub fn open(file: &Path, data_dir: &Path) -> Result<Self> {
        let runtime = tokio::runtime::Builder::new_current_thread().build()?;
        let backend = SqliteCatalog::new(file);
        // 目录库里记的数据路径是绝对路径；用户把整个数据目录搬走以后它就不对了，所以每次打开都用现在的位置盖掉。
        // 我们自己解析文件位置时也只用相对路径拼 `files/`，不读库里那一条。
        let mut data_path = data_dir.to_string_lossy().replace('\\', "/");
        if !data_path.ends_with('/') {
            data_path.push('/');
        }
        runtime.block_on(backend.initialize_ducklake(DuckLakeCatalogInitOptions {
            data_path: Some(data_path),
            create_if_not_exists: true,
            override_data_path: true,
            ..Default::default()
        }))?;
        Ok(Self { backend, runtime })
    }

    fn latest(&self) -> Result<Snapshot> {
        self.runtime
            .block_on(self.backend.snapshots())?
            .into_iter()
            .max_by_key(|snapshot| snapshot.snapshot_id)
            .ok_or_else(|| EngineError::Lake("DuckLake 目录库里一个快照都没有".into()))
    }

    pub fn find_table(&self, def: &TableDef) -> Result<Option<TableHandle>> {
        let snapshot = self.latest()?;
        self.find_table_at(def, &snapshot)
    }

    fn find_table_at(&self, def: &TableDef, snapshot: &Snapshot) -> Result<Option<TableHandle>> {
        let at = snapshot.snapshot_id;
        let schemas = self.runtime.block_on(self.backend.schemas_at(at))?;
        let Some(schema) = schemas.into_iter().find(|schema| schema.schema_name == SCHEMA) else {
            return broken(format!("DuckLake 目录库里没有 {SCHEMA} 这个 schema"));
        };
        let tables = self.runtime.block_on(self.backend.tables_at(schema.schema_id, at))?;
        let Some(table) = tables.into_iter().find(|table| table.table_name == def.name) else {
            return Ok(None);
        };
        if !schema.path_is_relative || !table.path_is_relative {
            return broken(format!(
                "表 {} 的数据不在湖的目录里（目录库里记的是绝对路径），不认",
                def.name
            ));
        }
        let entries = self.runtime.block_on(self.backend.columns_at(table.table_id, at))?;
        let mut columns = Vec::with_capacity(def.columns.len());
        for column in def.columns {
            let Some(entry) = entries.iter().find(|entry| entry.column_name == column.name) else {
                return broken(format!(
                    "湖里的表 {} 没有 {} 这一列：表结构跟这一版程序对不上，要先迁移",
                    def.name, column.name
                ));
            };
            if entry.column_type != column.kind.ducklake() {
                return broken(format!(
                    "湖里的表 {} 的 {} 列是 {}，这一版程序要 {}：要先迁移",
                    def.name,
                    column.name,
                    entry.column_type,
                    column.kind.ducklake()
                ));
            }
            columns.push((column.name.to_string(), entry.column_id));
        }
        let partitions = self
            .runtime
            .block_on(self.backend.partition_info_at(table.table_id, at))?;
        // 建表与分区是两次提交（`ensure_table`）：只建了表、还没分区的，对读的人就是「还没有这张表」；
        // 进程死在两次提交之间也一样，下次写的时候 `ensure_table` 补上分区。
        let Some(partition) = partitions.into_iter().next() else {
            return Ok(None);
        };
        let directory = format!("{}{}", schema.path.unwrap_or_default(), table.path.unwrap_or_default());
        Ok(Some(TableHandle {
            table_id: table.table_id,
            directory,
            columns,
            partition_id: partition.partition_id,
        }))
    }

    /// 表不在就建：建表、按交易日（identity）分区，两次提交。中间断了，下次进来补上分区那一步。
    pub fn ensure_table(&self, def: &TableDef) -> Result<TableHandle> {
        let snapshot = self.latest()?;
        let at = snapshot.snapshot_id;
        let schemas = self.runtime.block_on(self.backend.schemas_at(at))?;
        let schema_id = schemas
            .iter()
            .find(|schema| schema.schema_name == SCHEMA)
            .map(|schema| schema.schema_id);
        let existing = match schema_id {
            Some(id) => self
                .runtime
                .block_on(self.backend.tables_at(id, at))?
                .into_iter()
                .find(|t| t.table_name == def.name),
            None => None,
        };
        let table_id = match existing {
            Some(table) => table.table_id,
            None => {
                let columns = def
                    .columns
                    .iter()
                    .enumerate()
                    .map(|(index, column)| CreateTableColumn {
                        column_id: ColumnId(index as i64 + 1),
                        column_order: index as i64 + 1,
                        column_name: column.name.to_string(),
                        column_type: column.kind.ducklake().to_string(),
                        nulls_allowed: column.nullable,
                        parent_column: None,
                    })
                    .collect();
                self.runtime
                    .block_on(self.backend.commit_create_table(CreateTableCommit {
                        schema_name: SCHEMA.to_string(),
                        table_name: def.name.to_string(),
                        columns,
                        commit_message: format!("create {}", def.name),
                    }))?;
                let snapshot = self.latest()?;
                let schemas = self.runtime.block_on(self.backend.schemas_at(snapshot.snapshot_id))?;
                let schema = schemas.into_iter().find(|schema| schema.schema_name == SCHEMA);
                let tables = match schema {
                    Some(schema) => self
                        .runtime
                        .block_on(self.backend.tables_at(schema.schema_id, snapshot.snapshot_id))?,
                    None => Vec::new(),
                };
                match tables.into_iter().find(|table| table.table_name == def.name) {
                    Some(table) => table.table_id,
                    None => return broken(format!("建表 {} 提交了却查不到", def.name)),
                }
            }
        };
        let snapshot = self.latest()?;
        let partitions = self
            .runtime
            .block_on(self.backend.partition_info_at(table_id, snapshot.snapshot_id))?;
        if partitions.is_empty() {
            let entries = self
                .runtime
                .block_on(self.backend.columns_at(table_id, snapshot.snapshot_id))?;
            let Some(date) = entries.iter().find(|entry| entry.column_name == PARTITION_COLUMN) else {
                return broken(format!("表 {} 没有 {PARTITION_COLUMN} 列，分不了区", def.name));
            };
            self.runtime
                .block_on(self.backend.commit_partitioning(PartitioningCommit {
                    table_id,
                    expected_snapshot: snapshot.snapshot_id,
                    columns: vec![PartitionColumnCommit {
                        column_id: date.column_id,
                        transform: PartitionTransform::Identity,
                    }],
                    commit_message: format!("partition {} by {PARTITION_COLUMN}", def.name),
                }))?;
        }
        let snapshot = self.latest()?;
        match self.find_table_at(def, &snapshot)? {
            Some(handle) => Ok(handle),
            None => broken(format!("表 {} 建好了却查不到", def.name)),
        }
    }

    /// 现在算数的文件（最新快照里有效的），带它是哪一天的。
    pub fn live_files(&self, table: &TableHandle) -> Result<Vec<LiveFile>> {
        let snapshot = self.latest()?;
        self.live_files_at(table, &snapshot)
    }

    fn live_files_at(&self, table: &TableHandle, snapshot: &Snapshot) -> Result<Vec<LiveFile>> {
        let files = self
            .runtime
            .block_on(self.backend.data_files_at(table.table_id, snapshot.snapshot_id))?;
        let values = self
            .runtime
            .block_on(self.backend.file_partition_values(table.table_id))?;
        let day_of: HashMap<i64, String> = values
            .into_iter()
            .filter(|value| value.partition_key_index == 0)
            .filter_map(|value| value.partition_value.map(|day| (value.data_file_id.0, day)))
            .collect();
        let mut live = Vec::with_capacity(files.len());
        for file in files {
            let Some(day) = day_of.get(&file.data_file_id.0) else {
                return broken(format!("目录库里的文件 {} 没有记它是哪一天的", file.path));
            };
            if !file.path_is_relative {
                return broken(format!("目录库里的文件 {} 记的是绝对路径，不认", file.path));
            }
            live.push(LiveFile {
                id: file.data_file_id,
                day: day.clone(),
                relative_path: format!("{}{}", table.directory, file.path),
            });
        }
        Ok(live)
    }

    /// 把写好的文件登记成这一天的数；这一天原来有文件就整天替换（一个事务）。返回是不是替换。
    pub fn commit_day(&self, table: &TableHandle, day: &str, relative: &str, staged: &StagedFile) -> Result<bool> {
        let snapshot = self.latest()?;
        let old: Vec<DataFileId> = self
            .live_files_at(table, &snapshot)?
            .into_iter()
            .filter(|file| file.day == day)
            .map(|file| file.id)
            .collect();
        let data_file_id = DataFileId(snapshot.next_file_id);
        let Some(path_in_table) = relative.strip_prefix(table.directory.as_str()) else {
            return broken(format!("文件 {relative} 不在表目录 {} 里", table.directory));
        };
        let file = AppendFile {
            table_id: table.table_id,
            expected_snapshot: snapshot.snapshot_id,
            data_file_id,
            begin_snapshot: None,
            path: path_in_table.to_string(),
            path_is_relative: true,
            record_count: staged.rows as i64,
            file_size_bytes: staged.size_bytes as i64,
            footer_size: None,
            row_id_start: None,
            explicit_row_ids: false,
            column_stats: staged
                .stats
                .iter()
                .map(|stats| FileColumnStats {
                    data_file_id,
                    table_id: table.table_id,
                    column_id: stats.column_id,
                    column_size_bytes: None,
                    value_count: Some(staged.rows as i64),
                    null_count: Some(stats.null_count as i64),
                    min_value: stats.min.clone(),
                    max_value: stats.max.clone(),
                    contains_nan: stats.contains_nan,
                    extra_stats: None,
                })
                .collect(),
            variant_stats: Vec::new(),
            partition_id: Some(table.partition_id),
            partition_values: vec![FilePartitionValue {
                data_file_id,
                table_id: table.table_id,
                partition_key_index: 0,
                partition_value: Some(day.to_string()),
            }],
            encryption_key: None,
            mapping_id: None,
            partial_max: None,
        };
        if old.is_empty() {
            self.runtime.block_on(self.backend.commit_append_files(vec![file]))?;
            Ok(false)
        } else {
            self.runtime
                .block_on(self.backend.commit_rewrite_data_files(RewriteDataFilesCommit {
                    table_id: table.table_id,
                    expected_snapshot: snapshot.snapshot_id,
                    source_data_file_ids: old,
                    rewritten_files: vec![file],
                }))?;
            Ok(true)
        }
    }

    /// 所有表现在算数的文件，相对 `files/`（清孤儿用）。
    pub fn all_live_paths(&self) -> Result<HashSet<String>> {
        let mut paths = HashSet::new();
        for def in crate::schema::TABLES {
            if let Some(handle) = self.find_table(def)? {
                paths.extend(self.live_files(&handle)?.into_iter().map(|file| file.relative_path));
            }
        }
        Ok(paths)
    }

    /// 删掉整天替换后的旧文件，并把删掉的从目录库的等删队列里去掉。
    pub fn drop_retired_files(&self, files_dir: &Path) -> Result<()> {
        // 被换掉的文件还挂在旧快照上；DuckLake 要等旧快照过期才把它们排进等删队列。我们不做时间旅行，只留最新一个快照。
        let latest = self.latest()?.snapshot_id;
        let old: Vec<_> = self
            .runtime
            .block_on(self.backend.snapshots())?
            .into_iter()
            .map(|snapshot| snapshot.snapshot_id)
            .filter(|id| *id < latest)
            .collect();
        if !old.is_empty() {
            self.runtime
                .block_on(self.backend.expire_snapshots(ExpireSnapshotsOptions::versions(old)))?;
        }
        // 等删队列里记的是相对数据目录的路径；只认相对的，拼到现在的 `files/` 上（库里记的绝对数据路径在目录搬家后是旧的）。
        let retired = self.runtime.block_on(self.backend.files_scheduled_for_deletion())?;
        let mut gone = Vec::new();
        for file in retired {
            if !file.path_is_relative || file.path.split('/').any(|part| part == "..") {
                continue;
            }
            match fs::remove_file(files_dir.join(&file.path)) {
                Ok(()) => gone.push(file.data_file_id),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => gone.push(file.data_file_id),
                // 删不掉（Windows 上还有人开着）：留在队列里，下次再删。
                Err(_) => {}
            }
        }
        if !gone.is_empty() {
            self.runtime
                .block_on(self.backend.remove_files_scheduled_for_deletion(gone))?;
        }
        Ok(())
    }
}
