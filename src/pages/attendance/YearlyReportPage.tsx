import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Checkbox, Input, Modal, Select, Space, Table, Tag, Typography, message } from 'antd';
import { CalculatorOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { reportApi } from '@/services/attendanceData';
import { AttendanceGuard, AttendancePageHeader, errText, useSelectedAccount } from './shared';
import {
  ClassSelect,
  DeptSelect,
  StatStrip,
  useDataMeta,
  useJobTracker,
  usePerm,
  type Row,
} from './dataPageShared';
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

const YEAR_EXPORT_PREFIX = ['personNo', 'personName', 'deptName', 'className'];

function YearlyReportContent() {
  const account = useSelectedAccount();
  const { has } = usePerm();
  const { departments, classes } = useDataMeta();
  const canTotal = has('attendance:report:year:total');

  const [accOptions, setAccOptions] = useState<Row[]>([]);
  const [accLoading, setAccLoading] = useState(false);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [appliedAccounts, setAppliedAccounts] = useState<string[] | null>(null);

  const [deptId, setDeptId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const [classNo, setClassNo] = useState<string | undefined>();
  const [exceptionType, setExceptionType] = useState<string | undefined>();

  const [appliedFilter, setAppliedFilter] = useState<Row>({});
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [rMeta, setRMeta] = useState<Row | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(false);
  const [totalModalOpen, setTotalModalOpen] = useState(false);

  const allMetaCols: ColMetaItem[] = useMemo(() => (rMeta?.columns || []) as ColMetaItem[], [rMeta?.columns]);
  const defaultKeys = useMemo(() => {
    const d = defaultMonthKeys(allMetaCols);
    return d.length ? d : DEFAULT_MONTH_METRIC_KEYS;
  }, [allMetaCols]);
  const { visibleKeys, setVisibleKeys } = useColumnConfig('yearlyReport', allMetaCols, defaultKeys);

  const expandedMeta = useMemo(() => {
    if (!rMeta) return rMeta;
    const cols: ColMetaItem[] = rMeta.columns || [];
    const leaveKinds = cols
      .filter((c) => /^j1\d\dHour$/.test(c.key))
      .map((c) => {
        const kindNo = c.key.slice(0, 4).toUpperCase();
        return { kindNo, kindName: c.title.replace('(时)', ''), hourKey: c.key, daysKey: c.key.replace('Hour', 'Days') };
      });
    const customNames = cols.filter((c) => c.group === '自定义').map((c) => c.title);
    return { ...rMeta, leaveKinds, customNames };
  }, [rMeta]);

  const tracker = useJobTracker({
    scope: 'report',
    onFinished: (j) => {
      if (String(j.jobType) === 'YearTotal') {
        message.success('年报汇总作业已结束，年表与上次汇总信息已刷新');
        void load(page, pageSize, appliedFilter, appliedAccounts);
      } else if (j.hasFile) {
        message.success('后台导出文件已生成，可在下方作业面板点击下载结果');
      }
    },
  });

  const loadAccounts = useCallback(async () => {
    setAccLoading(true);
    try {
      const res = await reportApi.yearlyAccounts();
      const list = res.items || res.accounts || [];
      setAccOptions(list);
      setSelectedAccounts((prev) => (prev.length ? prev : (res.defaultAccounts || list.map((x: Row) => String(x.accountCode)))));
    } catch (e) { message.error(errText(e, '加载账套列表失败')); }
    finally { setAccLoading(false); }
  }, []);

  const buildFilter = useCallback((src: Row = appliedFilter): Row => ({
    deptId: src.deptId, keyword: src.keyword || undefined, classNo: src.classNo,
    exceptionType: src.exceptionType, includeDisabled: src.includeDisabled ? true : false,
  }), [appliedFilter]);

  const load = useCallback(async (p: number, ps: number, src: Row, accs: string[] | null) => {
    if (accs && accs.length === 0) {
      message.warning('请至少勾选一个账套后再查询年报表');
      return;
    }
    setLoading(true);
    try {
      const res = await reportApi.yearlyList({ ...buildFilter(src), accounts: accs || undefined, page: p, pageSize: ps });
      setItems(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setRMeta(res.meta || null);
      setPage(p);
      setPageSize(ps);
    } catch (e) {
      const be = e as { code?: string | number };
      if (String(be?.code) === '40989') message.warning('账套集合为空：请至少勾选一个账套（后端错误码 40989）');
      else message.error(errText(e, '查询年报表失败'));
    } finally { setLoading(false); }
  }, [buildFilter]);

  useEffect(() => { void loadAccounts(); }, [loadAccounts]);

  useEffect(() => {
    if (!accOptions.length || appliedAccounts) return;
    const def = accOptions.map((a) => String(a.accountCode));
    const initSel = def.length ? selectedAccounts.filter((s) => def.includes(s)) : [];
    const useSel = initSel.length ? initSel : def;
    setSelectedAccounts(useSel);
    setAppliedAccounts(useSel);
    setAppliedFilter({});
    void load(1, 50, {}, useSel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accOptions]);

  const applyFilter = (extra: Row = {}, accs: string[] = selectedAccounts) => {
    if (!accs.length) {
      message.warning('请至少勾选一个账套（也可点“查询”体验后端空集校验）');
      setAppliedAccounts([]);
      void load(1, pageSize, { deptId, keyword: keyword.trim() || undefined, classNo, exceptionType, ...extra }, []);
      return;
    }
    const next = { deptId, keyword: keyword.trim() || undefined, classNo, exceptionType, ...extra };
    setAppliedFilter(next);
    setAppliedAccounts(accs);
    void load(1, pageSize, next, accs);
  };

  const coverageMonthsLocal = useMemo(() => {
    const sum = accOptions.filter((a) => selectedAccounts.includes(String(a.accountCode))).reduce((acc, a) => {
      const days = (Date.parse(String(a.dateEnd || '') || Date.now().toString()) - Date.parse(String(a.dateBgn || ''))) / 86400000 + 1;
      return acc + (Number.isFinite(days) && days > 0 ? Math.max(1, Math.round((days / 30.4375) * 10) / 10) : 1);
    }, 0);
    return Math.round(sum * 10) / 10;
  }, [accOptions, selectedAccounts]);

  const toggleInvert = () => {
    const all = accOptions.map((a) => String(a.accountCode));
    setSelectedAccounts(all.filter((c) => !selectedAccounts.includes(c)));
  };

  const columns = useMemo(
    () => buildMonthColumns(allMetaCols, visibleKeys),
    [allMetaCols, visibleKeys],
  );

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="考勤年报表"
        description="跨账套年累计：查询 KQ_Yearly 年表全表（不按当前单账套 Account_Code 过滤）；汇总时按所选账套集合从各月报来源 SUM 重建。"
      />
      <div className="kq-print-head">
        考勤年报表　当前账套：{account?.accountCode} {account?.accountName}　所选汇总账套集合：{(rMeta?.accounts || selectedAccounts).join(', ')}　覆盖约 {rMeta?.coverageMonths ?? coverageMonthsLocal} 个月　打印时间：{new Date().toLocaleString()}
      </div>

      <Card
        size="small"
        style={{ marginBottom: 10 }}
        title={<span>参与年累计/查询的账套集合（已选 {selectedAccounts.length} 个，覆盖约 {coverageMonthsLocal} 个月）</span>}
        extra={(
          <Space className="no-print">
            <Button size="small" onClick={() => setSelectedAccounts(accOptions.map((a) => String(a.accountCode)))}>全选</Button>
            <Button size="small" onClick={toggleInvert}>反选</Button>
            <Button size="small" onClick={() => setSelectedAccounts(accOptions.filter((a) => Number(a.accountFlag) === 1).map((a) => String(a.accountCode)))}>仅已结转</Button>
          </Space>
        )}
      >
        <Checkbox.Group style={{ width: '100%' }} value={selectedAccounts} onChange={(vals) => setSelectedAccounts(vals.map(String))}>
          <Space wrap size={16}>
            {accOptions.map((a) => (
              <Checkbox key={String(a.accountCode)} value={String(a.accountCode)}>
                <b>{a.accountCode}</b> {a.accountName}
                {Number(a.accountFlag) !== 1 ? <Tag color="orange" style={{ marginLeft: 4 }}>未结转</Tag> : <Tag color="green" style={{ marginLeft: 4 }}>已结转</Tag>}
              </Checkbox>
            ))}
          </Space>
        </Checkbox.Group>
        {accLoading ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>正在加载账套…</Typography.Text> : null}
      </Card>

      <Card size="small" style={{ marginBottom: 10 }} className="no-print">
        <Space wrap size={12}>
          <DeptSelect departments={departments} value={deptId} onChange={setDeptId} width={190} />
          <Input allowClear placeholder="编号/姓名" style={{ width: 150 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => applyFilter()} />
          <ClassSelect classes={classes} value={classNo} onChange={setClassNo} width={150} />
          <Select
            allowClear
            placeholder="异常筛选"
            style={{ width: 130 }}
            value={exceptionType}
            onChange={setExceptionType}
            options={[
              { value: 'any', label: '全部异常' }, { value: 'late', label: '迟到' }, { value: 'early', label: '早退' },
              { value: 'absent', label: '缺勤' }, { value: 'overtime', label: '加班' }, { value: 'leave', label: '请假' },
            ]}
          />
          <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => applyFilter()}>按当前勾选查询</Button>
          <Button icon={<ReloadOutlined />} onClick={() => { void loadAccounts(); void load(page, pageSize, appliedFilter, appliedAccounts); }}>刷新</Button>
        </Space>
      </Card>

      {rMeta?.lastTotalInfo ? (
        <Alert
          style={{ marginBottom: 10 }}
          type="info"
          showIcon
          message={`上次年表汇总：${rMeta.lastTotalInfo.time || '—'}（操作人 ${rMeta.lastTotalInfo.operator || '—'}，账套 ${(rMeta.lastTotalAccounts || []).join(', ') || '—'}，结果行数 ${rMeta.lastTotalInfo.rowCount ?? '—'}）`}
          description={<span>结果快照号：#{rMeta.lastTotalSnapshotId || rMeta.lastTotalInfo.snapshotId}（覆盖前快照与结果快照可在“快照记录”中按年表类型查看/下载）。</span>}
        />
      ) : rMeta?.neverTotalled ? (
        <Alert style={{ marginBottom: 10 }} type="info" showIcon message="尚未执行过年表汇总（KQ_Yearly 可能为空或为历史遗留数据）。勾选账套后点击“汇总年报”生成跨账套年表。" />
      ) : null}

      {rMeta?.accountsChanged ? (
        <Alert
          style={{ marginBottom: 10 }}
          type="warning"
          showIcon
          message="当前勾选的账套集合与上次汇总不一致，当前查询结果未包含勾选调整带来的差异"
          description={(
            <Space wrap>
              <span>新增勾选：</span>{rMeta.addedAccounts?.length ? rMeta.addedAccounts.map((a: string) => <Tag color="green" key={a}>+{a}</Tag>) : '无'}
              <span style={{ marginLeft: 10 }}>移除勾选：</span>{rMeta.removedAccounts?.length ? rMeta.removedAccounts.map((a: string) => <Tag color="red" key={a}>-{a}</Tag>) : '无'}
            </Space>
          )}
        />
      ) : null}
      {rMeta?.untransferredAccounts?.length ? (
        <Alert style={{ marginBottom: 10 }} type="warning" showIcon message={`所选账套包含未结转账套（${rMeta.untransferredAccounts.join('、')}），其月报数据可能不完整。`} />
      ) : null}
      {rMeta?.runningJobId ? (
        <Alert style={{ marginBottom: 10 }} type="info" showIcon message={`存在正在执行的年表汇总作业（${rMeta.runningJobId}），请稍候…`} action={<Button size="small" onClick={() => tracker.track(rMeta.runningJobId, '年报跨账套汇总')}>跟踪进度</Button>} />
      ) : null}

      <StatStrip
        items={[
          { key: 'rows', label: '年表总人数（去重）', value: total },
          { key: 'fw', label: '累计实出勤(时)', value: summary.factWorkHour != null ? Number(summary.factWorkHour).toFixed(1) : '0' },
          { key: 'ot', label: '累计平常加班(时)', value: summary.overtimeHour != null ? Number(summary.overtimeHour).toFixed(1) : '0' },
          { key: 'lm', label: '累计迟到合计(分)', value: summary.totalLateMinute != null ? Number(summary.totalLateMinute).toFixed(0) : '0' },
          { key: 'lv', label: '累计请假合计(时)', value: summary.totalLeaveHour != null ? Number(summary.totalLeaveHour).toFixed(1) : '0' },
        ]}
      />
      {summary.leaveCheckOk === false ? <Alert style={{ marginBottom: 8 }} type="warning" showIcon message={`年表请假勾稽差异：${summary.leaveHourDiff} 小时`} /> : null}

      <div style={{ marginBottom: 10 }}>
        <ReportToolBar
          reportType="yearly"
          allCols={allMetaCols}
          visibleKeys={visibleKeys}
          defaultKeys={defaultKeys}
          onColumnsChange={setVisibleKeys}
          buildFilter={() => ({ ...buildFilter(), accounts: appliedAccounts || selectedAccounts })}
          exportColumnPrefix={YEAR_EXPORT_PREFIX}
          onAsyncJob={(jobId, label) => tracker.track(jobId, label || '年报表异步导出')}
          extraButtons={canTotal ? (
            <Button type="primary" icon={<CalculatorOutlined />} disabled={!selectedAccounts.length} onClick={() => setTotalModalOpen(true)}>
              汇总年报（{selectedAccounts.length} 个账套）
            </Button>
          ) : undefined}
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
        pagination={{ current: page, pageSize, total, showSizeChanger: true, pageSizeOptions: [20, 50, 100, 200], onChange: (p, ps) => void load(p, ps, appliedFilter, appliedAccounts) }}
        expandable={{ expandedRowRender: (r) => <MonthlyExpanded record={r} meta={expandedMeta} /> }}
      />

      <YearTotalModal open={totalModalOpen} accounts={selectedAccounts} onClose={() => setTotalModalOpen(false)} onJob={(jobId) => { tracker.track(jobId, '年报跨账套汇总'); setTotalModalOpen(false); }} />
    </div>
  );
}

function YearTotalModal({ open, accounts, onClose, onJob }: { open: boolean; accounts: string[]; onClose: () => void; onJob: (jobId: string) => void }) {
  const [preview, setPreview] = useState<Row | null>(null);
  const [pvLoading, setPvLoading] = useState(false);
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const runPreview = useCallback(async () => {
    setPvLoading(true);
    try {
      const pv = await reportApi.yearlyTotalPreview(accounts);
      setPreview(pv);
      setChecked(false);
    } catch (e) { message.error(errText(e, '年报汇总预演失败')); }
    finally { setPvLoading(false); }
  }, [accounts]);

  useEffect(() => {
    if (open) { setPreview(null); setChecked(false); if (accounts.length) void runPreview(); }
  }, [open, runPreview, accounts.length]);

  const submit = async () => {
    if (!checked) return;
    setSubmitting(true);
    try {
      const res = await reportApi.yearlyTotal(accounts);
      onJob(String(res.jobId));
      message.success('年报汇总作业已提交，将先写汇总前快照再全表重建 KQ_Yearly');
    } catch (e) { message.error(errText(e, '年报汇总提交失败')); }
    finally { setSubmitting(false); }
  };

  return (
    <Modal
      title="年报跨账套汇总（预演 → 二次确认 → 快照备份 + 全表重建）"
      open={open}
      width={880}
      onCancel={onClose}
      footer={[
        <Button key="c" onClick={onClose}>关闭</Button>,
        <Button key="pv" loading={pvLoading} onClick={() => void runPreview()}>重新预演</Button>,
        <Button key="ok" type="primary" danger loading={submitting} disabled={!checked || !preview?.canSubmit} onClick={() => void submit()}>确认提交汇总</Button>,
      ]}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Alert
          type="warning"
          showIcon
          message="全表重建警示：KQ_Yearly 不按 Account_Code 区分账套。本次汇总将先对现有年表写“覆盖前快照”，再清空并按所选账套集合重新 INSERT。"
        />
        {preview ? (
          <>
            <div>汇总账套集合（{preview.accountCount} 个）：{(preview.accounts || []).map((a: string) => <Tag key={a} color="blue">{a}</Tag>)}</div>
            <Table
              size="small"
              rowKey="accountCode"
              pagination={false}
              dataSource={preview.accountDetails || []}
              columns={[
                { title: '账套代号', dataIndex: 'accountCode', width: 90 },
                { title: '账套名称', dataIndex: 'accountName', width: 140 },
                { title: '结转状态', key: 'tr', width: 95, render: (_: unknown, r: Row) => (r.isTransferred ? <Tag color="green">已结转</Tag> : <Tag color="orange">未结转</Tag>) },
                { title: '来源月报行数', dataIndex: 'sourceRows', width: 115, align: 'right' as const },
                { title: '账套区间', key: 'range', render: (_: unknown, r: Row) => `${r.dateBgn || ''} ~ ${r.dateEnd || ''}` },
              ]}
            />
            <div>
              预计影响人员（跨账套去重）：<b>{preview.affectedPersons}</b> 人；现有 KQ_Yearly 将被覆盖 <b>{preview.willOverwriteRows}</b> 行（写入约 {preview.willWriteRows} 行）。
            </div>
            {(preview.addedAccounts?.length || preview.removedAccounts?.length) ? (
              <Alert
                type="warning"
                showIcon
                message="与上次汇总账套集合的差异"
                description={(
                  <div>
                    新增：<b>{(preview.addedAccounts || []).join(', ') || '无'}</b>；移除：<b>{(preview.removedAccounts || []).join(', ') || '无'}</b>
                  </div>
                )}
              />
            ) : null}
            {(preview.warnings || []).map((w: string, i: number) => <Alert key={i} type="warning" showIcon message={w} />)}
            <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)}>
              我已核对上述账套来源行数与全表覆盖风险，确认执行年表汇总（confirm=true）
            </Checkbox>
          </>
        ) : <div style={{ padding: 16, textAlign: 'center' }}>正在加载汇总预演…</div>}
      </Space>
    </Modal>
  );
}

export default function YearlyReportPage() {
  return <AttendanceGuard><YearlyReportContent /></AttendanceGuard>;
}
