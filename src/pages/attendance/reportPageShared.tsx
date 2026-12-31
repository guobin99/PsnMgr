import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Modal,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, DownloadOutlined, PrinterOutlined, SettingOutlined, CameraOutlined, HistoryOutlined } from '@ant-design/icons';
import { reportApi } from '@/services/attendanceData';
import { errText } from './shared';
import { fmtNum, LongText, sectRangeText, usePerm, type Row } from './dataPageShared';

export interface ColMetaItem {
  key: string;
  dbColumn?: string;
  title: string;
  group?: string;
  kind?: string;
  editable?: boolean;
}

/* ==================== 考勤日报 / 每日考勤 / 历史考勤共用列定义 ==================== */

/** 固定基础列：三页一致；每日考勤中「未计算」行在班次列显示标签 */
export function buildDailyBaseColumns(options?: { showDuplicate?: boolean }): any[] {
  return [
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 95, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 90, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 120, ellipsis: true },
    { title: '日期', dataIndex: 'worktimeDate', key: 'worktimeDate', width: 106 },
    { title: '星期', dataIndex: 'ofWeek', key: 'ofWeek', width: 62, render: (v: string) => v || '—' },
    {
      title: '班次',
      dataIndex: 'className',
      key: 'className',
      width: 105,
      render: (v: string, r: Row) => (
        r.hasDaily === false
          ? <Tag>未计算</Tag>
          : <span>{v || '—'}{options?.showDuplicate && r.duplicate ? <Tag color="orange" style={{ marginLeft: 4 }}>重复</Tag> : null}</span>
      ),
    },
  ];
}

/** 可配置列（三页共用；classData 为 CS 日报表中的「班次串」即班次计划上下班时间） */
export const ALL_DAILY_METRIC_COLS: ColMetaItem[] = [
  { key: 'classNo', title: '班次编号', group: '日期班次' },
  { key: 'classData', title: '班次时间', group: '日期班次' },
  { key: 'sect1', title: '段1到/走', group: '刷卡时段' },
  { key: 'sect2', title: '段2到/走', group: '刷卡时段' },
  { key: 'sect3', title: '段3到/走', group: '刷卡时段' },
  { key: 'sect4', title: '段4到/走', group: '刷卡时段' },
  { key: 'sect5', title: '段5到/走', group: '刷卡时段' },
  { key: 'mustWork', title: '应出勤(时)', group: '工时' },
  { key: 'factWork', title: '实出勤(时)', group: '工时' },
  { key: 'absentWork', title: '缺勤(时)', group: '工时' },
  { key: 'leaveHour', title: '请假(时)', group: '请假加班' },
  { key: 'leaveName', title: '假种', group: '请假加班' },
  { key: 'leaveData', title: '请假串', group: '请假加班' },
  { key: 'overtimeHour', title: '加班(时)', group: '请假加班' },
  { key: 'overtimeClass', title: '加班类别', group: '请假加班' },
  { key: 'lateMinute', title: '迟到(分)', group: '迟到早退' },
  { key: 'earlyMinute', title: '早退(分)', group: '迟到早退' },
  { key: 'lateData', title: '迟到串', group: '迟到早退' },
  { key: 'earlyData', title: '早退串', group: '迟到早退' },
  { key: 'reason', title: '异常原因', group: '异常' },
  { key: 'brushData', title: '刷卡串', group: '原始串' },
];

export const DEFAULT_DAILY_KEYS = [
  'classData',
  'sect1', 'sect2', 'sect3',
  'mustWork', 'factWork', 'absentWork', 'leaveHour', 'leaveName', 'overtimeHour', 'lateMinute', 'earlyMinute', 'reason',
];

/** 按列配置顺序生成可配置列（顺序与可见列一致，三页渲染口径统一） */
export function buildDailyMetricColumns(visibleKeys: string[]): any[] {
  const meta = new Map(ALL_DAILY_METRIC_COLS.map((c) => [c.key, c]));
  return visibleKeys.map((k) => {
    const m = meta.get(k);
    if (!m) return null;
    if (k === 'classNo') {
      return { title: m.title, dataIndex: k, key: k, width: 100, render: (v: unknown) => v || '—' };
    }
    if (k === 'classData') {
      return { title: m.title, dataIndex: k, key: k, width: 180, render: (v: unknown) => <LongText text={v == null ? '' : String(v)} width={170} /> };
    }
    if (/^sect[1-5]$/.test(k)) {
      const idx = Number(k.slice(4));
      return { title: m.title, dataIndex: k, key: k, width: 118, render: (_: unknown, r: Row) => sectRangeText(r, idx) || '—' };
    }
    const isText = /Name|Data|reason|Class/.test(k);
    return {
      title: m.title,
      dataIndex: k,
      key: k,
      width: isText ? (k === 'reason' || k === 'brushData' || k === 'leaveData' ? 170 : 105) : 96,
      align: isText ? 'left' : 'right',
      render: (v: unknown) => {
        if (isText) return k === 'leaveName' || k === 'overtimeClass' ? (v ? String(v) : '—') : <LongText text={v == null ? '' : String(v)} width={155} />;
        if (k === 'lateMinute' || k === 'earlyMinute' || k === 'absentWork') {
          return Number(v) > 0 ? <span style={{ color: '#d4380d', fontWeight: 600 }}>{fmtNum(v, 2)}</span> : fmtNum(v, 2);
        }
        return fmtNum(v, 2);
      },
    };
  }).filter(Boolean) as any[];
}

/* ==================== 列配置（按用户本地记忆） ==================== */

function storageUserKey(): string {
  try {
    const raw = localStorage.getItem('psnmgr.user') || localStorage.getItem('user') || '';
    const u = raw ? JSON.parse(raw) : null;
    return String(u?.userId || u?.userName || 'guest');
  } catch { return 'guest'; }
}

export function useColumnConfig(pageKey: string, allCols: ColMetaItem[], defaultKeys: string[]) {
  const storageKey = `kq.report.cols.${storageUserKey()}.${pageKey}`;
  const [visibleKeys, setVisibleKeysState] = useState<string[]>(defaultKeys);
  const [inited, setInited] = useState(false);

  useEffect(() => {
    if (inited || !allCols.length) return;
    const valid = new Set(allCols.map((c) => c.key));
    let next = defaultKeys;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null') as string[] | null;
      if (Array.isArray(saved) && saved.length) {
        // 兼容旧列配置：将 sect1InFact / sect1OutFact 等映射回合并列 sect1
        const migrated: string[] = [];
        for (const raw of saved) {
          const k = String(raw);
          const m = /^sect([1-5])(?:InFact|OutFact)$/.exec(k);
          const target = m ? `sect${m[1]}` : k;
          if (valid.has(target) && !migrated.includes(target)) migrated.push(target);
        }
        if (migrated.length) next = migrated;
      }
    } catch { /* 本地存储不可用则使用默认 */ }
    setVisibleKeysState(next);
    setInited(true);
  }, [allCols, defaultKeys, inited, storageKey]);

  const setVisibleKeys = (keys: string[]) => {
    setVisibleKeysState(keys);
    try { localStorage.setItem(storageKey, JSON.stringify(keys)); } catch { /* 忽略 */ }
  };
  const reset = () => setVisibleKeys(defaultKeys);
  return { visibleKeys, setVisibleKeys, reset };
}

export function ColumnConfigModal({
  open,
  onClose,
  allCols,
  visibleKeys,
  defaultKeys,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  allCols: ColMetaItem[];
  visibleKeys: string[];
  defaultKeys: string[];
  onApply: (keys: string[]) => void;
}) {
  const [draft, setDraft] = useState<string[]>(visibleKeys);
  useEffect(() => { if (open) setDraft(visibleKeys); }, [open, visibleKeys]);

  const orderedAll = useMemo(() => {
    const set = new Set(draft);
    return [...draft.map((k) => allCols.find((c) => c.key === k)).filter(Boolean) as ColMetaItem[], ...allCols.filter((c) => !set.has(c.key))];
  }, [allCols, draft]);

  const move = (key: string, delta: number) => {
    const idx = draft.indexOf(key);
    if (idx < 0) return;
    const to = idx + delta;
    if (to < 0 || to >= draft.length) return;
    const next = [...draft];
    [next[idx], next[to]] = [next[to], next[idx]];
    setDraft(next);
  };

  return (
    <Modal
      title="显示列配置（勾选显隐，箭头调整列顺序）"
      open={open}
      width={620}
      onCancel={onClose}
      onOk={() => { onApply(draft.length ? draft : defaultKeys); onClose(); }}
      okText="应用"
    >
      <div style={{ marginBottom: 10 }}>
        <Space>
          <Button size="small" onClick={() => setDraft(defaultKeys)}>恢复默认</Button>
          <Button size="small" onClick={() => setDraft(allCols.map((c) => c.key))}>全选</Button>
          <Typography.Text type="secondary">已选 {draft.length} / {allCols.length} 列（人员与班次基础列固定显示）</Typography.Text>
        </Space>
      </div>
      <div style={{ maxHeight: 420, overflow: 'auto', border: '1px solid #f0f0f0', borderRadius: 6, padding: 8 }}>
        {orderedAll.map((c) => {
          const checked = draft.includes(c.key);
          return (
            <div key={c.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 6px', borderBottom: '1px solid #fafafa' }}>
              <Checkbox checked={checked} onChange={(e) => setDraft(e.target.checked ? [...draft, c.key] : draft.filter((k) => k !== c.key))}>
                {c.title}{c.group ? <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>{c.group}</Typography.Text> : null}
              </Checkbox>
              {checked ? (
                <Space size={0}>
                  <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={draft[0] === c.key} onClick={() => move(c.key, -1)} />
                  <Button size="small" type="text" icon={<ArrowDownOutlined />} disabled={draft[draft.length - 1] === c.key} onClick={() => move(c.key, 1)} />
                </Space>
              ) : null}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/* ==================== 快照列表弹窗 ==================== */

export function SnapshotsModal({ open, reportType, onClose }: { open: boolean; reportType: string; onClose: () => void }) {
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [metaInfo, setMetaInfo] = useState<{ keepDays?: number; keepCount?: number }>({});

  const load = async (p = page) => {
    setLoading(true);
    try {
      const res = await reportApi.snapshots(reportType, p, 20);
      setItems(res.items || []);
      setTotal(res.total || 0);
      setMetaInfo({ keepDays: res.keepDays, keepCount: res.keepCount });
    } catch (e) {
      message.error(errText(e, '加载快照列表失败'));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { if (open) { setPage(1); void load(1); } }, [open, reportType]);

  return (
    <Modal title="报表快照记录（保留文件可下载，过期快照仅保留元数据）" open={open} width={980} footer={<Button onClick={onClose}>关闭</Button>} onCancel={onClose}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
        当前策略：按保留次数 {metaInfo.keepCount ?? 20} 次、保留天数 {metaInfo.keepDays ?? 180} 天清理磁盘文件，元数据长期保留。
      </Typography.Paragraph>
      <Table
        size="small"
        rowKey="snapshotId"
        loading={loading}
        dataSource={items}
        pagination={{ current: page, pageSize: 20, total, onChange: (p) => { setPage(p); void load(p); } }}
        scroll={{ x: 900 }}
        columns={[
          { title: 'ID', dataIndex: 'snapshotId', width: 60 },
          { title: '类型', dataIndex: 'reportTypeName', width: 110 },
          {
            title: '账套/账套集合',
            key: 'acc',
            width: 150,
            render: (_: unknown, r: Row) => (r.accounts && r.accounts.length ? r.accounts.join(', ') : r.accountCode || '—'),
          },
          { title: '行数', dataIndex: 'rowCount', width: 80, align: 'right' as const },
          {
            title: '结果校验和（SHA256）',
            key: 'ck',
            width: 170,
            render: (_: unknown, r: Row) => (
              <Tooltip title={`完整校验和：${r.checksum}\n口径版本：${r.schemaVersion}`}>
                <Typography.Text copyable={{ text: r.checksum }} style={{ fontSize: 12 }}>{String(r.checksum || '').slice(0, 14)}…</Typography.Text>
              </Tooltip>
            ),
          },
          { title: '生成人', dataIndex: 'operator', width: 85 },
          { title: '生成时间', dataIndex: 'createTime', width: 160 },
          { title: '范围/备注', dataIndex: 'remark', ellipsis: true },
          {
            title: '状态',
            dataIndex: 'statusText',
            width: 140,
            render: (v: string, r: Row) => <Tag color={r.fileAvailable ? 'green' : 'default'}>{v || (r.fileAvailable ? '可下载' : '已过期')}</Tag>,
          },
          {
            title: '操作',
            key: 'op',
            width: 95,
            fixed: 'right',
            render: (_: unknown, r: Row) => (
              <Button
                size="small"
                type="link"
                disabled={!r.fileAvailable}
                onClick={() => void reportApi.snapshotDownload(r.snapshotId, r.fileName || `快照_${r.snapshotId}.csv`).then((res) => { if (res.fileName) message.success('快照文件已下载'); }).catch((e) => message.error(errText(e, '快照下载失败')))}
              >
                下载
              </Button>
            ),
          },
        ]}
      />
    </Modal>
  );
}

/* ==================== 报表通用工具栏（导出/快照/打印/列配置） ==================== */

export function ReportToolBar({
  reportType,
  allCols,
  visibleKeys,
  defaultKeys,
  onColumnsChange,
  buildFilter,
  onAsyncJob,
  extraButtons,
  exportColumnPrefix,
}: {
  reportType: 'daily' | 'monthly' | 'yearly';
  allCols: ColMetaItem[];
  visibleKeys: string[];
  defaultKeys: string[];
  onColumnsChange: (keys: string[]) => void;
  buildFilter: () => Row;
  onAsyncJob: (jobId: string, label?: string) => void;
  extraButtons?: ReactNode;
  exportColumnPrefix?: string[];
}) {
  const { has } = usePerm();
  const [exporting, setExporting] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [colOpen, setColOpen] = useState(false);
  const [snapOpen, setSnapOpen] = useState(false);

  const doExport = async () => {
    setExporting(true);
    try {
      const filter = buildFilter();
      filter.columns = [...(exportColumnPrefix || []), ...visibleKeys];
      const res = reportType === 'daily'
        ? await reportApi.dailyExport(filter)
        : reportType === 'monthly'
          ? await reportApi.monthlyExport(filter)
          : await reportApi.yearlyExport(filter);
      if (res.async && res.jobId) {
        onAsyncJob(res.jobId, `异步导出（${res.job?.rowCount || ''}）`);
        message.info('导出数据已转为后台异步任务，完成后请在下方作业进度面板下载文件');
      } else {
        message.success(`导出完成，已开始下载${res.fileName ? `：${res.fileName}` : ''}`);
      }
    } catch (e) {
      message.error(errText(e, '导出失败'));
    } finally {
      setExporting(false);
    }
  };

  const doSnapshot = async () => {
    setSnapping(true);
    try {
      const filter = buildFilter();
      filter.columns = [...(exportColumnPrefix || []), ...visibleKeys];
      const res = reportType === 'daily'
        ? await reportApi.dailySnapshot(filter)
        : reportType === 'monthly'
          ? await reportApi.monthlySnapshot(filter)
          : await reportApi.yearlySnapshot(filter);
      Modal.success({
        title: '快照已生成',
        content: `快照号：${res.snapshotId}；行数：${res.rowCount}；口径：${res.schemaVersion || 'kq-report-1.0'}；校验和：${String(res.checksum || '').slice(0, 16)}…（可在“快照记录”中下载 CSV）`,
      });
    } catch (e) {
      message.error(errText(e, '快照生成失败'));
    } finally {
      setSnapping(false);
    }
  };

  return (
    <>
      <div className="no-print">
        <Space wrap>
          {extraButtons}
          {has('attendance:report:export') ? <Button type="primary" ghost icon={<DownloadOutlined />} loading={exporting} onClick={() => void doExport()}>导出 Excel</Button> : null}
          {has('attendance:report:snapshot') ? <Button icon={<CameraOutlined />} loading={snapping} onClick={() => void doSnapshot()}>生成快照</Button> : null}
          <Button icon={<HistoryOutlined />} onClick={() => setSnapOpen(true)}>快照记录</Button>
          <Button icon={<SettingOutlined />} onClick={() => setColOpen(true)}>列配置</Button>
          <Button icon={<PrinterOutlined />} onClick={() => window.print()}>打印</Button>
        </Space>
      </div>
      <ColumnConfigModal open={colOpen} onClose={() => setColOpen(false)} allCols={allCols} visibleKeys={visibleKeys} defaultKeys={defaultKeys} onApply={onColumnsChange} />
      <SnapshotsModal open={snapOpen} reportType={reportType} onClose={() => setSnapOpen(false)} />
    </>
  );
}

/* ==================== 月报/年报通用列、汇总与展开 ==================== */

export const DEFAULT_MONTH_METRIC_KEYS = [
  'mustWorkHour', 'mustWorkDays', 'factWorkHour', 'factWorkDays',
  'absentWorkHour', 'absentWorkDays', 'overtimeHour', 'overrestHour', 'overholidayHour',
  'totalLateMinute', 'totalLateTimes', 'totalEarlyMinute', 'totalEarlyTimes',
  'totalLeaveHour', 'totalLeaveDays',
];

export function defaultMonthKeys(allCols: ColMetaItem[]): string[] {
  const valid = new Set(allCols.map((c) => c.key));
  const base = DEFAULT_MONTH_METRIC_KEYS.filter((k) => valid.has(k));
  return base.length ? base : allCols.filter((c) => c.group !== '请假明细' && c.group !== '自定义').slice(0, 15).map((c) => c.key);
}

export function buildMonthColumns(metaCols: ColMetaItem[], visibleKeys: string[], renderActions?: (r: Row) => ReactNode): any[] {
  const map = new Map(metaCols.map((c) => [c.key, c]));
  const cols: any[] = [
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 92, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 88, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 120, ellipsis: true },
    { title: '班次', dataIndex: 'className', key: 'className', width: 95, render: (v: any, r: Row) => v || r.classNo || '—' },
    { title: '状态', dataIndex: 'processed', key: 'processed', width: 80, render: (v: any) => (v === false ? <Tag>未处理</Tag> : <Tag color="green">已处理</Tag>) },
  ];
  visibleKeys.forEach((k) => {
    const m = map.get(k);
    if (!m) return;
    cols.push({
      title: m.title,
      dataIndex: k,
      key: k,
      width: 102,
      align: 'right',
      render: (v: any, r: Row) => (v == null || r.processed === false ? <span style={{ color: '#bbb' }}>{r.processed === false ? '—' : fmtNum(v, 0)}</span> : fmtNum(v, m.kind === 'float' ? 2 : 0)),
    });
  });
  if (renderActions) cols.push({ title: '操作', key: 'action', width: 150, fixed: 'right', render: (_: unknown, r: Row) => renderActions(r) });
  return cols;
}

export function monthSummaryNode(summary: Row | undefined, visibleKeys: string[], metaCols: ColMetaItem[], tailSpan = 0): ReactNode {
  const map = new Map(metaCols.map((c) => [c.key, c]));
  const leadSpan = 5;
  return (
    <Table.Summary fixed>
      <Table.Summary.Row style={{ fontWeight: 600, background: '#fafafa' }}>
        <Table.Summary.Cell index={0} colSpan={leadSpan}>
          合计（已处理 {summary?.processedRows ?? summary?.persons ?? 0} 人）
        </Table.Summary.Cell>
        {visibleKeys.map((k, i) => {
          const m = map.get(k);
          const v = summary?.[k];
          return (
            <Table.Summary.Cell key={k} index={i + leadSpan} align="right">
              {v === undefined || v === null ? '' : fmtNum(v, m?.kind === 'float' ? 2 : 0)}
            </Table.Summary.Cell>
          );
        })}
        {tailSpan > 0 ? (
          <Table.Summary.Cell index={visibleKeys.length + leadSpan} colSpan={tailSpan} align="right">
            <Tooltip title="人均实出勤（小时 / 天数）">
              <span>人均 {fmtNum(summary?.avgFactWorkHour, 2)}h / {fmtNum(summary?.avgFactWork, 2)}天</span>
            </Tooltip>
          </Table.Summary.Cell>
        ) : null}
      </Table.Summary.Row>
    </Table.Summary>
  );
}

export function MonthlyExpanded({ record, meta }: { record: Row; meta: Row | null | undefined }) {
  if (!meta) return null;
  const leaveKinds: Row[] = meta.leaveKinds || [];
  const customRaw = meta.customNames;
  const customNames: string[] = Array.isArray(customRaw)
    ? customRaw.map((x) => String(x))
    : Array.from({ length: 12 }, (_, i) => String(customRaw?.[String.fromCharCode(65 + i)] || `记号${String.fromCharCode(65 + i)}上班次数`));
  const letters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];

  if (record.processed === false) {
    return <Alert type="info" showIcon message="该人员当前账套月报尚未生成（可在上方点击“生成月报”处理）" />;
  }

  // 6 行 × 3 组假种列展示
  const leaveRows: Row[] = [];
  for (let r = 0; r < 6; r++) {
    const item: Row = { key: r };
    for (let g = 0; g < 3; g++) {
      const lk = leaveKinds[r + g * 6];
      if (lk) {
        const colIdx = g * 3;
        item[`name${colIdx}`] = `${lk.kindNo} ${lk.kindName || ''}`;
        item[`h${colIdx}`] = fmtNum(record[lk.hourKey], 2);
        item[`d${colIdx}`] = fmtNum(record[lk.daysKey], 2);
      }
    }
    leaveRows.push(item);
  }
  const leaveCols: any[] = [];
  for (let g = 0; g < 3; g++) {
    const colIdx = g * 3;
    leaveCols.push(
      { title: '假种', dataIndex: `name${colIdx}`, key: `n${g}`, width: 150 },
      { title: '工时', dataIndex: `h${colIdx}`, key: `h${g}`, width: 70, align: 'right' },
      { title: '天数', dataIndex: `d${colIdx}`, key: `d${g}`, width: 65, align: 'right' },
    );
  }

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={10}>
      <div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>J101–J118 假种明细（只读，来源于请假单据汇总，不在此处修改）</Typography.Text>
        <Table size="small" pagination={false} dataSource={leaveRows} columns={leaveCols} style={{ marginTop: 4 }} />
      </div>
      <div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>记号 A–L 上班次数统计列（名称取自系统配置）</Typography.Text>
        <Table
          size="small"
          pagination={false}
          style={{ marginTop: 4 }}
          dataSource={[letters.reduce((acc, k, i) => ({ ...acc, [`v${k}`]: record[k], key: i }), { key: 1 })]}
          columns={letters.map((k, i) => ({ title: customNames[i] || `记号${k.toUpperCase()}上班次数`, dataIndex: `v${k}`, key: k, align: 'right' as const, width: 125 }))}
        />
      </div>
    </Space>
  );
}
