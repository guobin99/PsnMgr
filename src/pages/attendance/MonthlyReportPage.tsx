import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Checkbox, DatePicker, Descriptions, Drawer, Input, InputNumber, Modal, Select, Space, Switch, Table, Tabs, Tag, Typography, message } from 'antd';
import { CalculatorOutlined, EditOutlined, EyeOutlined, FileSearchOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { reportApi } from '@/services/attendanceData';
import { attendanceApi } from '@/services/attendance';
import { AttendanceGuard, AttendancePageHeader, errText, useSelectedAccount } from './shared';
import { PersonSelect } from './exceptionShared';
import { ClassSelect, DeptSelect, fmtNum, useDataMeta, useJobTracker, usePerm, type Row } from './dataPageShared';
import {
  DEFAULT_MONTH_METRIC_KEYS,
  MonthlyExpanded,
  ReportToolBar,
  buildMonthColumns,
  defaultMonthKeys,
  monthSummaryNode,
  useColumnConfig,
  type ColMetaItem,
} from './reportPageShared';

const MONTH_EXPORT_PREFIX = ['personNo', 'personName', 'deptName', 'className'];

function normStartDay(v: unknown): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 28 ? n : 1;
}

/** 账期标签按结束月命名：起始日=1 为自然月，25 表示上月25日~本月24日 */
function periodRangeOf(monthText: string, startDay: number): { bgn: string; end: string } {
  const m = dayjs(`${monthText}-01`);
  const s = normStartDay(startDay);
  if (s === 1) return { bgn: m.format('YYYY-MM-DD'), end: m.endOf('month').format('YYYY-MM-DD') };
  const end = m.add(s - 2, 'day');
  const bgn = end.subtract(1, 'month').add(1, 'day');
  return { bgn: bgn.format('YYYY-MM-DD'), end: end.format('YYYY-MM-DD') };
}

function defaultMonthFor(account: Row | undefined, startDay = 1): Dayjs {
  const today = dayjs();
  const s = normStartDay(startDay);
  let m = s === 1 || today.date() >= s
    ? today.startOf('month')
    : today.subtract(1, 'month').startOf('month');
  const b = account?.dateBgn ? dayjs(account.dateBgn) : today.subtract(1, 'month');
  const e = account?.dateEnd ? dayjs(account.dateEnd) : today.add(1, 'year');
  if (m.isBefore(b.startOf('month'))) m = b.startOf('month');
  if (m.isAfter(e.startOf('month'))) m = e.startOf('month');
  return m;
}

function MonthlyReportContent() {
  const account = useSelectedAccount();
  const { has } = usePerm();
  const { departments, classes, persons } = useDataMeta();
  const canCalc = has('attendance:report:month:calc');
  const canAdjust = has('attendance:report:month:adjust');

  const [monthStartDay, setMonthStartDay] = useState<number>(1);
  const [month, setMonth] = useState<Dayjs>(() => defaultMonthFor(account as unknown as Row, 1));
  const [deptId, setDeptId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const [classNo, setClassNo] = useState<string | undefined>();
  const [exceptionType, setExceptionType] = useState<string | undefined>();
  const [includeUnprocessed, setIncludeUnprocessed] = useState(false);
  const [includeDisabled, setIncludeDisabled] = useState(false);

  const [applied, setApplied] = useState<Row>({});
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [rMeta, setRMeta] = useState<Row | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(false);

  const [drawerTarget, setDrawerTarget] = useState<{ row: Row; tab: 'view' | 'edit' } | null>(null);
  const [logsModalOpen, setLogsModalOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);

  const readOnly = Boolean(rMeta?.readOnly ?? Number(account?.accountFlag ?? 0) !== 0);

  const allMetaCols: ColMetaItem[] = useMemo(() => (rMeta?.columns || []) as ColMetaItem[], [rMeta?.columns]);
  const defaultKeys = useMemo(() => {
    const d = defaultMonthKeys(allMetaCols);
    return d.length ? d : DEFAULT_MONTH_METRIC_KEYS;
  }, [allMetaCols]);
  const { visibleKeys, setVisibleKeys } = useColumnConfig('monthlyReport', allMetaCols, defaultKeys);

  const tracker = useJobTracker({
    scope: 'report',
    onFinished: (j) => {
      if (String(j.jobType) === 'MonthlyCalc') {
        message.info('生成月报作业已结束，列表与 LastMonthlyDate 已刷新');
        void load(page, pageSize);
      } else if (j.hasFile) message.success('后台导出文件已生成，可在下方作业面板点击下载结果');
    },
  });

  const buildFilter = useCallback((src: Row = applied): Row => ({
    month: src.month || month.format('YYYY-MM'),
    deptId: src.deptId, keyword: src.keyword || undefined, classNo: src.classNo,
    exceptionType: src.exceptionType, includeUnprocessed: Boolean(src.includeUnprocessed),
    includeDisabled: src.includeDisabled ? true : false,
  }), [applied, month]);

  const load = useCallback(async (p = 1, ps = pageSize, src: Row = applied) => {
    setLoading(true);
    try {
      const res = await reportApi.monthlyList({ ...buildFilter(src), page: p, pageSize: ps });
      setItems(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setRMeta(res.meta || null);
      if (res.meta?.monthStartDay !== undefined) setMonthStartDay(normStartDay(res.meta.monthStartDay));
      setPage(p);
      setPageSize(ps);
    } catch (e) { message.error(errText(e, '查询月报表失败')); }
    finally { setLoading(false); }
  }, [applied, buildFilter, pageSize]);

  useEffect(() => {
    if (!account || Object.keys(applied).length) return;
    let alive = true;
    const initAsync = async () => {
      let sd = 1;
      try {
        const rules = await attendanceApi.rules.get();
        const items = (rules.items || rules.data?.items || []) as Row[];
        const row = items.find((x) => String(x.paramCode || '').toLowerCase() === 'monthstartday');
        if (row) sd = normStartDay(row.value ?? row.defaultValue);
      } catch { /* 无权限时按自然月，首次加载后由 meta 校正 */ }
      if (!alive) return;
      setMonthStartDay(sd);
      const m = defaultMonthFor(account as unknown as Row, sd);
      setMonth(m);
      const init = { month: m.format('YYYY-MM') };
      setApplied(init);
      void load(1, 50, init);
    };
    void initAsync();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.accountCode]);

  const applyFilter = (extra: Row = {}) => {
    const next = {
      month: month.format('YYYY-MM'), deptId, keyword: keyword.trim() || undefined, classNo,
      exceptionType, includeUnprocessed, includeDisabled, ...extra,
    };
    setApplied(next);
    void load(1, pageSize, next);
  };

  const columns = useMemo(
    () => buildMonthColumns(allMetaCols, visibleKeys, (r) => (
      <Space size={0}>
        <Button size="small" type="link" icon={<EyeOutlined />} onClick={() => setDrawerTarget({ row: r, tab: 'view' })}>明细</Button>
        {canAdjust && !readOnly ? <Button size="small" type="link" icon={<EditOutlined />} onClick={() => setDrawerTarget({ row: r, tab: 'edit' })}>修正</Button> : null}
      </Space>
    )),
    [allMetaCols, visibleKeys, canAdjust, readOnly],
  );

  const period = periodRangeOf(month.format('YYYY-MM'), monthStartDay);

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="考勤月报表"
        description={`只读查询 + 授权修正（白名单列留痕 KQ_ModifyMonthly 与 BS_KqMonthlyEditLog）。账套区间：${account?.dateBgn || ''} ~ ${account?.dateEnd || '未指定'}；点击“明细”查看 J101–J118 与记号 A–L 上班次数列。`}
      />
      <div className="kq-print-head">
        考勤月报表　账套：{account?.accountCode} {account?.accountName}（{account?.dateBgn} ~ {account?.dateEnd || '未指定'}）　账期：{month.format('YYYY-MM')}（{period.bgn} ~ {period.end}）　查询区间：{rMeta?.queryDateBgn || ''} ~ {rMeta?.queryDateEnd || ''}　打印时间：{new Date().toLocaleString()}
      </div>

      {rMeta?.warning ? <Alert style={{ marginBottom: 10 }} type="warning" showIcon message={rMeta.warning} /> : null}
      {summary.leaveCheckOk === false ? (
        <Alert style={{ marginBottom: 10 }} type="warning" showIcon message={`请假合计勾稽提示：TotalLeave_Hour 与 J101–J118 假种工时之和相差 ${summary.leaveHourDiff} 小时（请核对假种映射或手工调整数据）`} />
      ) : null}

      <Card size="small" style={{ marginBottom: 10 }} className="no-print">
        <Space wrap size={12}>
          <span>月份：</span>
          <DatePicker.MonthPicker
            allowClear={false}
            format="YYYY-MM"
            value={month}
            onChange={(m) => { if (m) { setMonth(m); applyFilter({ month: m.format('YYYY-MM') }); } }}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            账期：{period.bgn} ~ {period.end}
          </Typography.Text>
          {monthStartDay > 1 ? <Tag color="blue">每月 {monthStartDay} 日起算</Tag> : null}
          <DeptSelect departments={departments} value={deptId} onChange={setDeptId} width={190} />
          <Input allowClear placeholder="编号/姓名" style={{ width: 140 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => applyFilter()} />
          <ClassSelect classes={classes} value={classNo} onChange={setClassNo} width={140} />
          <Select
            allowClear
            placeholder="异常筛选"
            style={{ width: 120 }}
            value={exceptionType}
            onChange={setExceptionType}
            options={[{ value: 'late', label: '迟到' }, { value: 'early', label: '早退' }, { value: 'absent', label: '缺勤' }, { value: 'overtime', label: '加班' }]}
          />
          <span>显示未处理 <Switch size="small" checked={includeUnprocessed} onChange={(v) => { setIncludeUnprocessed(v); applyFilter({ includeUnprocessed: v }); }} /></span>
          <span>含离职 <Switch size="small" checked={includeDisabled} onChange={(v) => { setIncludeDisabled(v); applyFilter({ includeDisabled: v }); }} /></span>
          <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => applyFilter()}>查询</Button>
          <Button icon={<ReloadOutlined />} onClick={() => void load(page, pageSize)}>刷新</Button>
        </Space>
      </Card>

      {rMeta ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
          数据表：{rMeta.tableName}｜LastMonthlyDate：{rMeta.lastMonthlyDate || '(空)'}｜区间：{rMeta.queryDateBgn} ~ {rMeta.queryDateEnd}｜{rMeta.readOnly ? '历史账套只读' : '当前活动账套'}{rMeta.periodHint ? `｜${rMeta.periodHint}` : ''}
        </Typography.Paragraph>
      ) : null}

      <div style={{ marginBottom: 10 }}>
        <ReportToolBar
          reportType="monthly"
          allCols={allMetaCols}
          visibleKeys={visibleKeys}
          defaultKeys={defaultKeys}
          onColumnsChange={setVisibleKeys}
          buildFilter={() => buildFilter()}
          exportColumnPrefix={MONTH_EXPORT_PREFIX}
          onAsyncJob={(jobId, label) => tracker.track(jobId, label || '月报表异步导出')}
          extraButtons={(
            <>
              {canCalc && !readOnly ? (
                <Button type="primary" icon={<CalculatorOutlined />} onClick={() => setCalcOpen(true)}>生成月报</Button>
              ) : null}
              <Button icon={<FileSearchOutlined />} onClick={() => setLogsModalOpen(true)}>修正记录</Button>
            </>
          )}
        />
      </div>
      {tracker.panel}

      <Table
        size="small"
        rowKey="personId"
        loading={loading}
        dataSource={items}
        columns={columns}
        scroll={{ x: 1500 }}
        summary={() => monthSummaryNode(summary, visibleKeys, allMetaCols, 0)}
        pagination={{ current: page, pageSize, total, showSizeChanger: true, pageSizeOptions: [20, 50, 100, 200], onChange: (p, ps) => void load(p, ps) }}
        expandable={{ expandedRowRender: (r) => <MonthlyExpanded record={r} meta={rMeta} />, rowExpandable: () => true }}
      />

      <MonthlyDrawer
        target={drawerTarget}
        meta={rMeta}
        canAdjust={canAdjust && !readOnly}
        onClose={() => setDrawerTarget(null)}
        onChanged={() => void load(page, pageSize)}
      />
      <AllAdjustLogsModal open={logsModalOpen} onClose={() => setLogsModalOpen(false)} />
      <MonthlyCalcModal open={calcOpen} defaultMonth={month.format('YYYY-MM')} monthStartDay={monthStartDay} departments={departments} persons={persons} onClose={() => setCalcOpen(false)} onJob={(jobId) => { tracker.track(jobId, '生成月报'); setCalcOpen(false); }} />
    </div>
  );
}

/* ==================== 明细与修正抽屉 ==================== */

function AdjustLogsTable({ personId, refreshKey }: { personId: number; refreshKey: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (p: number) => {
    setLoading(true);
    try {
      const res = await reportApi.monthlyAdjustLogs({ personId, page: p, pageSize: 20 });
      setRows(res.items || []);
      setTotal(res.total || 0);
      setPage(p);
    } catch (e) { message.error(errText(e, '加载修正记录失败')); }
    finally { setLoading(false); }
  }, [personId]);

  useEffect(() => { void load(1); }, [load, refreshKey]);

  return (
    <Table
      size="small"
      rowKey="idKey"
      loading={loading}
      dataSource={rows}
      pagination={{ current: page, pageSize: 20, total, onChange: (p) => void load(p) }}
      scroll={{ x: 800 }}
      columns={[
        { title: '时间', dataIndex: 'opTime', width: 150 },
        { title: '动作', dataIndex: 'actionText', width: 90, render: (v: string, r: Row) => <Tag color={r.action === 2 ? 'red' : r.action === 1 ? 'blue' : 'default'}>{v || r.action}</Tag> },
        { title: '列名', dataIndex: 'columnName', width: 140 },
        { title: '原值', dataIndex: 'oldValue', width: 90, align: 'right', render: (v: any) => (v == null ? '—' : String(v)) },
        { title: '新值', dataIndex: 'newValue', width: 90, align: 'right', render: (v: any) => (v == null ? '—' : String(v)) },
        { title: '操作人', dataIndex: 'operator', width: 85 },
        { title: '原因/备注', dataIndex: 'remark', ellipsis: true },
      ]}
    />
  );
}

function MonthlyDrawer({
  target,
  meta,
  canAdjust,
  onClose,
  onChanged,
}: {
  target: { row: Row; tab: 'view' | 'edit' } | null;
  meta: Row | null;
  canAdjust: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [activeTab, setActiveTab] = useState('view');
  const [detail, setDetail] = useState<Row | null>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<Row>({});
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [delChecked, setDelChecked] = useState(false);
  const [showReadOnly, setShowReadOnly] = useState(false);
  const [logsKey, setLogsKey] = useState(0);

  const detailMeta = (detail?.meta || meta) as Row | null;
  const metaCols: ColMetaItem[] = useMemo(() => (detailMeta?.columns || []) as ColMetaItem[], [detailMeta?.columns]);
  const item = (detail?.item || target?.row || {}) as Row;

  useEffect(() => {
    if (!target) { setDetail(null); return; }
    setActiveTab(target.tab === 'edit' && canAdjust ? 'edit' : 'view');
    setDraft({});
    setReason('');
    setDelChecked(false);
    setShowReadOnly(false);
    setLogsKey((k) => k + 1);
    setLoading(true);
    reportApi.monthlyDetail(Number(target.row.personId))
      .then((d) => {
        setDetail(d);
        const base = (d.item || {}) as Row;
        const init: Row = {};
        ((d.meta?.columns || []) as ColMetaItem[]).forEach((c) => { if (c.editable) init[c.key] = base[c.key] == null ? 0 : Number(base[c.key]); });
        setDraft(init);
      })
      .catch((e) => message.error(errText(e, '加载人员月报明细失败')))
      .finally(() => setLoading(false));
  }, [target, canAdjust]);

  const groups = useMemo(() => {
    const map = new Map<string, ColMetaItem[]>();
    metaCols.filter((c) => c.editable).forEach((c) => {
      const g = c.group || '其他';
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(c);
    });
    return Array.from(map.entries());
  }, [metaCols]);

  const diffs = useMemo(() => {
    const list: Array<{ key: string; title: string; oldV: unknown; newV: number }> = [];
    metaCols.filter((c) => c.editable).forEach((c) => {
      const nv = draft[c.key];
      if (nv === undefined || nv === null) return;
      if (Math.abs(Number(nv) - Number(item[c.key] ?? 0)) > 0.000001) list.push({ key: c.key, title: c.title, oldV: item[c.key], newV: Number(nv) });
    });
    return list;
  }, [draft, item, metaCols]);

  const saveAdjust = async () => {
    if (!target) return;
    if (!diffs.length) { message.info('数值未发生变化'); return; }
    if (!reason.trim()) { message.warning('请填写修正原因'); return; }
    setSaving(true);
    try {
      const changes: Row = {};
      diffs.forEach((d) => { changes[d.key] = d.newV; });
      const res = await reportApi.monthlyAdjust({ personId: Number(target.row.personId), action: 'adjust', changes, reason: reason.trim(), confirm: true });
      Modal.success({
        title: '月报修正已保存',
        content: `本次修改 ${res.changedColumns?.length ?? diffs.length} 列并写入留痕；LastMonthlyDate 未改变（仍为 ${res.lastMonthlyDate || detail?.lastMonthlyDate || '—'}）。注意：年表为汇总快照，需重新执行年报汇总后才会体现本次修正。`,
      });
      setReason('');
      setLogsKey((k) => k + 1);
      onChanged();
      // 重新加载详情以反映合计列自动重算结果
      const d = await reportApi.monthlyDetail(Number(target.row.personId));
      setDetail(d);
    } catch (e) {
      const be = e as { code?: string | number; data?: { rejectedFields?: string[] } };
      const extra = be?.data?.rejectedFields?.length ? `（被拒字段：${be.data.rejectedFields.join(', ')}）` : '';
      message.error(errText(e, '保存修正失败') + extra);
    } finally { setSaving(false); }
  };

  const doDelete = async () => {
    if (!target || !delChecked) return;
    if (!reason.trim()) { message.warning('请填写删除原因'); return; }
    setSaving(true);
    try {
      await reportApi.monthlyAdjust({ personId: Number(target.row.personId), action: 'delete', reason: reason.trim(), confirm: true });
      Modal.warning({
        title: '已删除该人员月报',
        content: '已删除 KQ_Monthly 中该人该账套月报结果及 KQ_ModifyMonthly 暂存（写入删除留痕），LastMonthlyDate 未改变。该人员现在为“未处理”状态，如需月报数据请重新执行生成月报，并在年报汇总后更新年表。',
      });
      setDelChecked(false);
      setLogsKey((k) => k + 1);
      onChanged();
      const d = await reportApi.monthlyDetail(Number(target.row.personId));
      setDetail(d);
      if (d.item) {
        const init: Row = {};
        metaCols.filter((c) => c.editable).forEach((c) => { init[c.key] = 0; });
        setDraft(init);
      }
    } catch (e) { message.error(errText(e, '删除失败')); }
    finally { setSaving(false); }
  };

  const customNames: string[] = Array.isArray(detailMeta?.customNames) ? detailMeta!.customNames.map(String) : [];

  return (
    <Drawer
      open={Boolean(target)}
      width={980}
      onClose={onClose}
      title={target ? `月报明细与修正：${target.row.personNo || ''} ${target.row.personName || ''}` : ''}
      footer={(
        <Space style={{ float: 'right' }}>
          <Button onClick={onClose}>关闭</Button>
          {activeTab === 'edit' && canAdjust && item.processed !== false ? (
            <Button type="primary" loading={saving} disabled={!diffs.length || !reason.trim()} onClick={() => void saveAdjust()}>保存修正（{diffs.length} 项变更）</Button>
          ) : null}
        </Space>
      )}
    >
      {loading ? <div>加载中…</div> : (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {item.processed === false ? <Alert type="warning" showIcon message="该人员当前账套月报尚未生成，不能执行修正。请先点击页面“生成月报”。" /> : null}
          <Descriptions size="small" bordered column={3}>
            <Descriptions.Item label="人员">{item.personNo} {item.personName}</Descriptions.Item>
            <Descriptions.Item label="部门">{item.deptName || '—'}</Descriptions.Item>
            <Descriptions.Item label="状态">{item.processed === false ? '未处理' : <Tag color="green">已生成</Tag>}</Descriptions.Item>
            <Descriptions.Item label="LastMonthlyDate">{detail?.lastMonthlyDate || detailMeta?.lastMonthlyDate || '(空)'}</Descriptions.Item>
            <Descriptions.Item label="请假合计(时)">{fmtNum(item.totalLeaveHour, 2)}</Descriptions.Item>
            <Descriptions.Item label="迟到/早退合计(分)">{fmtNum(item.totalLateMinute, 1)} / {fmtNum(item.totalEarlyMinute, 1)}</Descriptions.Item>
          </Descriptions>

          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              {
                key: 'view',
                label: '完整明细（J101–J118 / A–L）',
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Typography.Text strong>全部 78 项月报指标</Typography.Text>
                    <Table
                      size="small"
                      rowKey="key"
                      pagination={{ pageSize: 24 }}
                      dataSource={metaCols.map((c) => ({ ...c, value: item[c.key] }))}
                      columns={[
                        { title: '分组', dataIndex: 'group', width: 130 },
                        { title: '指标', dataIndex: 'title', width: 180 },
                        { title: '数值', dataIndex: 'value', width: 110, align: 'right', render: (v: unknown, r: ColMetaItem) => (v == null ? '—' : fmtNum(v, r.kind === 'float' ? 2 : 0)) },
                        { title: '是否可修正', dataIndex: 'editable', render: (v: boolean) => (v ? <Tag color="blue">可修正</Tag> : <Tag>只读</Tag>) },
                      ]}
                    />
                    <MonthlyExpanded record={item} meta={detailMeta} />
                  </Space>
                ),
              },
              ...(canAdjust ? [{
                key: 'edit',
                label: '月报修正（白名单）',
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Alert
                      type="info"
                      showIcon
                      message="仅白名单列可改；修改迟到/早退分钟或次数后，后端自动重算 TotalLate / TotalEarly 合计。每次修正均写入 BS_KqMonthlyEditLog 与 KQ_ModifyMonthly。"
                      description="合计列、TotalLeave、J101–J118 假种列、人员/账套主键为只读，传入非白名单字段会被后端拒绝（40985）。修正后 LastMonthlyDate 不变，年表需重新汇总。"
                    />
                    {groups.map(([gName, cols]) => (
                      <Card key={gName} size="small" title={gName}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '10px 14px' }}>
                          {cols.map((c) => (
                            <div key={c.key}>
                              <div style={{ fontSize: 12, color: '#555', marginBottom: 4 }}>
                                {c.kind === 'small' && customNames.length
                                  ? (() => {
                                      const cn = customNames[Math.max(0, c.key.charCodeAt(0) - 97)];
                                      return cn && cn !== c.title ? `${c.title}（${cn}）` : c.title;
                                    })()
                                  : c.title}
                              </div>
                              <InputNumber
                                style={{ width: '100%' }}
                                value={draft[c.key]}
                                precision={c.kind === 'float' ? 2 : 0}
                                min={c.kind === 'times' ? 0 : c.kind === 'small' ? -32768 : undefined}
                                max={c.kind === 'times' ? 255 : c.kind === 'small' ? 32767 : undefined}
                                onChange={(v) => setDraft((prev) => ({ ...prev, [c.key]: v == null ? 0 : Number(v) }))}
                              />
                            </div>
                          ))}
                        </div>
                      </Card>
                    ))}
                    <Checkbox checked={showReadOnly} onChange={(e) => setShowReadOnly(e.target.checked)}>查看只读列（合计、J101–J118 等）</Checkbox>
                    {showReadOnly ? (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                        {metaCols.filter((c) => !c.editable).map((c) => (
                          <div key={c.key} style={{ fontSize: 12, padding: '4px 8px', background: '#f5f5f5', borderRadius: 4 }}>
                            {c.title}：<b>{item[c.key] == null ? '—' : fmtNum(item[c.key], 2)}</b>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <Card size="small" title={`变更预览（${diffs.length} 项）`}>
                      {diffs.length ? (
                        <Table
                          size="small"
                          rowKey="key"
                          pagination={false}
                          dataSource={diffs}
                          columns={[
                            { title: '字段', dataIndex: 'title' },
                            { title: '原值', dataIndex: 'oldV', render: (v: unknown) => String(v ?? 0) },
                            { title: '新值', dataIndex: 'newV', render: (v: unknown) => <b style={{ color: '#1677ff' }}>{String(v)}</b> },
                          ]}
                        />
                      ) : <Typography.Text type="secondary">尚未修改任何数值</Typography.Text>}
                    </Card>
                    <div>
                      <div style={{ marginBottom: 4 }}>修正/删除原因（写入 Remark 留痕）：</div>
                      <Input.TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="请说明修正原因，例如：考勤员核对纸质请假条后调整加班工时" />
                    </div>
                    <Card size="small" title="删除修正（危险操作）" style={{ borderColor: '#ffccc7' }}>
                      <Space direction="vertical" style={{ width: '100%' }}>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          按后端接口约定，删除将清除该人员当前账套的 KQ_Monthly 结果与 KQ_ModifyMonthly 暂存记录（保留 BS_KqMonthlyEditLog 删除审计行），删除后该人员变为“未处理”，需重新生成月报。
                        </Typography.Text>
                        <Checkbox checked={delChecked} onChange={(e) => setDelChecked(e.target.checked)}>我已确认删除该人员的月报数据并知晓需重新生成</Checkbox>
                        <Button danger disabled={!delChecked || !reason.trim() || saving} onClick={() => void doDelete()}>确认删除（LastMonthlyDate 不变）</Button>
                      </Space>
                    </Card>
                  </Space>
                ),
              }] : []),
              {
                key: 'logs',
                label: '修正记录',
                children: <AdjustLogsTable personId={Number(target?.row.personId || 0)} refreshKey={logsKey} />,
              },
            ]}
          />
        </Space>
      )}
    </Drawer>
  );
}

/* ==================== 全局修正记录弹窗 ==================== */

function AllAdjustLogsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  const load = async (p = 1) => {
    setLoading(true);
    try {
      const res = await reportApi.monthlyAdjustLogs({ page: p, pageSize: 20 });
      setRows(res.items || []);
      setTotal(res.total || 0);
      setPage(p);
    } catch (e) { message.error(errText(e, '加载修正记录失败')); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (open) void load(1); }, [open]);

  return (
    <Modal title="当前账套月报修正留痕（BS_KqMonthlyEditLog）" open={open} width={1000} footer={<Button onClick={onClose}>关闭</Button>} onCancel={onClose}>
      <Table
        size="small"
        rowKey="idKey"
        loading={loading}
        dataSource={rows}
        pagination={{ current: page, pageSize: 20, total, onChange: (p) => void load(p) }}
        scroll={{ x: 900 }}
        columns={[
          { title: '时间', dataIndex: 'opTime', width: 150 },
          { title: '人员', key: 'p', width: 130, render: (_: unknown, r: Row) => `${r.personNo || ''} ${r.personName || ''}` },
          { title: '动作', dataIndex: 'actionText', width: 100, render: (v: string) => <Tag>{v}</Tag> },
          { title: '列名', dataIndex: 'columnName', width: 135 },
          { title: '原值', dataIndex: 'oldValue', width: 85, align: 'right' as const, render: (v: any) => v ?? '—' },
          { title: '新值', dataIndex: 'newValue', width: 85, align: 'right' as const, render: (v: any) => v ?? '—' },
          { title: '操作人', dataIndex: 'operator', width: 85 },
          { title: '备注', dataIndex: 'remark', ellipsis: true },
        ]}
      />
    </Modal>
  );
}

/* ==================== 生成月报预演弹窗 ==================== */

function MonthlyCalcModal({
  open,
  defaultMonth,
  monthStartDay,
  departments,
  persons,
  onClose,
  onJob,
}: {
  open: boolean;
  defaultMonth: string;
  monthStartDay: number;
  departments: Row[];
  persons: Row[];
  onClose: () => void;
  onJob: (jobId: string) => void;
}) {
  const [m, setM] = useState<Dayjs>(() => dayjs(`${defaultMonth || dayjs().format('YYYY-MM')}-01`));
  const [deptId, setDeptId] = useState<number | undefined>();
  const [pids, setPids] = useState<number[]>([]);
  const [preview, setPreview] = useState<Row | null>(null);
  const [pvLoading, setPvLoading] = useState(false);
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setM(dayjs(`${defaultMonth || dayjs().format('YYYY-MM')}-01`));
      setDeptId(undefined);
      setPids([]);
      setPreview(null);
      setChecked(false);
    }
  }, [open, defaultMonth]);

  const body = () => ({ month: m.format('YYYY-MM'), deptId, personIds: pids.length ? pids : undefined });

  const doPreview = async () => {
    setPvLoading(true);
    try {
      const pv = await reportApi.monthlyCalcPreview(body());
      setPreview(pv);
      setChecked(false);
    } catch (e) { message.error(errText(e, '生成月报预演失败')); }
    finally { setPvLoading(false); }
  };

  const doSubmit = async () => {
    if (!checked) return;
    setSubmitting(true);
    try {
      const res = await reportApi.monthlyCalc(body());
      onJob(String(res.jobId));
      message.success(`生成月报作业已提交：${res.jobId}，后台按人员分片执行`);
    } catch (e) { message.error(errText(e, '提交生成月报失败')); }
    finally { setSubmitting(false); }
  };

  return (
    <Modal
      title="生成月报（异步作业，更新 LastMonthlyDate）"
      open={open}
      width={720}
      onCancel={onClose}
      footer={[
        <Button key="c" onClick={onClose}>取消</Button>,
        <Button key="pv" loading={pvLoading} onClick={() => void doPreview()}>生成预演</Button>,
        <Button key="ok" type="primary" danger loading={submitting} disabled={!checked || !preview?.canSubmit} onClick={() => void doSubmit()}>确认并提交生成</Button>,
      ]}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Space wrap>
          <span>账期：</span>
          <DatePicker.MonthPicker value={m} allowClear={false} onChange={(v) => { if (v) { setM(v); setPreview(null); } }} />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            统计区间：{periodRangeOf(m.format('YYYY-MM'), monthStartDay).bgn} ~ {periodRangeOf(m.format('YYYY-MM'), monthStartDay).end}
          </Typography.Text>
          <DeptSelect departments={departments} value={deptId} onChange={(v) => { setDeptId(v); setPreview(null); }} placeholder="全部部门" width={190} />
        </Space>
        <div>
          <div style={{ marginBottom: 4 }}>指定人员（可选，留空为部门范围/全部在职人员）：</div>
          <PersonSelect departments={departments} persons={persons} multiple value={pids} onChange={(v) => { setPids((v as number[]) || []); setPreview(null); }} />
        </div>
        {monthStartDay > 1 ? (
          <Alert type="info" showIcon message={`当前账期口径：每月 ${monthStartDay} 日起算（上月 ${monthStartDay} 日 ~ 本月 ${monthStartDay - 1} 日），标签按结束月命名；可在「考勤规则 → 系统 → 月报账期起始日」调整。`} />
        ) : null}
        {preview ? (
          <>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="统计区间">{preview.dateBgn} ~ {preview.dateEnd}</Descriptions.Item>
              <Descriptions.Item label="处理人数">{preview.personCount} 人</Descriptions.Item>
              <Descriptions.Item label="将覆盖/删除旧月报行">{preview.willDeleteRows} 行</Descriptions.Item>
              <Descriptions.Item label="区间内有日报人数">{preview.hasDailyPersons} 人</Descriptions.Item>
            </Descriptions>
            <Alert
              type="warning"
              showIcon
              message={<span>LastMonthlyDate 变化：<Tag>{preview.lastMonthlyDateCurrent || '(空)'}</Tag> → <Tag color="red">{preview.lastMonthlyDateTarget}</Tag></span>}
              description={preview.lastMonthlyDateText}
            />
            {preview.warning ? <Alert type="info" showIcon message={preview.warning} /> : null}
            {preview.runningJobId ? <Alert type="error" showIcon message={`存在运行中的生成作业：${preview.runningJobId}，请等待完成`} /> : null}
            <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)}>
              我已核对预演人数与覆盖行数，知晓本次按人先删后插覆盖 KQ_Monthly 并将 LastMonthlyDate 改为 {preview.lastMonthlyDateTarget}
            </Checkbox>
          </>
        ) : <Alert type="info" message="点击“生成预演”查看影响人数、覆盖行数与 LastMonthlyDate 变更提示。" />}
      </Space>
    </Modal>
  );
}

export default function MonthlyReportPage() {
  return <AttendanceGuard><MonthlyReportContent /></AttendanceGuard>;
}
