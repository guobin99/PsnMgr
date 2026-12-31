import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Card, DatePicker, Dropdown, Input, Modal, Select, Space, Switch, Table, Typography, message } from 'antd';
import { DownOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { reportApi } from '@/services/attendanceData';
import { AttendanceGuard, AttendancePageHeader, errText, useSelectedAccount } from './shared';
import {
  ClassSelect,
  DeptSelect,
  PersonDayDrawer,
  StatStrip,
  defaultRangeOf,
  fmtNum,
  rangeToStr,
  useDataMeta,
  useJobTracker,
  type Row,
} from './dataPageShared';
import {
  ALL_DAILY_METRIC_COLS,
  DEFAULT_DAILY_KEYS,
  ReportToolBar,
  buildDailyBaseColumns,
  buildDailyMetricColumns,
  useColumnConfig,
} from './reportPageShared';

const DAILY_EXPORT_PREFIX = ['personNo', 'personName', 'deptName', 'worktimeDate', 'ofWeek', 'classNo', 'className'];

const SUMMARY_KEYS = new Set(['mustWork', 'factWork', 'absentWork', 'leaveHour', 'overtimeHour', 'lateMinute', 'earlyMinute']);

const GOTO_ITEMS = [
  { key: '/attendance/makeup-card', label: '去增补刷卡' },
  { key: '/attendance/leave', label: '去请假登记' },
  { key: '/attendance/adjust', label: '去班次调整' },
  { key: '/attendance/makeup', label: '去调休补班' },
  { key: '/attendance/overtime', label: '去加班登记' },
  { key: '/attendance/daily', label: '去每日考勤重算' },
];

function DailyReportContent() {
  const navigate = useNavigate();
  const account = useSelectedAccount();
  const { departments, classes } = useDataMeta();

  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [deptId, setDeptId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const [classNo, setClassNo] = useState<string | undefined>();
  const [exceptionType, setExceptionType] = useState<string | undefined>();
  const [includeDisabled, setIncludeDisabled] = useState(false);
  const [personId] = useState<number | undefined>(() => {
    const v = new URLSearchParams(window.location.search || '').get('personId');
    return v ? Number(v) || undefined : undefined;
  });

  const [applied, setApplied] = useState<Row>({});
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [rMeta, setRMeta] = useState<Row | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(false);

  const [detailTarget, setDetailTarget] = useState<{ personId: number; date: string } | null>(null);
  const { visibleKeys, setVisibleKeys } = useColumnConfig('dailyReport', ALL_DAILY_METRIC_COLS, DEFAULT_DAILY_KEYS);

  const tracker = useJobTracker({
    scope: 'report',
    onFinished: (j) => { if (j.hasFile) message.success('后台导出文件已生成，可在下方作业面板点击下载结果'); },
  });

  const buildFilter = useCallback((src: Row = applied): Row => ({
    dateBgn: src.dateBgn, dateEnd: src.dateEnd, deptId: src.deptId, keyword: src.keyword || undefined,
    classNo: src.classNo, exceptionType: src.exceptionType, includeDisabled: src.includeDisabled ? true : false,
    personId: src.personId || undefined,
  }), [applied]);

  const load = useCallback(async (p = 1, ps = pageSize, src: Row = applied, confirmed = false) => {
    setLoading(true);
    try {
      const res = await reportApi.dailyList({ ...buildFilter(src), page: p, pageSize: ps, confirmLargeRange: confirmed || undefined });
      setItems(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setRMeta(res.meta || {});
      setPage(p);
      setPageSize(ps);
    } catch (e) {
      const be = e as { code?: string | number; message?: string; data?: { needConfirm?: boolean; days?: number } };
      if (String(be?.code) === '40980' && be?.data?.needConfirm) {
        Modal.confirm({
          title: `查询区间超过 92 天（当前 ${be.data.days || '—'} 天）`,
          content: '大区间日报查询可能耗时较长。确认继续查询该区间吗？（也可选择导出报表或缩小日期区间）',
          okText: '继续查询',
          onOk: () => load(p, ps, src, true),
        });
      } else {
        message.error(errText(e, '查询考勤日报表失败'));
      }
    } finally { setLoading(false); }
  }, [applied, buildFilter, pageSize]);

  useEffect(() => {
    if (!account || range) return;
    const r = defaultRangeOf(account, 30);
    setRange(r);
    const init = rangeToStr(r);
    setApplied(init);
    void load(1, 50, init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.accountCode]);

  const applyFilter = (extra: Row = {}) => {
    const next = {
      ...rangeToStr(range), deptId, keyword: keyword.trim() || undefined, classNo,
      exceptionType, includeDisabled, personId, ...extra,
    };
    setApplied(next);
    void load(1, pageSize, next);
  };

  const tableCols = [
    ...buildDailyBaseColumns({ showDuplicate: true }),
    ...buildDailyMetricColumns(visibleKeys),
    {
      title: '操作（去处理）',
      key: 'action',
      width: 195,
      fixed: 'right',
      render: (_: unknown, r: Row) => (
        <Space size={0}>
          <Button size="small" type="link" onClick={() => setDetailTarget({ personId: Number(r.personId), date: String(r.worktimeDate) })}>查看刷卡</Button>
          <Dropdown
            menu={{
              items: GOTO_ITEMS,
              onClick: ({ key }) => navigate(`${key}?personId=${r.personId}&date=${r.worktimeDate}`),
            }}
          >
            <Button size="small" type="link">去处理 <DownOutlined /></Button>
          </Dropdown>
        </Space>
      ),
    },
  ];

  const summaryRow = (s: Row) => (
    <Table.Summary fixed>
      <Table.Summary.Row style={{ fontWeight: 600, background: '#fafafa' }}>
        <Table.Summary.Cell index={0} colSpan={6}>
          合计：{s.persons ?? 0} 人 / {s.personDays ?? 0} 人次（重复 {s.duplicateRows ?? 0} 行不计）
        </Table.Summary.Cell>
        {visibleKeys.map((k, i) => (
          <Table.Summary.Cell key={k} index={i + 6} align="right">
            {SUMMARY_KEYS.has(k) && s[k] !== undefined ? fmtNum(s[k], 2) : ''}
          </Table.Summary.Cell>
        ))}
        <Table.Summary.Cell index={visibleKeys.length + 6}>
          迟到 {s.lateTimes ?? 0} 次 / 早退 {s.earlyTimes ?? 0} 次
        </Table.Summary.Cell>
      </Table.Summary.Row>
    </Table.Summary>
  );

  return (
    <div className="att-page">
      <AttendancePageHeader
        title="考勤日报表"
        description="只读统计视图：本页不提供右键改单或直接重算；异常请通过“去处理”跳转异常登记，或前往每日考勤重算。"
      />
      <div className="kq-print-head">
        考勤日报表　账套：{account?.accountCode} {account?.accountName}（{account?.dateBgn} ~ {account?.dateEnd || '未指定'}）　区间：{rMeta?.queryDateBgn || ''} ~ {rMeta?.queryDateEnd || ''}　打印时间：{new Date().toLocaleString()}
      </div>

      {rMeta?.warning || rMeta?.billChangedAfterCalc ? (
        <Alert
          style={{ marginBottom: 10 }}
          type="warning"
          showIcon
          message={rMeta.warning || '数据存在更新'}
          action={<Button size="small" onClick={() => navigate(`/attendance/daily?dateBgn=${rMeta?.queryDateBgn || ''}&dateEnd=${rMeta?.queryDateEnd || ''}`)}>去每日考勤重算</Button>}
        />
      ) : null}

      <Card size="small" style={{ marginBottom: 10 }} className="no-print">
        <Space wrap size={12}>
          <span>日期区间：</span>
          <DatePicker.RangePicker
            allowClear={false}
            value={range}
            onChange={(v) => setRange(v && v[0] && v[1] ? [v[0], v[1]] : null)}
            disabledDate={(d) => Boolean(account?.dateBgn && d.isBefore(account.dateBgn, 'day')) || Boolean(account?.dateEnd && d.isAfter(account.dateEnd, 'day'))}
          />
          <DeptSelect departments={departments} value={deptId} onChange={setDeptId} width={190} />
          <Input allowClear placeholder="编号/姓名/卡号" style={{ width: 150 }} value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => applyFilter()} />
          <ClassSelect classes={classes} value={classNo} onChange={setClassNo} width={150} />
          <Select
            allowClear
            placeholder="异常类型"
            style={{ width: 125 }}
            value={exceptionType}
            onChange={setExceptionType}
            options={[
              { value: 'any', label: '全部异常' }, { value: 'late', label: '迟到' }, { value: 'early', label: '早退' },
              { value: 'absent', label: '缺勤' }, { value: 'leave', label: '请假' }, { value: 'overtime', label: '加班' }, { value: 'forget', label: '疑似漏刷' },
            ]}
          />
          <span>含离职/停用 <Switch size="small" checked={includeDisabled} onChange={(v) => { setIncludeDisabled(v); applyFilter({ includeDisabled: v }); }} /></span>
          <Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={() => applyFilter()}>查询</Button>
          <Button icon={<ReloadOutlined />} onClick={() => load(page, pageSize)}>刷新</Button>
        </Space>
      </Card>

      {rMeta ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
          数据表：{rMeta.tableName}（{rMeta.schemaVersion}）｜最近重算完成：{rMeta.lastCalcTime || '从未重算'}｜区间内最大日报日期：{rMeta.maxDailyDate || '无'}｜最近单据变更：{rMeta.lastBillUpdate || '—'}｜取数时间：{rMeta.dataTime}
        </Typography.Paragraph>
      ) : null}

      <StatStrip
        items={[
          { key: 'mw', label: '应出勤(时)', value: fmtNum(summary.mustWork, 1) },
          { key: 'fw', label: '实出勤(时)', value: fmtNum(summary.factWork, 1), color: '#1677ff' },
          { key: 'aw', label: '缺勤(时)', value: fmtNum(summary.absentWork, 1), color: Number(summary.absentWork) > 0 ? '#d4380d' : undefined },
          { key: 'lh', label: '请假(时)', value: fmtNum(summary.leaveHour, 1) },
          { key: 'ot', label: '加班(时)', value: fmtNum(summary.overtimeHour, 1) },
          { key: 'lm', label: `迟到 ${summary.lateTimes ?? 0} 次(分)`, value: fmtNum(summary.lateMinute, 0) },
          { key: 'em', label: `早退 ${summary.earlyTimes ?? 0} 次(分)`, value: fmtNum(summary.earlyMinute, 0) },
        ]}
      />

      <div style={{ marginBottom: 10 }}>
        <ReportToolBar
          reportType="daily"
          allCols={ALL_DAILY_METRIC_COLS}
          visibleKeys={visibleKeys}
          defaultKeys={DEFAULT_DAILY_KEYS}
          onColumnsChange={setVisibleKeys}
          buildFilter={() => buildFilter()}
          exportColumnPrefix={DAILY_EXPORT_PREFIX}
          onAsyncJob={(jobId, label) => tracker.track(jobId, label || '日报表异步导出')}
        />
      </div>
      {tracker.panel}

      <Table
        size="small"
        rowKey="idKey"
        loading={loading}
        dataSource={items}
        columns={tableCols}
        scroll={{ x: 1850 }}
        summary={summaryRow}
        pagination={{ current: page, pageSize, total, showSizeChanger: true, pageSizeOptions: [20, 50, 100, 200], onChange: (p, ps) => void load(p, ps) }}
      />

      <PersonDayDrawer target={detailTarget ? { ...detailTarget, mode: 'report' } : null} onClose={() => setDetailTarget(null)} />
    </div>
  );
}

export default function DailyReportPage() {
  return <AttendanceGuard><DailyReportContent /></AttendanceGuard>;
}
