import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Checkbox, DatePicker, Descriptions, Drawer, Modal, Popconfirm, Progress, Select, Space, Table, Tag, Tooltip, TreeSelect, Typography, message } from 'antd';
import { CheckCircleOutlined, CloseCircleOutlined, CloseOutlined, DownOutlined, DownloadOutlined, EyeInvisibleOutlined, EyeOutlined, LoadingOutlined, ReloadOutlined, UpOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { usePermission } from '@/hooks/usePermission';
import { dataApi, reportApi } from '@/services/attendanceData';
import type { CardDeptNode } from '@/types/card';
import { buildCardDeptTreeSelectOptions, matchCardDeptOption } from '../card/shared';
import { errText } from './shared';

export type Row = Record<string, any>;

/** 跨三端一致的按钮权限判断（兼容 .has 与 .can 两种实现） */
export function usePerm() {
  const perm = usePermission() as any;
  return useMemo(
    () => ({
      has: (code?: string) => {
        if (!code) return true;
        const fn = perm.has || perm.can;
        return typeof fn === 'function' ? Boolean(fn.call(perm, code)) : false;
      },
    }),
    [perm],
  );
}

export function pick(obj: Row | undefined | null, ...keys: string[]): any {
  if (!obj) return undefined;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

export function fmtNum(v: unknown, digits = 2): string {
  if (v === undefined || v === null || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return String(Number(n.toFixed(digits)));
}

export function defaultRangeOf(account: Row | null | undefined, days = 7): [Dayjs, Dayjs] {
  const today = dayjs().startOf('day');
  const b = account?.dateBgn && dayjs(account.dateBgn).isValid() ? dayjs(account.dateBgn) : today.subtract(days - 1, 'day');
  const e = account?.dateEnd && dayjs(account.dateEnd).isValid() ? dayjs(account.dateEnd) : today.add(10, 'year');
  let end = today;
  if (end.isAfter(e)) end = e;
  if (end.isBefore(b)) end = b;
  let start = end.subtract(days - 1, 'day');
  if (start.isBefore(b)) start = b;
  return [start, end];
}

export function rangeToStr(range?: [Dayjs | null, Dayjs | null] | null): { dateBgn?: string; dateEnd?: string } {
  return {
    dateBgn: range?.[0] ? range[0].format('YYYY-MM-DD') : undefined,
    dateEnd: range?.[1] ? range[1].format('YYYY-MM-DD') : undefined,
  };
}

export function useUrlQuery(): URLSearchParams {
  return useMemo(() => new URLSearchParams(window.location.search || ''), []);
}

export function useDataMeta(enabled = true) {
  const [meta, setMeta] = useState<Row | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError(null);
    try {
      setMeta(await dataApi.meta());
    } catch (e) {
      setError(errText(e, '加载考勤数据元信息失败'));
    } finally {
      setLoading(false);
    }
  }, [enabled]);
  useEffect(() => { void reload(); }, [reload]);
  return {
    meta,
    loading,
    error,
    reload,
    departments: (meta?.departments || []) as Row[],
    persons: (meta?.persons || []) as Row[],
    classes: (meta?.classes || []) as Row[],
    mocs: (meta?.mocs || []) as Row[],
    params: (meta?.params || {}) as Row,
    account: (meta?.account || null) as Row | null,
    canWrite: Boolean(meta?.canWrite ?? meta?.account?.accountFlag === 0),
    serviceAddress: (meta?.serviceAddress || null) as Row | null,
  };
}

/* ==================== 标签与展示 ==================== */

export function JobStatusTag({ status, statusText }: { status?: number; statusText?: string }) {
  const st = Number(status ?? 0);
  const color = st === 1 ? 'processing' : st === 2 ? 'green' : st === 3 ? 'orange' : st === 4 ? 'red' : 'default';
  const label = statusText || (st === 0 ? '排队中' : st === 1 ? '执行中' : st === 2 ? '成功' : st === 3 ? '部分失败' : st === 4 ? '失败' : '已取消');
  return <Tag color={color}>{label}</Tag>;
}

export function flagColorOf(flag?: number): string {
  const f = Number(flag ?? 0);
  if (f < 10) return 'default';
  if (f < 20) return 'blue';
  if (f === 21) return 'green';
  if (f === 22) return 'orange';
  return 'purple';
}

/** Data_Flag（数据标志）与 Data_In / Data_Out 的业务说明，页面列头、图例与标签共用 */
export const FLAG_HELP_TEXT = '数据标志表示每条原始刷卡记录的类别：0 未识别（待整理）、10–19 刷卡、21 外进、22 外出、其余为其它。执行「数据整理」时，按机号阈值自动识别未识别记录（Data_Flag<10）：机号 ≥ KQ_OutIn（默认 61）记为 21 外进；KQ_OutLeave（默认 31）≤ 机号 < KQ_OutIn 记为 22 外出；其余记为 10 刷卡。';
export const INOUT_HELP_TEXT = '外进刷卡时刻（Data_In）与外出刷卡时刻（Data_Out）由「数据整理」生成：将同一人当日 Data_Flag=21（外进）的刷卡时刻拼成 Data_In，Data_Flag=22（外出）的刷卡时刻拼成 Data_Out；多个时刻按升序以空格分隔。';

export function FlagTag({ value, text }: { value?: number; text?: string }) {
  const f = value == null ? 0 : Number(value);
  const label = text || (f === 21 ? '外进' : f === 22 ? '外出' : f === 0 ? '未识别' : f >= 10 && f < 20 ? '刷卡' : '其它');
  return (
    <Tooltip title={FLAG_HELP_TEXT}>
      <Tag color={flagColorOf(f)}>{`${label} ${f}`}</Tag>
    </Tooltip>
  );
}

export function FlagLegend() {
  return (
    <Tooltip title={FLAG_HELP_TEXT}>
      <Space size={4} wrap style={{ cursor: 'help' }}>
        <span style={{ color: '#888', fontSize: 12 }}>数据标志：</span>
        <Tag color="default">0 未识别（待整理）</Tag>
        <Tag color="blue">10–19 刷卡</Tag>
        <Tag color="green">21 外进</Tag>
        <Tag color="orange">22 外出</Tag>
        <Tag color="purple">其它</Tag>
      </Space>
    </Tooltip>
  );
}

export function LongText({ text, width = 180 }: { text?: string | null; width?: number }) {
  const val = text || '';
  if (!val) return <span style={{ color: '#bbb' }}>—</span>;
  return (
    <Tooltip title={<div style={{ wordBreak: 'break-all', maxWidth: 560, maxHeight: 320, overflow: 'auto' }}>{val}</div>} placement="topLeft">
      <span style={{ display: 'inline-block', maxWidth: width, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>{val}</span>
    </Tooltip>
  );
}

export function StatStrip({
  items,
  activeKey,
  onSelect,
}: {
  items: Array<{ key: string; label: string; value: ReactNode; color?: string }>;
  activeKey?: string | null;
  onSelect?: (key: string) => void;
}) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
      {items.map((it) => {
        const active = activeKey && activeKey === it.key;
        return (
          <div
            key={it.key}
            onClick={() => onSelect?.(it.key)}
            style={{
              flex: '1 1 130px',
              minWidth: 120,
              background: active ? '#e6f4ff' : '#fff',
              border: `1px solid ${active ? '#1677ff' : '#eef0f3'}`,
              borderRadius: 6,
              padding: '8px 14px',
              cursor: onSelect ? 'pointer' : 'default',
            }}
          >
            <div style={{ fontSize: 12, color: '#666' }}>{it.label}</div>
            <div style={{ fontSize: 20, fontWeight: 600, color: it.color || (active ? '#1677ff' : '#222'), lineHeight: 1.4 }}>{it.value}</div>
          </div>
        );
      })}
    </div>
  );
}

/* ==================== 作业追踪（2 秒轮询，支持取消与下载） ==================== */

export interface TrackedJob {
  jobId: string;
  label?: string;
  job?: Row;
  done: boolean;
  error?: string;
}

function jobPercent(t: TrackedJob): number {
  const j = t.job || {};
  const st = Number(j.status ?? 0);
  const total = Number(j.total || j.personCount || 0);
  const prog = Number(j.progress ?? 0);
  return j.percent != null ? Number(j.percent) : total > 0 ? Math.min(100, Math.round((prog * 100) / total)) : (t.done && st === 2 ? 100 : 0);
}

export function useJobTracker({ scope, onFinished }: { scope: 'data' | 'report'; onFinished?: (job: Row) => void }) {
  const [jobs, setJobs] = useState<TrackedJob[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const manualExpand = useRef(false);
  const doneNotified = useRef<Set<string>>(new Set());
  const cbRef = useRef(onFinished);
  cbRef.current = onFinished;
  const api = scope === 'report' ? reportApi : dataApi;

  const track = useCallback((jobId: string, label?: string) => {
    if (!jobId) return;
    setJobs((prev) => {
      if (prev.some((j) => j.jobId === jobId)) return prev.map((j) => (j.jobId === jobId ? { ...j, done: false, label: label || j.label } : j));
      return [{ jobId, label, done: false }, ...prev].slice(0, 20);
    });
    setExpanded(true);
    setShowAll(false);
    manualExpand.current = false;
  }, []);

  const remove = useCallback((jobId: string) => {
    setJobs((prev) => prev.filter((j) => j.jobId !== jobId));
  }, []);

  const refresh = useCallback(async () => {
    const snapshot = jobsRef.current;
    const pending = snapshot.filter((j) => !j.done);
    if (!pending.length) return;
    const updates = await Promise.all(pending.map(async (j) => {
      try {
        const job = await api.getJob(j.jobId);
        const st = Number(job.status ?? 0);
        const terminal = st === 2 || st === 3 || st === 4 || st === 5;
        if (terminal && !doneNotified.current.has(j.jobId)) {
          doneNotified.current.add(j.jobId);
          message.success(`${Number(job.status ?? 0) === 2 ? '作业已完成' : '作业已结束'}：${j.label || job.jobType || j.jobId}`);
          try { cbRef.current?.(job); } catch { /* 回调异常不影响状态 */ }
        }
        return { ...j, job, done: terminal, error: undefined };
      } catch (e) {
        return { ...j, error: errText(e, '查询作业状态失败') };
      }
    }));
    setJobs((prev) => prev.map((j) => updates.find((u) => u.jobId === j.jobId) || j));
  }, [api]);

  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  const hasPending = jobs.some((j) => !j.done);
  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => { void refresh(); }, 2000);
    void refresh();
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPending, scope]);

  // 全部作业结束后 4 秒自动收起明细浮层；用户手动展开后不再自动收起，便于下载结果
  useEffect(() => {
    if (hasPending || !jobs.length || !expanded || manualExpand.current) return;
    const timer = window.setTimeout(() => setExpanded(false), 4000);
    return () => window.clearTimeout(timer);
  }, [hasPending, jobs.length, expanded]);

  const clearDone = useCallback(() => {
    setJobs((prev) => prev.filter((j) => !j.done));
  }, []);

  const cancel = async (jobId: string) => {
    try {
      await api.cancelJob(jobId);
      message.success('已发送取消请求，已提交分片保留');
      void refresh();
    } catch (e) {
      message.error(errText(e, '取消作业失败'));
    }
  };

  const pendingCount = jobs.filter((j) => !j.done).length;
  const doneCount = jobs.length - pendingCount;
  const hasFailed = jobs.some((j) => j.done && [3, 4, 5].includes(Number(j.job?.status ?? 0)));
  const latestPercent = jobs[0] ? jobPercent(jobs[0]) : 0;
  const toggleExpanded = () => {
    manualExpand.current = true;
    setExpanded((v) => !v);
  };

  const panel = jobs.length === 0 ? null : (
    <div style={{ position: 'fixed', right: 20, bottom: 20, zIndex: 1100, width: expanded ? 440 : 'auto', maxWidth: 'calc(100vw - 40px)' }}>
      {expanded ? (
        <div className="att-panel" style={{ boxShadow: '0 6px 24px rgba(0,0,0,0.14)', padding: 12 }}>
          <div className="att-panel-title" style={{ marginBottom: 8 }}>
            <span>后台作业进度（{pendingCount} 个进行中）</span>
            <Space size={2}>
              <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => void refresh()}>刷新</Button>
              {doneCount > 0 ? <Button size="small" type="link" onClick={clearDone}>清空已完成</Button> : null}
              <Button size="small" type="text" icon={<DownOutlined />} title="收起" onClick={() => setExpanded(false)} />
            </Space>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '58vh', overflowY: 'auto' }}>
            {(showAll ? jobs : jobs.slice(0, 1)).map((t) => {
              const j = t.job || {};
              const st = Number(j.status ?? 0);
              const total = Number(j.total || j.personCount || 0);
              const prog = Number(j.progress ?? 0);
              const percent = jobPercent(t);
              const canCancel = st === 0 || st === 1;
              const jobIdText = String(t.jobId || '');
              const isDl = String(j.kind || '') === 'download' || jobIdText.startsWith('dl:') || jobIdText.startsWith('dl-');
              const canDownloadResult = !isDl && (j.hasFile || (j.kind === 'report' && j.jobType === 'Export' && (st === 2 || st === 3)));
              const hasErrDetail = isDl && (Number(j.rowBad || 0) > 0 || Boolean(j.errorFile));
              const isCalcFail = (jobIdText.startsWith('calc:') || jobIdText.startsWith('calc-')) && (st === 3 || st === 4);
              return (
                <div key={t.jobId} style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 12px' }}>
                  <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                    <Space wrap>
                      <Typography.Text strong>{t.label || j.jobType || (j.modeText ? `导入整理-${j.modeText}` : j.kind === 'download' ? '文件导入' : '后台作业')}</Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t.jobId}</Typography.Text>
                      <JobStatusTag status={st} statusText={j.statusText} />
                      {isDl ? (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          入库 {j.rowInserted ?? 0} / 重复 {j.rowDup ?? 0} / 错误 {j.rowBad ?? 0}；删除 {j.deletedRows ?? 0}、写入 {j.writtenRows ?? 0}
                        </Typography.Text>
                      ) : (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>进度 {prog}/{total || '—'}（写入 {j.rowCount ?? '—'}）</Typography.Text>
                      )}
                      {j.errorMsg ? <Typography.Text type="danger">{String(j.errorMsg)}</Typography.Text> : null}
                      {t.error ? <Typography.Text type="warning">{t.error}</Typography.Text> : null}
                    </Space>
                    <Space>
                      {canCancel ? <Popconfirm title="确认取消该作业？已提交的分片将保留" onConfirm={() => void cancel(t.jobId)}><Button size="small" danger>取消</Button></Popconfirm> : null}
                      {canDownloadResult ? (
                        <Button size="small" icon={<DownloadOutlined />} onClick={() => void (scope === 'report' ? reportApi.downloadJob(t.jobId) : dataApi.downloadJob(t.jobId)).catch((e) => message.error(errText(e, '下载失败')))}>
                          下载结果
                        </Button>
                      ) : null}
                      {hasErrDetail || isCalcFail ? (
                        <Button size="small" icon={<DownloadOutlined />} onClick={() => void dataApi.downloadJob(t.jobId, '失败明细.csv').catch((e) => message.error(errText(e, '暂无失败明细文件')))}>
                          失败明细
                        </Button>
                      ) : null}
                      {t.done ? <Button size="small" type="text" icon={<CloseOutlined />} onClick={() => remove(t.jobId)} /> : null}
                    </Space>
                  </Space>
                  {!t.done || percent > 0 ? <Progress percent={percent} size="small" status={st === 4 ? 'exception' : st === 2 ? 'success' : 'active'} style={{ marginBottom: 0, marginTop: 4 }} /> : null}
                </div>
              );
            })}
          </div>
          {jobs.length > 1 ? (
            <Button size="small" type="link" block style={{ marginTop: 6 }} onClick={() => setShowAll((v) => !v)}>
              {showAll ? '仅显示最新作业' : `查看全部 ${jobs.length} 个作业`}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div
        role="button"
        tabIndex={0}
        onClick={toggleExpanded}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleExpanded(); } }}
        style={{
          marginTop: expanded ? 8 : 0,
          marginLeft: expanded ? 'auto' : 0,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: 'fit-content',
          padding: '8px 14px',
          borderRadius: 999,
          cursor: 'pointer',
          background: 'var(--ant-color-bg-container, #fff)',
          border: `1px solid ${pendingCount ? 'var(--ant-color-primary-border, #91caff)' : hasFailed ? 'var(--ant-color-error-border, #ffa39e)' : 'var(--ant-color-success-border, #b7eb8f)'}`,
          boxShadow: '0 4px 16px rgba(0,0,0,0.14)',
          fontSize: 13,
        }}
      >
        {pendingCount ? <LoadingOutlined spin style={{ color: 'var(--ant-color-primary, #1677ff)' }} /> : hasFailed ? <CloseCircleOutlined style={{ color: 'var(--ant-color-error, #ff4d4f)' }} /> : <CheckCircleOutlined style={{ color: 'var(--ant-color-success, #52c41a)' }} />}
        <span style={{ fontWeight: 600 }}>
          {pendingCount ? `后台作业 ${pendingCount} 个进行中` : hasFailed ? '后台作业已结束（含失败）' : '后台作业已完成'}
        </span>
        {pendingCount ? <Progress percent={latestPercent} size="small" showInfo={false} style={{ width: 90, marginBottom: 0 }} /> : null}
        {jobs.length > 1 ? <Tag style={{ marginInlineEnd: 0 }}>{jobs.length}</Tag> : null}
        {expanded ? <DownOutlined style={{ color: 'var(--ant-color-text-secondary, #8c8c8c)', fontSize: 11 }} /> : <UpOutlined style={{ color: 'var(--ant-color-text-secondary, #8c8c8c)', fontSize: 11 }} />}
      </div>
    </div>
  );

  return { track, remove, clearDone, refresh, jobs, expanded, setExpanded, panel };
}

/* ==================== 日考勤列与当日刷卡明细 ==================== */

export function sectRangeText(row: Row, i: number): string {
  const inn = pick(row, `sect${i}InFact`) || '—';
  const out = pick(row, `sect${i}OutFact`) || '—';
  if (inn === '—' && out === '—') return '';
  return `${inn}/${out}`;
}

export function buildDailyColumns(extra?: { renderActions?: (row: Row) => ReactNode; compactSect?: boolean }): any[] {
  const cols: any[] = [
    { title: '人员编号', dataIndex: 'personNo', key: 'personNo', width: 95, fixed: 'left' },
    { title: '姓名', dataIndex: 'personName', key: 'personName', width: 90, fixed: 'left' },
    { title: '部门', dataIndex: 'deptName', key: 'deptName', width: 120, ellipsis: true },
    { title: '日期', dataIndex: 'worktimeDate', key: 'worktimeDate', width: 108 },
    { title: '星期', dataIndex: 'ofWeek', key: 'ofWeek', width: 64, render: (v: any) => v || '—' },
    {
      title: '班次',
      dataIndex: 'className',
      key: 'className',
      width: 110,
      render: (v: string, r: Row) => (r.hasDaily === false ? <Tag>未计算</Tag> : <span>{v || '—'}</span>),
    },
    ...[1, 2, 3].map((i) => ({
      title: `段${i}到/走`,
      key: `sect${i}`,
      width: 118,
      render: (_: unknown, r: Row) => sectRangeText(r, i) || '—',
    })),
    { title: '应出勤', dataIndex: 'mustWork', key: 'mustWork', width: 76, align: 'right' as const },
    { title: '实出勤', dataIndex: 'factWork', key: 'factWork', width: 76, align: 'right' as const },
    { title: '迟到(分)', dataIndex: 'lateMinute', key: 'lateMinute', width: 82, align: 'right' as const, render: (v: any) => (Number(v) > 0 ? <span style={{ color: '#d4380d' }}>{v}</span> : v ?? 0) },
    { title: '早退(分)', dataIndex: 'earlyMinute', key: 'earlyMinute', width: 82, align: 'right' as const, render: (v: any) => (Number(v) > 0 ? <span style={{ color: '#d4380d' }}>{v}</span> : v ?? 0) },
    { title: '缺勤', dataIndex: 'absentWork', key: 'absentWork', width: 76, align: 'right' as const },
    { title: '请假(时)', dataIndex: 'leaveHour', key: 'leaveHour', width: 80, align: 'right' as const, render: (v: any, r: Row) => <span>{v ?? 0}{r.leaveName ? <Tooltip title={`${r.leaveName}：${r.leaveData || ''}`}><Tag style={{ marginLeft: 4 }}>假</Tag></Tooltip> : null}</span> },
    { title: '加班(时)', dataIndex: 'overtimeHour', key: 'overtimeHour', width: 80, align: 'right' as const },
  ];
  if (extra?.renderActions) {
    cols.push({ title: '操作', key: 'action', width: 210, fixed: 'right', render: (_: unknown, r: Row) => extra.renderActions?.(r) });
  }
  return cols;
}

export function dailyRowClassName(r: Row): string {
  return r.hasDaily === false ? 'kq-row-uncalculated' : '';
}

export function RawPunchTable({ items }: { items: Row[] }) {
  const cols = [
    { title: '日期', dataIndex: 'brushDate', key: 'brushDate', width: 105, render: (_: any, r: Row) => pick(r, 'brushDate', 'Brush_Date') || '—' },
    { title: '时刻', dataIndex: 'brushTime', key: 'brushTime', width: 80, render: (_: any, r: Row) => pick(r, 'brushTime', 'Brush_Time') || '—' },
    { title: '卡号', key: 'cardNo', width: 105, render: (_: any, r: Row) => pick(r, 'cardNo', 'Card_No') || '—' },
    { title: '机号', key: 'mocNo', width: 110, render: (_: any, r: Row) => `${pick(r, 'mocNo', 'Moc_No', 'MOC_No') || '—'}${pick(r, 'mocName', 'MOC_Name') ? `（${pick(r, 'mocName', 'MOC_Name')}）` : ''}` },
    { title: '数据标志', key: 'flag', width: 140, render: (_: any, r: Row) => <FlagTag value={pick(r, 'dataFlag', 'Data_Flag')} text={pick(r, 'flagText')} /> },
  ];
  return <Table size="small" rowKey={(r: Row, i?: number) => String(pick(r, 'idKey', 'ID_KEY') ?? `${r.brushTime || r.Brush_Time}-${i}`)} columns={cols} dataSource={items} pagination={{ pageSize: 10, size: 'small' }} scroll={{ x: 560 }} />;
}

/** 当日考勤/刷卡综合查看抽屉：mode=report 走报表 person-day，mode=history 走历史 person-day，mode=data 查原始刷卡 */
export function PersonDayDrawer({
  target,
  onClose,
}: {
  target: { personId: number; date: string; mode: 'report' | 'history' | 'data'; accountCode?: string; title?: string } | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<Row | null>(null);
  const [rawList, setRawList] = useState<Row[]>([]);
  const [rawLoading, setRawLoading] = useState(false);

  useEffect(() => {
    if (!target) { setData(null); return; }
    let alive = true;
    setLoading(true);
    setData(null);
    (async () => {
      try {
        if (target.mode === 'report') {
          const d = await reportApi.dailyPersonDay(target.personId, target.date);
          if (alive) setData(d);
        } else if (target.mode === 'history') {
          const d = await dataApi.historyPersonDay(target.personId, target.date, target.accountCode || '');
          if (alive) { setData(d); setRawList(d.download || d.rawDownload || []); }
        } else {
          setRawLoading(true);
          const r = await dataApi.rawByPerson({ personId: target.personId, date: target.date });
          if (alive) {
            setRawList(r.items || []);
            setData({ brushData: r.brushData, dataIn: r.dataIn, dataOut: r.dataOut });
          }
        }
      } catch (e) {
        if (alive) message.error(errText(e, '加载当日考勤明细失败'));
      } finally {
        if (alive) { setLoading(false); setRawLoading(false); }
      }
    })();
    return () => { alive = false; };
  }, [target]);

  useEffect(() => {
    if (!target || target.mode !== 'report' || !data) return;
    let alive = true;
    setRawLoading(true);
    dataApi.rawByPerson({ personId: target.personId, date: target.date })
      .then((r) => { if (alive) setRawList(r.items || []); })
      .catch(() => { if (alive) setRawList(data.rawDownload || []); })
      .finally(() => { if (alive) setRawLoading(false); });
    return () => { alive = false; };
  }, [target, data]);

  const dailies: Row[] = data?.daily ? (Array.isArray(data.daily) ? data.daily : [data.daily]) : (data?.items || []);
  const d0 = dailies[0] || null;

  return (
    <Drawer open={Boolean(target)} width={860} onClose={onClose} title={target ? `${target.title || '当日考勤与刷卡明细'}：${target.date}` : ''}>
      {loading ? <div style={{ textAlign: 'center', padding: 40 }}>加载中…</div> : (
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {d0 ? (
            <Table
              size="small"
              rowKey={(r: Row) => String(r.idKey || r.ID_KEY || 1)}
              dataSource={[d0]}
              pagination={false}
              scroll={{ x: 700 }}
              columns={buildDailyColumns()}
            />
          ) : null}
          <div>
            <Typography.Text strong>整理后时刻串（Brush_Data）：</Typography.Text>
            <div style={{ marginTop: 4, background: '#fafafa', padding: 8, borderRadius: 4, wordBreak: 'break-all' }}>
              {pick(data, 'brushData', 'brushData') || (data?.daily && !Array.isArray(data.daily) ? data.daily.brushData : '') || '（无）'}
            </div>
          </div>
          {(data?.dataIn || data?.dataOut) ? (
            <div>
              <div><Tooltip title={INOUT_HELP_TEXT}><Typography.Text strong>外进刷卡时刻（Data_In）：</Typography.Text></Tooltip>{data.dataIn || '—'}</div>
              <div><Tooltip title={INOUT_HELP_TEXT}><Typography.Text strong>外出刷卡时刻（Data_Out）：</Typography.Text></Tooltip>{data.dataOut || '—'}</div>
            </div>
          ) : null}
          {d0 && (d0.leaveData || d0.lateData || d0.earlyData || d0.reason) ? (
            <div style={{ fontSize: 12, color: '#555' }}>
              {d0.leaveData ? <div>请假串：{d0.leaveData}</div> : null}
              {d0.lateData ? <div>迟到串：{d0.lateData}</div> : null}
              {d0.earlyData ? <div>早退串：{d0.earlyData}</div> : null}
              {d0.reason ? <div>备注原因：{d0.reason}</div> : null}
            </div>
          ) : null}
          <div>
            <Typography.Text strong>原始刷卡记录（KQ_Download，{rawList.length} 条）</Typography.Text>
            <div style={{ marginTop: 8 }}>
              {rawLoading ? <div style={{ padding: 16 }}>加载原始刷卡…</div> : <RawPunchTable items={rawList} />}
            </div>
          </div>
          {target?.mode === 'report' && data?.links ? (
            <Space wrap>
              <Button type="primary" href={`${data.links.dailyPage}?personId=${target.personId}&date=${target.date}`}>去每日考勤重算</Button>
              <Button href={`${data.links.fill}?date=${target.date}`}>增补刷卡</Button>
              <Button href={`${data.links.leave}?date=${target.date}`}>请假登记</Button>
              <Button href={`${data.links.adjust}?date=${target.date}`}>班次调整</Button>
              <Button href={`${data.links.overtime}?date=${target.date}`}>加班登记</Button>
            </Space>
          ) : null}
        </Space>
      )}
    </Drawer>
  );
}

/** 整理预演 → 二次确认 → 执行 弹窗（下载导入页与外进外出页共用） */
export function DealConfirmModal({
  open,
  initialRange,
  onClose,
  onDone,
}: {
  open: boolean;
  initialRange?: [string, string];
  onClose: () => void;
  onDone?: (result: Row) => void;
}) {
  const { meta } = useDataMeta(open);
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => defaultRangeOf(null, 1));
  const [preview, setPreview] = useState<Row | null>(null);
  const [pvLoading, setPvLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialRange?.[0] && initialRange?.[1]) {
      setRange([dayjs(initialRange[0]), dayjs(initialRange[1])]);
    } else {
      setRange(defaultRangeOf(meta?.account || { dateBgn: undefined, dateEnd: undefined }, 1));
    }
    setPreview(null);
    setChecked(false);
  }, [open, initialRange, meta?.account]);

  const doPreview = async () => {
    setPvLoading(true);
    try {
      const r = rangeToStr(range);
      const pv = await dataApi.dealPreview(r.dateBgn || '', r.dateEnd || '');
      setPreview(pv);
      setChecked(false);
    } catch (e) {
      message.error(errText(e, '整理预演失败'));
    } finally {
      setPvLoading(false);
    }
  };

  const doRun = async () => {
    if (!checked || !range[0] || !range[1]) return;
    setRunning(true);
    try {
      const res = await dataApi.deal(range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD'), preview?.previewToken);
      if (Number(res.truncatedGroups || 0) > 0) message.warning(`有 ${res.truncatedGroups} 组时刻串超过 256 字符被截断，可能导致少算刷卡`);
      if (res.previewChanged) message.warning('整理结果与预演时数据存在偏差（预演后数据被改动）');
      Modal.success({
        title: '整理完成',
        content: `删除旧记录 ${res.deletedRows} 行（刷卡 ${res.deletedBrush ?? 0}、进出 ${res.deletedInOut ?? 0}），写入新记录 ${res.writtenRows} 行（刷卡串 ${res.writtenBrush ?? 0}、外进外出 ${res.writtenInOut ?? 0}），识别更新 Data_Flag ${res.changedFlag ?? 0} 行。`,
      });
      onDone?.(res);
      onClose();
    } catch (e) {
      message.error(errText(e, '整理执行失败'));
    } finally {
      setRunning(false);
    }
  };

  const outIn = pick(meta, 'params')?.kqOutIn ?? 61;
  const outLeave = pick(meta, 'params')?.kqOutLeave ?? 31;

  return (
    <Modal title="数据整理（识别 Data_Flag + 按日重建刷卡串/外进外出串）" open={open} width={720} onCancel={onClose} footer={[
      <Button key="cancel" onClick={onClose}>关闭</Button>,
      <Button key="pv" loading={pvLoading} onClick={() => void doPreview()}>整理预演</Button>,
      <Button key="ok" type="primary" danger disabled={!preview || !checked || !preview.canExecute} loading={running} onClick={() => void doRun()}>确认并执行整理</Button>,
    ]}>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Alert type="warning" showIcon message="整理按日整体重建：会先删除所选日期区间已有的刷卡串与外进外出记录再重新写入，不影响其他日期；CS 与 BS 整理后者覆盖前者。" />
        <Space wrap>
          <span>整理日期区间：</span>
          <DatePicker.RangePicker value={range} onChange={(v) => { if (v && v[0] && v[1]) { setRange([v[0], v[1]]); setPreview(null); setChecked(false); } }} allowClear={false} />
          <Button type="primary" ghost loading={pvLoading} onClick={() => void doPreview()}>预演</Button>
        </Space>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          识别规则：未识别记录（Data_Flag&lt;10）中机号 ≥ {outIn} 记为 21 外进；机号 ≥ {outLeave} 且 &lt; {outIn} 记为 22 外出；其余记为 10 刷卡。
        </Typography.Text>
        {preview ? (
          <>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="原始下载记录">{preview.rawCount} 行</Descriptions.Item>
              <Descriptions.Item label="将改写 Data_Flag">{preview.flagChangeRows} 行（非数字机号跳过 {preview.nonNumericMocRows}）</Descriptions.Item>
              <Descriptions.Item label="将删除旧刷卡串">{preview.willDeleteBrush} 行</Descriptions.Item>
              <Descriptions.Item label="将写入新刷卡串">{preview.willWriteBrush} 行</Descriptions.Item>
              <Descriptions.Item label="将删除旧外进外出">{preview.willDeleteInOut} 行</Descriptions.Item>
              <Descriptions.Item label="将写入新外进外出">{preview.willWriteInOut} 行</Descriptions.Item>
              <Descriptions.Item label="受影响人数">{preview.affectedPersons} 人</Descriptions.Item>
              <Descriptions.Item label="未匹配人员的记录">刷卡类 {preview.unmatchedBrushRows} / 进出类 {preview.unmatchedInOutRows}</Descriptions.Item>
            </Descriptions>
            {preview.emptyHint ? <Alert type="warning" showIcon message={preview.emptyHint} /> : null}
            <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)}>
              我已核对预演结果，知晓本次将删除 {preview.willDeleteRows} 行旧数据并写入 {preview.willWriteRows} 行新数据
            </Checkbox>
          </>
        ) : <Alert type="info" message="请先点击“整理预演”查看将删除与写入的行数，确认后方可执行。" />}
      </Space>
    </Modal>
  );
}

/**
 * 部门下拉树：按部门编号推导层级，支持名称/编号搜索，选中部门即含下级。
 * 默认隐藏停用部门（始终保留当前已选中的停用项以保证回显），可点右侧眼睛切换显示；
 * 显示出来的停用部门标注「（已停用）」且允许选中，便于查询历史账套/历史考勤记录。
 */
export function DeptSelect({ departments, value, onChange, width = 180, placeholder = '全部部门（含下级）' }: { departments: Row[]; value?: number; onChange: (v?: number) => void; width?: number; placeholder?: string }) {
  const [showDisabled, setShowDisabled] = useState(false);
  const nodes = useMemo(() => departments.map((d) => ({
    ...d,
    deptId: Number(d.deptId ?? d.Dept_ID),
    deptName: d.deptName ?? d.Dept_Name ?? '',
    isDel: d.isDel === true || d.Is_Del === true || d.disabled === true,
  })) as CardDeptNode[], [departments]);
  const disabledCount = useMemo(() => nodes.filter((n) => n.isDel).length, [nodes]);
  const visibleNodes = useMemo(
    () => nodes.filter((n) => showDisabled || n.deptId === value || !n.isDel),
    [nodes, showDisabled, value],
  );
  const treeData = useMemo(() => buildCardDeptTreeSelectOptions(
    visibleNodes.map((n) => (n.isDel ? { ...n, deptName: `${n.deptName}（已停用）`, isDel: false } : n)),
  ), [visibleNodes]);
  return (
    <TreeSelect
      allowClear
      showSearch
      treeDefaultExpandAll={visibleNodes.length <= 80}
      treeData={treeData as never}
      filterTreeNode={(input, node) => matchCardDeptOption(input, node)}
      dropdownStyle={{ maxHeight: 400, overflow: 'auto' }}
      placeholder={placeholder}
      style={{ width }}
      value={value}
      onChange={(v) => onChange(v == null ? undefined : Number(v))}
      suffixIcon={
        <>
          <Tooltip
            title={
              disabledCount === 0
                ? '暂无已停用部门'
                : showDisabled
                  ? `已显示 ${disabledCount} 个停用部门，点击隐藏`
                  : `已隐藏 ${disabledCount} 个停用部门，点击显示`
            }
          >
            {/* 箭头容器默认 pointer-events:none，包一层 span 恢复按钮点击 */}
            <span
              style={{ display: 'inline-flex', pointerEvents: 'auto' }}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <Button
                type={showDisabled ? 'link' : 'text'}
                size="small"
                aria-label={showDisabled ? '隐藏已停用的部门' : '显示已停用的部门'}
                disabled={disabledCount === 0}
                icon={showDisabled ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                onClick={() => setShowDisabled((prev) => !prev)}
              />
            </span>
          </Tooltip>
          <DownOutlined />
        </>
      }
    />
  );
}

export function ClassSelect({ classes, value, onChange, width = 180 }: { classes: Row[]; value?: string; onChange: (v?: string) => void; width?: number }) {
  return (
    <Select
      allowClear
      showSearch
      optionFilterProp="label"
      placeholder="全部班次"
      style={{ width }}
      value={value}
      onChange={(v) => onChange(v || undefined)}
      options={classes.map((c) => ({ value: String(c.classNo), label: c.label || `${c.classNo} ${c.className || ''}` }))}
    />
  );
}
