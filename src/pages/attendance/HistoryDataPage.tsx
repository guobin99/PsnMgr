import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Card, DatePicker, Empty, Input, Select, Space, Table, Tag, message } from 'antd';
import { BarChartOutlined, DownloadOutlined, ReloadOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { dataApi } from '@/services/attendanceData';
import { setKqAccount } from '@/services/attendance';
import { AttendanceGuard, AttendancePageHeader, errText, useSelectedAccount } from './shared';
import {
  DeptSelect,
  PersonDayDrawer,
  defaultRangeOf,
  rangeToStr,
  useDataMeta,
  useJobTracker,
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

function HistoryContent() {
  const navigate = useNavigate();
  const globalAccount = useSelectedAccount();
  const { departments } = useDataMeta();

  const [histAccounts, setHistAccounts] = useState<Row[]>([]);
  const [histCode, setHistCode] = useState<string>('');
  const [accLoading, setAccLoading] = useState(true);

  const currentHist = useMemo(() => histAccounts.find((a) => String(a.accountCode) === histCode) || null, [histAccounts, histCode]);

  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [deptId, setDeptId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const [exceptionType, setExceptionType] = useState<string>('');

  const [applied, setApplied] = useState<Row>({});
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [listMeta, setListMeta] = useState<Row>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [detailTarget, setDetailTarget] = useState<{ personId: number; date: string } | null>(null);
  const { visibleKeys, setVisibleKeys } = useColumnConfig('historyDaily', ALL_DAILY_METRIC_COLS, DEFAULT_DAILY_KEYS);
  const [colOpen, setColOpen] = useState(false);

  const tracker = useJobTracker({ scope: 'data' });

  const load = useCallback(async (p = 1, ps = pageSize, src = applied, code = histCode) => {
    if (!code) return;
    setLoading(true);
    try {
      const params: Row = {
        dateBgn: src.dateBgn, dateEnd: src.dateEnd, deptId: src.deptId,
        keyword: src.keyword || undefined, exceptionType: src.exceptionType || undefined,
      };
      const res = await dataApi.historyDaily(params, code, p, ps);
      setItems(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setListMeta(res.meta || {});
      setPage(p);
      setPageSize(ps);
    } catch (e) { message.error(errText(e, '查询历史考勤失败')); }
    finally { setLoading(false); }
  }, [applied, histCode, pageSize]);

  useEffect(() => {
    let alive = true;
    dataApi.historyAccounts()
      .then((res) => {
        if (!alive) return;
        const list: Row[] = res.items || [];
        setHistAccounts(list);
        setAccLoading(false);
        const def = globalAccount && Number(globalAccount.accountFlag) !== 0
          ? list.find((a) => a.accountCode === globalAccount.accountCode) || list[0]
          : list[0];
        if (def) {
          const code = String(def.accountCode);
          setHistCode(code);
          const b = def.dateBgn && dayjs(def.dateBgn).isValid() ? dayjs(def.dateBgn) : null;
          const e = def.dateEnd && dayjs(def.dateEnd).isValid() ? dayjs(def.dateEnd) : null;
          let end = e || dayjs();
          if (b && end.isBefore(b)) end = b;
          let start = end.subtract(6, 'day');
          if (b && start.isBefore(b)) start = b;
          const r: [Dayjs, Dayjs] = [start, end];
          setRange(r);
          const init = { ...rangeToStr(r) };
          setApplied(init);
          void load(1, 20, init, code);
        }
      })
      .catch((e) => { if (alive) { message.error(errText(e, '加载历史账套失败')); setAccLoading(false); } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onChangeHistAccount = (code: string) => {
    const acc = histAccounts.find((a) => String(a.accountCode) === code);
    setHistCode(code);
    if (!acc) return;
    const b = dayjs(acc.dateBgn);
    const e = acc.dateEnd && dayjs(acc.dateEnd).isValid() ? dayjs(acc.dateEnd) : b;
    let end = dayjs(); if (end.isAfter(e)) end = e;
    let start = end.subtract(6, 'day'); if (start.isBefore(b)) start = b;
    const r: [Dayjs, Dayjs] = [start, end];
    setRange(r);
    const next = { ...rangeToStr(r) };
    setApplied(next);
    setPage(1);
    void load(1, pageSize, next, code);
  };

  const applyFilter = (extra: Row = {}) => {
    const next = { ...rangeToStr(range), deptId, keyword: keyword.trim() || undefined, exceptionType, ...extra };
    setApplied(next);
    void load(1, pageSize, next, histCode);
  };

  const disabledDate = (d: Dayjs): boolean => {
    if (!currentHist || !d) return false;
    if (currentHist.dateBgn && d.isBefore(dayjs(currentHist.dateBgn), 'day')) return true;
    if (currentHist.dateEnd && d.isAfter(dayjs(currentHist.dateEnd), 'day')) return true;
    return false;
  };

  return (
    <div>
      <AttendancePageHeader
        title="历史考勤"
        description={'查询已结转账套在历史表 KQ_DailyHistory 中的日报快照。历史账套一律只读：本页不提供重算、整理或任何修改入口。\n可通过下方账套选择器只切换本页查看的历史账套（不影响全局账套，但跳转统计报表时可同步切换全局账套）。'}
        extra={
          <Space wrap>
            <Button icon={<SettingOutlined />} onClick={() => setColOpen(true)}>列配置</Button>
            <Button icon={<DownloadOutlined />} disabled={!histCode} onClick={async () => {
              try {
                const params = { ...rangeToStr(range), deptId, keyword: keyword || undefined, exceptionType: exceptionType || undefined };
                const res = await dataApi.historyExport(params, histCode);
                if (res.jobId) { tracker.track(String(res.jobId), `历史考勤导出（${histCode}）`); message.success('已创建历史考勤导出任务'); }
              } catch (e) { message.error(errText(e, '历史导出失败')); }
            }}>导出 CSV（异步）</Button>
            <Button icon={<BarChartOutlined />} disabled={!histCode} onClick={() => { if (histCode) setKqAccount(histCode); navigate('/attendance/report/month'); }}>查看该账套月报汇总</Button>
            <Button disabled={!histCode} onClick={() => { if (histCode) setKqAccount(histCode); navigate('/attendance/report/daily'); }}>查看该账套日报表</Button>
          </Space>
        }
      />

      <Alert style={{ marginBottom: 12 }} type="info" showIcon message="历史账套为只读快照" description={`全局当前账套：${globalAccount?.accountCode || '—'}（${globalAccount?.flagText || '—'}）。本页正在查询的历史账套由下方选择器决定，请求头独立携带对应 X-KQ-Account。`} />

      <Card size="small" title="选择历史账套（仅列 Account_Flag=1/2 的已结转账套）" style={{ marginBottom: 12 }} loading={accLoading}>
        {histAccounts.length === 0 && !accLoading ? (
          <Empty description="当前系统尚无已结转的历史账套，请先在“基础设置-账套管理”执行账套结转" />
        ) : (
          <Space wrap size={16} align="center">
            <Select style={{ width: 420 }} value={histCode || undefined} onChange={onChangeHistAccount} options={histAccounts.map((a) => ({
              value: String(a.accountCode),
              label: `${a.accountCode} ${a.accountName}（${a.dateBgn} ~ ${a.dateEnd || '—'}）`,
            }))} />
            <Tag color="red">只读</Tag>
            <span style={{ fontSize: 13 }}>
              结转区间：<b>{currentHist?.dateBgn || '—'}</b> 至 <b>{currentHist?.dateEnd || '—'}</b>
            </span>
            <span style={{ fontSize: 13, color: '#666' }}>
              数据源表：{listMeta.tableName || 'KQ_DailyHistory'}；汇总：应出勤 {summary.mustWork ?? 0} / 实出勤 {summary.factWork ?? 0} / 缺勤 {summary.absentWork ?? 0}
            </span>
          </Space>
        )}
      </Card>

      {histAccounts.length > 0 ? (
        <>
          <Card size="small" style={{ marginBottom: 12 }}>
            <Space wrap size={8}>
              <DatePicker.RangePicker value={range} disabledDate={disabledDate} onChange={(v) => setRange(v && v[0] && v[1] ? [v[0], v[1]] : null)} allowClear={false} />
              <DeptSelect departments={departments} value={deptId} onChange={setDeptId} />
              <Select allowClear placeholder="异常类型（可选）" style={{ width: 160 }} value={exceptionType || undefined} onChange={(v) => setExceptionType(v || '')} options={[
                { value: 'any', label: '全部异常' },
                { value: 'late', label: '迟到' },
                { value: 'early', label: '早退' },
                { value: 'absent', label: '缺勤' },
                { value: 'leave', label: '请假' },
                { value: 'overtime', label: '加班' },
                { value: 'forget', label: '漏刷/无刷卡' },
              ]} />
              <Input placeholder="人员编号/姓名/卡号" style={{ width: 170 }} allowClear value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => applyFilter()} />
              <Button type="primary" icon={<SearchOutlined />} onClick={() => applyFilter()}>查询</Button>
              <Button icon={<ReloadOutlined />} onClick={() => {
                if (!currentHist) return;
                const r = defaultRangeOf(currentHist, 7);
                setRange(r); setDeptId(undefined); setKeyword(''); setExceptionType('');
                const next = rangeToStr(r); setApplied(next); void load(1, pageSize, next, histCode);
              }}>重置</Button>
            </Space>
          </Card>

          <Card size="small" title={`历史考勤明细（${histCode}，共 ${total} 行）`}>
            <Table
              size="small"
              rowKey={(r: Row) => `${r.personId}-${r.worktimeDate}-${r.idKey || 0}`}
              loading={loading}
              dataSource={items}
              pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (p, ps) => void load(p, ps, applied, histCode) }}
              scroll={{ x: 1850 }}
              expandable={{
                expandedRowRender: (r: Row) => (
                  <div style={{ fontSize: 12 }}>
                    <div style={{ marginBottom: 4 }}><b>班次时间（Class_Data）：</b>{r.classData || '（无）'}</div>
                    <div style={{ marginBottom: 4 }}><b>历史刷卡串（Brush_Data）：</b>{r.brushData || '（无）'}</div>
                    <div style={{ marginBottom: 6, color: '#666' }}>
                      全部段：[1] {r.sect1InFact || '—'}/{r.sect1OutFact || '—'}　[2] {r.sect2InFact || '—'}/{r.sect2OutFact || '—'}　[3] {r.sect3InFact || '—'}/{r.sect3OutFact || '—'}　[4] {r.sect4InFact || '—'}/{r.sect4OutFact || '—'}　[5] {r.sect5InFact || '—'}/{r.sect5OutFact || '—'}
                      {r.leaveData ? `　请假串：${r.leaveData}` : ''}{r.reason ? `　备注：${r.reason}` : ''}
                    </div>
                    <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setDetailTarget({ personId: Number(r.personId), date: r.worktimeDate })}>查看该日历史日报与原始刷卡记录</Button>
                  </div>
                ),
              }}
              columns={[...buildDailyBaseColumns(), ...buildDailyMetricColumns(visibleKeys)]}
            />
          </Card>
          {tracker.panel}
        </>
      ) : null}

      <ColumnConfigModal open={colOpen} onClose={() => setColOpen(false)} allCols={ALL_DAILY_METRIC_COLS} visibleKeys={visibleKeys} defaultKeys={DEFAULT_DAILY_KEYS} onApply={setVisibleKeys} />
      <PersonDayDrawer target={detailTarget ? { ...detailTarget, mode: 'history', accountCode: histCode } : null} onClose={() => setDetailTarget(null)} />
    </div>
  );
}

export default function HistoryDataPage() {
  return <AttendanceGuard><HistoryContent /></AttendanceGuard>;
}
