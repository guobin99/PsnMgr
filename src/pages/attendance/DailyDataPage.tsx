import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Dropdown,
  Input,
  Modal,
  Space,
  Switch,
  Table,
  Tag,
  message,
} from 'antd';
import { CalculatorOutlined, DownloadOutlined, EyeOutlined, ReloadOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { dataApi } from '@/services/attendanceData';
import { usePermission } from '@/hooks/usePermission';
import { AttendanceGuard, AttendancePageHeader, errText, useSelectedAccount } from './shared';
import { PersonSelect } from './exceptionShared';
import {
  ClassSelect,
  DeptSelect,
  PersonDayDrawer,
  dailyRowClassName,
  defaultRangeOf,
  rangeToStr,
  useDataMeta,
  useJobTracker,
  useUrlQuery,
  type Row,
} from './dataPageShared';
import {
  ALL_DAILY_METRIC_COLS,
  ColumnConfigModal,
  DEFAULT_DAILY_KEYS,
  buildDailyBaseColumns,
  buildDailyMetricColumns,
  useColumnConfig,
} from './reportPageShared';

/** 表格 rowKey 形如 `${personId}-${worktimeDate}`，从选中行键还原去重后的数字人员 ID */
function personIdsOfKeys(keys: readonly React.Key[]): number[] {
  const ids = keys
    .map((k) => Number(String(k).split('-')[0]))
    .filter((v) => Number.isFinite(v) && v > 0);
  return Array.from(new Set(ids));
}

function DailyDataContent() {
  const navigate = useNavigate();
  const urlQuery = useUrlQuery();
  const perm = usePermission() as any;
  const can = (code: string) => Boolean((perm.has || perm.can)?.(code));
  const canCalc = can('attendance:daily:calc');
  const selectedAccount = useSelectedAccount();
  const readOnly = Number(selectedAccount?.accountFlag ?? 0) !== 0;
  const { meta, departments, classes } = useDataMeta();

  const initDate = urlQuery.get('date');
  const initPid = Number(urlQuery.get('personId') || 0) || undefined;
  const initBgn = urlQuery.get('dateBgn');
  const initEnd = urlQuery.get('dateEnd');

  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(() => {
    if (initDate && dayjs(initDate).isValid()) { const d = dayjs(initDate); return [d, d]; }
    if (initBgn && initEnd && dayjs(initBgn).isValid() && dayjs(initEnd).isValid()) return [dayjs(initBgn), dayjs(initEnd)];
    return null;
  });
  const [deptId, setDeptId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const [personIds, setPersonIds] = useState<number[]>(() => (initPid ? [initPid] : []));
  const [classNo, setClassNo] = useState<string | undefined>();
  const [onlyAbnormal, setOnlyAbnormal] = useState(false);
  const [onlyUncalculated, setOnlyUncalculated] = useState(false);

  const [applied, setApplied] = useState<Row>({});
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [listMeta, setListMeta] = useState<Row>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const selectedPersonIds = personIdsOfKeys(selectedRowKeys);
  const { visibleKeys, setVisibleKeys } = useColumnConfig('dailyData', ALL_DAILY_METRIC_COLS, DEFAULT_DAILY_KEYS);
  const [colOpen, setColOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcInit, setCalcInit] = useState<Row | undefined>(undefined);
  const [detailTarget, setDetailTarget] = useState<{ personId: number; date: string } | null>(null);

  const tracker = useJobTracker({
    scope: 'data',
    onFinished: (j) => {
      const jid = String(j.jobId || '');
      if (String(j.jobType || j.kind || '').toLowerCase().includes('calc') || jid.startsWith('calc:') || jid.startsWith('calc-')) {
        message.info('重算作业已结束，请核对异常人数变化（列表已自动刷新）');
        void load(page, pageSize);
        void dataApi.dailySummary(rangeToStr(range || undefined)).catch(() => undefined);
      }
      void listMeta;
    },
  });

  const buildParams = useCallback((src: Row) => ({
    dateBgn: src.dateBgn, dateEnd: src.dateEnd,
    deptId: src.deptId, keyword: src.keyword || undefined, personIds: Array.isArray(src.personIds) && src.personIds.length ? src.personIds : undefined,
    classNo: src.classNo, onlyAbnormal: src.onlyAbnormal ? true : undefined, onlyUncalculated: src.onlyUncalculated ? true : undefined,
  }), []);

  const load = useCallback(async (p = 1, ps = pageSize, src = applied) => {
    setLoading(true);
    try {
      const res = await dataApi.daily(buildParams(src), p, ps);
      setItems(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setListMeta(res.meta || {});
      setPage(p);
      setPageSize(ps);
    } catch (e) { message.error(errText(e, '查询每日考勤失败')); }
    finally { setLoading(false); }
  }, [applied, buildParams, pageSize]);

  useEffect(() => {
    if (!meta?.account || range) return;
    const r = defaultRangeOf(meta.account, 7);
    setRange(r);
    const init = { ...rangeToStr(r), personIds: initPid ? [initPid] : undefined };
    setApplied(init);
    void load(1, 20, init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.account]);

  // 若通过 URL 指定了日期区间初始化，在 meta 就绪后立即触发一次查询
  const [booted, setBooted] = useState(false);
  useEffect(() => {
    if (booted || !meta?.account) return;
    if (range && (initDate || initBgn)) {
      const init = { ...rangeToStr(range), personIds: personIds.length ? personIds : undefined };
      setApplied(init);
      void load(1, 20, init);
    }
    setBooted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.account, booted]);

  const applyFilter = (extra: Row = {}) => {
    const next = {
      ...rangeToStr(range), deptId, keyword: keyword.trim() || undefined,
      personIds: personIds.length ? personIds : undefined, classNo, onlyAbnormal, onlyUncalculated, ...extra,
    };
    setApplied(next);
    void load(1, pageSize, next);
  };

  const openCalc = (init?: Row) => {
    if (readOnly) { message.warning('历史账套为只读快照，不允许重算'); return; }
    setCalcInit(init);
    setCalcOpen(true);
  };

  const doExport = async () => {
    try {
      const res = await dataApi.dailyExport(buildParams(applied));
      if (res.jobId) { tracker.track(String(res.jobId), '每日考勤导出'); message.success('已创建每日考勤导出任务'); }
    } catch (e) { message.error(errText(e, '导出失败')); }
  };

  const uncalculatedOnPage = items.filter((r) => r.hasDaily === false).length;
  const cols = [
    ...buildDailyBaseColumns(),
    ...buildDailyMetricColumns(visibleKeys),
    {
      title: '操作',
      key: 'action',
      width: 210,
      fixed: 'right',
      render: (_: unknown, r: Row) => (
        <Space size={0} wrap>
          <Button size="small" type="link" icon={<EyeOutlined />} onClick={() => setDetailTarget({ personId: Number(r.personId), date: r.worktimeDate })}>刷卡</Button>
          <Dropdown
            menu={{
              items: [
                { key: 'makeup-card', label: '增补刷卡' },
                { key: 'leave', label: '请假登记' },
                { key: 'adjust', label: '班次调整' },
                { key: 'overtime', label: '加班登记' },
              ],
              onClick: ({ key }) => navigate(`/attendance/${key}?personId=${r.personId}&date=${r.worktimeDate}`),
            }}
          >
            <Button size="small" type="link">去处理</Button>
          </Dropdown>
          {canCalc && !readOnly ? <Button size="small" type="link" onClick={() => openCalc({ dateBgn: r.worktimeDate, dateEnd: r.worktimeDate, personIds: [Number(r.personId)] })}>单人重算</Button> : null}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <AttendancePageHeader
        title="每日考勤"
        description={'按人员按日展示 KQ_Daily 计算结果。“未计算”行（浅灰底）表示该人当日尚无日报结果，区别于已计算但无刷卡的正常行。\n重算必须先预演后确认，会先删除所选日期与人员范围内的日报再调用 CS 存储过程重新生成。'}
        extra={
          <Space wrap>
            <Button icon={<SettingOutlined />} onClick={() => setColOpen(true)}>列配置</Button>
            <Button icon={<DownloadOutlined />} onClick={() => void doExport()}>导出 CSV（异步）</Button>
            {canCalc && !readOnly ? (
              <>
                <Button onClick={() => openCalc({ ...rangeToStr(range), deptId, personIds: selectedPersonIds.length ? selectedPersonIds : (personIds.length ? personIds : undefined) })}>
                  {selectedRowKeys.length ? `重算选中人员（${selectedPersonIds.length} 人 / ${selectedRowKeys.length} 行）` : '按条件重算'}
                </Button>
              </>
            ) : null}
          </Space>
        }
      />

      {readOnly ? <Alert style={{ marginBottom: 10 }} type="info" showIcon message="当前账套为历史账套（只读），重算与整理入口不显示；历史明细请前往“历史考勤”查看。" /> : null}
      {listMeta.maxDailyDate && range?.[1] && listMeta.maxDailyDate < range[1].format('YYYY-MM-DD') ? (
        <Alert style={{ marginBottom: 10 }} type="warning" showIcon message={`日报尚未计算到 ${range[1].format('YYYY-MM-DD')}（库内最大日期 ${listMeta.maxDailyDate}），部分日期可能未计算。`} />
      ) : null}

      <div className="att-panel" style={{ marginBottom: 12 }}>
        <Space wrap size={16} style={{ fontSize: 13 }}>
          <span>数据源：<b>{listMeta.tableName || 'KQ_Daily'}</b></span>
          <span>最后重算完成时间：<b>{listMeta.lastCalcTime || '—'}</b></span>
          <span>库内最大考勤日期：<b>{listMeta.maxDailyDate || '—'}</b></span>
          <span>汇总人数：<b>{summary.persons ?? '—'}</b></span>
          <span>应出勤 <b>{summary.mustWork ?? 0}</b> / 实出勤 <b>{summary.factWork ?? 0}</b> / 缺勤 <b>{summary.absentWork ?? 0}</b></span>
          <span>迟到 <b>{summary.lateMinute ?? 0}</b> 分 / 早退 <b>{summary.earlyMinute ?? 0}</b> 分</span>
          <span style={{ color: uncalculatedOnPage > 0 ? '#d48806' : undefined }}>本页未计算行：<b>{uncalculatedOnPage}</b></span>
        </Space>
      </div>

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap size={8}>
          <DatePicker.RangePicker value={range} onChange={(v) => setRange(v && v[0] && v[1] ? [v[0], v[1]] : null)} allowClear={false} />
          <DeptSelect departments={departments} value={deptId} onChange={setDeptId} />
          <Input placeholder="人员编号/姓名/卡号" style={{ width: 165 }} allowClear value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => applyFilter()} />
          <ClassSelect classes={classes} value={classNo} onChange={setClassNo} />
          <span>只看异常</span><Switch checked={onlyAbnormal} onChange={(v) => { setOnlyAbnormal(v); applyFilter({ onlyAbnormal: v }); }} />
          <span>只看未计算</span><Switch checked={onlyUncalculated} onChange={(v) => { setOnlyUncalculated(v); applyFilter({ onlyUncalculated: v }); }} />
          <Button type="primary" icon={<SearchOutlined />} onClick={() => applyFilter()}>查询</Button>
          <Button icon={<ReloadOutlined />} onClick={() => {
            const r = defaultRangeOf(meta?.account || {}, 7);
            setRange(r); setDeptId(undefined); setKeyword(''); setPersonIds([]); setClassNo(undefined); setOnlyAbnormal(false); setOnlyUncalculated(false);
            setSelectedRowKeys([]);
            const next = rangeToStr(r); setApplied(next); void load(1, pageSize, next);
          }}>重置</Button>
        </Space>
        {personIds.length > 0 ? (
          <div style={{ marginTop: 8 }}>
            <Tag closable onClose={() => { setPersonIds([]); applyFilter({ personIds: undefined }); }}>已按指定人员 ID 筛选：{personIds.join(', ')}</Tag>
          </div>
        ) : null}
      </Card>

      <Card size="small" title={`每日考勤列表（共 ${total} 行）`} extra={<Space size={4}><Tag style={{ background: '#fafafa', borderColor: '#e8e8e8' }}>浅灰底</Tag><span style={{ fontSize: 12, color: '#888' }}>= 未计算；正常白底但缺勤有值 = 已计算但无有效刷卡</span></Space>}>
        <Table
          size="small"
          rowKey={(r: Row) => `${r.personId}-${r.worktimeDate}`}
          loading={loading}
          dataSource={items}
          rowClassName={dailyRowClassName}
          rowSelection={canCalc && !readOnly ? { selectedRowKeys, onChange: setSelectedRowKeys } : undefined}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => { void load(p, ps); } }}
          scroll={{ x: 1850 }}
          expandable={{
            expandedRowRender: (r: Row) => (
              <Space direction="vertical" size={4} style={{ fontSize: 12 }}>
                <div><b>班次时间（Class_Data）：</b>{r.classData || '（无）'}</div>
                <div><b>刷卡串 Brush_Data：</b>{r.brushData || '（无）'}</div>
                <div><b>全部段到/走：</b>{[1, 2, 3, 4, 5].map((i) => `段${i} ${r[`sect${i}InFact`] || '—'}/${r[`sect${i}OutFact`] || '—'}`).join('　')}</div>
                {r.leaveData ? <div><b>请假串：</b>{r.leaveData}（{r.leaveName}）</div> : null}
                {r.lateData || r.earlyData ? <div><b>迟到/早退串：</b>{r.lateData || '—'} / {r.earlyData || '—'}</div> : null}
                {r.overtimeClass ? <div><b>加班类别：</b>{r.overtimeClass}</div> : null}
                {r.reason ? <div><b>原因/备注：</b>{r.reason}</div> : null}
                {r.hasDaily === false ? <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openCalc({ dateBgn: r.worktimeDate, dateEnd: r.worktimeDate, personIds: [Number(r.personId)] })}>立即重算该人当日</Button> : null}
              </Space>
            ),
          }}
          columns={cols}
        />
      </Card>

      {tracker.panel}

      <ColumnConfigModal open={colOpen} onClose={() => setColOpen(false)} allCols={ALL_DAILY_METRIC_COLS} visibleKeys={visibleKeys} defaultKeys={DEFAULT_DAILY_KEYS} onApply={setVisibleKeys} />
      <DailyCalcModal open={calcOpen} initialReq={calcInit} onClose={() => setCalcOpen(false)} onCreated={(jobId, label) => { tracker.track(jobId, label); }} onSyncDone={() => void load(page, pageSize)} />
      <PersonDayDrawer target={detailTarget ? { ...detailTarget, mode: 'data' } : null} onClose={() => setDetailTarget(null)} />
    </div>
  );
}

function DailyCalcModal({ open, initialReq, onClose, onCreated, onSyncDone }: { open: boolean; initialReq?: Row; onClose: () => void; onCreated: (jobId: string, label?: string) => void; onSyncDone: () => void }) {
  const { meta, departments, persons } = useDataMeta(open);
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [deptId, setDeptId] = useState<number | undefined>();
  const [personIds, setPersonIds] = useState<number[]>([]);
  const [preview, setPreview] = useState<Row | null>(null);
  const [pvLoading, setPvLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialReq?.dateBgn && initialReq?.dateEnd) setRange([dayjs(initialReq.dateBgn), dayjs(initialReq.dateEnd)]);
    else setRange(defaultRangeOf(meta?.account || {}, 1));
    setDeptId(initialReq?.deptId);
    setPersonIds(
      Array.isArray(initialReq?.personIds)
        ? initialReq.personIds.map(Number).filter((v) => Number.isFinite(v) && v > 0)
        : [],
    );
    setPreview(null);
    setChecked(false);
  }, [open, initialReq, meta?.account]);

  const payloadOf = (): Row => {
    const r = rangeToStr(range);
    const validPersonIds = personIds.map(Number).filter((v) => Number.isFinite(v) && v > 0);
    return { dateBgn: r.dateBgn, dateEnd: r.dateEnd, deptId, personIds: validPersonIds.length ? validPersonIds : undefined };
  };

  const doPreview = async () => {
    if (!range?.[0] || !range?.[1]) { message.warning('请选择重算日期区间'); return; }
    setPvLoading(true);
    try {
      const pv = await dataApi.dailyCalcPreview(payloadOf());
      setPreview(pv);
      setChecked(false);
    } catch (e) { message.error(errText(e, '重算预演失败')); }
    finally { setPvLoading(false); }
  };

  const doSubmit = async () => {
    if (!checked || !preview) return;
    setSubmitting(true);
    try {
      const res = await dataApi.dailyCalcCreate(payloadOf());
      if (res.jobId && Number(res.status ?? 0) !== 2) {
        onCreated(String(res.jobId), `每日重算 ${res.dateBgn || ''}~${res.dateEnd || ''}`);
        message.success('重算作业已创建，后台按日期分片×人员分批执行');
      } else {
        Modal.success({ title: '重算完成', content: `成功写入 ${res.insertedRows ?? res.writtenRows ?? ''} 行${res.message ? `，${res.message}` : ''}` });
        onSyncDone();
      }
      onClose();
    } catch (e) { message.error(errText(e, '提交重算失败')); }
    finally { setSubmitting(false); }
  };

  return (
    <Modal
      title="每日考勤重算（预演 → 二次确认 → 后台分片执行）"
      open={open}
      width={760}
      onCancel={onClose}
      footer={[
        <Button key="c" onClick={onClose}>取消</Button>,
        <Button key="pv" icon={<CalculatorOutlined />} loading={pvLoading} onClick={() => void doPreview()}>重算预演</Button>,
        <Button key="ok" type="primary" danger disabled={!preview || !checked || !preview.canSubmit} loading={submitting} onClick={() => void doSubmit()}>确认并开始重算</Button>,
      ]}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Alert type="warning" showIcon message="重算覆盖语义：将先删除所选日期与人员范围内的 KQ_Daily 记录，再调用 CS 的 KQ_pd_CalcDaily 重新写入；已提交分片不可撤销。" />
        <Space wrap>
          <span>日期区间：</span>
          <DatePicker.RangePicker value={range} onChange={(v) => { if (v?.[0] && v?.[1]) { setRange([v[0], v[1]]); setPreview(null); setChecked(false); } }} allowClear={false} />
          <DeptSelect departments={departments} value={deptId} onChange={(v) => { setDeptId(v); setPreview(null); }} />
        </Space>
        <div>
          <div style={{ marginBottom: 4, fontSize: 12, color: '#666' }}>指定人员（不选则按部门/全部范围内人员计算）：</div>
          <PersonSelect departments={departments} persons={persons} multiple value={personIds} onChange={(v) => { setPersonIds(Array.isArray(v) ? v.map(Number) : v ? [Number(v)] : []); setPreview(null); setChecked(false); }} />
        </div>
        {preview ? (
          <>
            <Descriptions size="small" bordered column={2}>
              <Descriptions.Item label="参与人数">{preview.personCount} 人（忽略 {preview.ignoredPersons ?? 0}）</Descriptions.Item>
              <Descriptions.Item label="重算天数 / 片数">{preview.days} 天 / 约 {preview.estimatedSlices} 片</Descriptions.Item>
              <Descriptions.Item label="将删除日报行数"><b style={{ color: '#cf1322' }}>{preview.willDeleteRows}</b> 行</Descriptions.Item>
              <Descriptions.Item label="预计写入人日数">{preview.willWritePersonDays} 行</Descriptions.Item>
              <Descriptions.Item label="区间内单据数">{preview.billCount} 张</Descriptions.Item>
              <Descriptions.Item label="单据审核过滤">{preview.bAuditText}</Descriptions.Item>
              <Descriptions.Item label="目标表后缀">{preview.tableSuffix || '(活动表空后缀)'}</Descriptions.Item>
              <Descriptions.Item label="每批人数上限">{preview.batchSize}</Descriptions.Item>
            </Descriptions>
            {preview.warning ? <Alert type={preview.canSubmit ? 'warning' : 'error'} showIcon message={preview.warning} /> : null}
            {preview.hint ? <Alert type="info" showIcon message={preview.hint} /> : null}
            {preview.lastDealTime ? <div style={{ fontSize: 12, color: '#666' }}>最近一次整理完成时间：{preview.lastDealTime}</div> : null}
            <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)}>
              我已知晓本次重算将删除 {preview.willDeleteRows} 行旧日报并重新计算写入 {preview.personCount} 人 × {preview.days} 天
            </Checkbox>
          </>
        ) : <Alert type="info" message="请先点击“重算预演”获取将删除/写入行数、单据数与审核开关状态，确认无误后方可提交。" />}
      </Space>
    </Modal>
  );
}

export default function DailyDataPage() {
  return <AttendanceGuard><DailyDataContent /></AttendanceGuard>;
}
