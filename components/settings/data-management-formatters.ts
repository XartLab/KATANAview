export function humanizeKey(key: string): string {
  const labels: Record<string, string> = {
    status: '状态',
    state: '状态',
    count: '记录数',
    rows: '行数',
    symbols: '标的数',
    instruments: '证券数',
    earliest: '最早日期',
    latest: '最新日期',
    start_date: '起始日期',
    end_date: '结束日期',
    updated_at: '更新时间',
    fetched_at: '获取时间',
    size: '大小',
    bytes: '字节数',
    database_size: '数据库大小',
    disk_usage: '磁盘占用',
    daily: '日线',
    minute: '分钟线',
    enriched: 'Enriched',
    version: '版本',
    provider: '数据源',
    message: '说明',
  }
  return labels[key] ?? key.replaceAll('_', ' ').replace(/\b\w/g, (character) => character.toUpperCase())
}
