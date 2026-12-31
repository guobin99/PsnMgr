import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, DatePicker, Input, Select, Space, Table, Tag, Tooltip, message } from 'antd';
import { DownloadOutlined, EyeOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { dataApi } from '@/services/attendanceData';
import { AttendanceGuard, AttendancePageHeader, errText } from './shared';
import { disabledByAccount } from './exceptionShared';
import {
  FLAG_HELP_TEXT,
  DeptSelect,
  FlagLegend,
  FlagTag,
  LongText,
  PersonDayDrawer,
  StatStrip,
  defaultRangeOf,
  rangeToStr,
  useDataMeta,
  useJobTracker,
  useUrlQuery,
  type Row,
} from './dataPageShared';

function RawDataContent() {
  const navigate = useNavigate();
  const urlQuery = useUrlQuery();
  const { meta, departments } = useDataMeta();

  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(() => {
    const d1 = urlQuery.get('date');
    if (d1 && dayjs(d1).isValid()) { const d = dayjs(d1); return [d, d]; }
    return null;
  });
  const [deptId, setDeptId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const [cardNo, setCardNo] = useState('');
  const [mocNo, setMocNo] = useState<string | undefined>();
  const [flagGroup, setFlagGroup] = useState<string>('');
  const [dataFlags, setDataFlags] = useState<number[]>([]);

  const [applied, setApplied] = useState<Row>({});
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [listMeta, setListMeta] = useState<Row>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [detailTarget, setDetailTarget] = useState<{ personId: number; date: string } | null>(null);

  const tracker = useJobTracker({
    scope: 'data',
    onFinished: (j) => {
      if (j.hasFile) message.success('导出文件已生成，可在作业面板点击下载');
    },
  });

  const buildParams = useCallback((src: Row) => ({
    dateBgn: src.dateBgn, dateEnd: src.dateEnd,
    deptId: src.deptId, keyword: src.keyword || undefined, cardNo: src.cardNo || undefined,
    mocNo: src.mocNo, flagGroup: src.flagGroup || undefined, dataFlags: Array.isArray(src.dataFlags) && src.dataFlags.length ? src.dataFlags.join(',') : undefined,
  }), []);

  const load = useCallback(async (p = 1, ps = pageSize, src = applied) => {
    setLoading(true);
    try {
      const res = await dataApi.raw(buildParams(src), p, ps);
      setItems(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setListMeta(res.meta || {});
      setPage(p);
      setPageSize(ps);
    } catch (e) {
      message.error(errText(e, '查询原始刷卡数据失败'));
    } finally { setLoading(false); }
  }, [applied, buildParams, pageSize]);

  // 初次拿到账套区间后设置默认单日区间并查询
  useEffect(() => {
    if (!meta?.account || range) return;
    const initRange = defaultRangeOf(meta.account, 1);
    setRange(initRange);
    const init = rangeToStr(initRange);
    setApplied(init);
    void load(1, 20, init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.account]);

  const applyFilter = (extra: Row = {}) => {
    const next: Row = { ...rangeToStr(range), deptId, keyword: keyword.trim() || undefined, cardNo: cardNo.trim() || undefined, mocNo, flagGroup, dataFlags, ...extra };
    setApplied(next);
    void load(1, pageSize, next);
  };

  const doExport = async () => {
    try {
      const res = await dataApi.rawExport({ ...applied, flagGroup: applied.flagGroup || undefined, dataFlags: applied.dataFlags });
      if (res.jobId) {
        tracker.track(String(res.jobId), '原始刷卡数据导出');
        message.success('已创建异步导出任务，完成后请在下方作业面板下载 CSV');
      }
    } catch (e) { message.error(errText(e, '创建导出任务失败')); }
  };

  return (
    <div>
      <AttendancePageHeader
        title="原始刷卡数据"
        description={'查询 KQ_Download 原始导入记录（服务端采集与文件导入均落此表），只读展示；单次可查 366 天（限当前账套区间），默认单日。\n数据标志表示记录类别：0 未识别（待整理）、10–19 刷卡、21 外进、22 外出；经“数据整理”按机号阈值自动识别后生成刷卡串与外进外出串，点汇总数字可快速按类型筛选。'}
        extra={<Space><Button onClick={() => navigate('/attendance/download')}>去导入与整理</Button><Button icon={<DownloadOutlined />} onClick={() => void doExport()}>导出 CSV（异步）</Button></Space>}
      />

      {listMeta.readOnly ? <div style={{ marginBottom: 8 }}><Tag color="orange">历史账套只读</Tag><span style={{ fontSize: 12, color: '#666' }}>{listMeta.hint}</span></div> : null}

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap size={8}>
          <DatePicker.RangePicker value={range} onChange={(v) => setRange(v && v[0] && v[1] ? [v[0], v[1]] : null)} disabledDate={disabledByAccount(meta?.account)} allowClear={false} placeholder={['开始日期', '结束日期']} />
          <DeptSelect departments={departments} value={deptId} onChange={setDeptId} />
          <Input placeholder="人员编号/姓名" style={{ width: 150 }} allowClear value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => applyFilter()} />
          <Input placeholder="卡号" style={{ width: 120 }} allowClear value={cardNo} onChange={(e) => setCardNo(e.target.value)} onPressEnter={() => applyFilter()} />
          <Tooltip title="直接输入考勤机机号精确查询；多个机号可用逗号或空格分隔，无需下拉选择">
            <Input placeholder="考勤机机号" style={{ width: 135 }} allowClear value={mocNo} onChange={(e) => setMocNo(e.target.value.trim() || undefined)} onPressEnter={() => applyFilter()} />
          </Tooltip>
          <Select allowClear placeholder="数据类别" style={{ width: 135 }} value={flagGroup || undefined} onChange={(v) => { setFlagGroup(v || ''); setDataFlags([]); }} options={[
            { value: 'brush', label: '刷卡（10–19）' },
            { value: 'in', label: '外进（21）' },
            { value: 'out', label: '外出（22）' },
            { value: 'unidentified', label: '未识别（<10）' },
            { value: 'unmatched', label: '未匹配人员记录' },
            { value: 'other', label: '其他' },
          ]} />
          <Button type="primary" icon={<SearchOutlined />} onClick={() => applyFilter()}>查询</Button>
          <Button icon={<ReloadOutlined />} onClick={() => {
            const r = defaultRangeOf(meta?.account || {}, 1);
            setRange(r); setDeptId(undefined); setKeyword(''); setCardNo(''); setMocNo(undefined); setFlagGroup(''); setDataFlags([]);
            const next = { ...rangeToStr(r) };
            setApplied(next); void load(1, pageSize, next);
          }}>重置</Button>
        </Space>
      </Card>

      <StatStrip
        activeKey={flagGroup || ''}
        onSelect={(k) => {
          const g = k === 'total' ? '' : k;
          setFlagGroup(g); setDataFlags([]);
          applyFilter({ flagGroup: g, dataFlags: [] });
        }}
        items={[
          { key: 'total', label: '记录总数', value: summary.total ?? total },
          { key: 'brush', label: '刷卡记录（10–19）', value: summary.brush ?? 0, color: '#1677ff' },
          { key: 'in', label: '外进（21）', value: summary.inCount ?? 0, color: '#3f8600' },
          { key: 'out', label: '外出（22）', value: summary.outCount ?? 0, color: '#d46b08' },
          { key: 'unidentified', label: '未识别（<10）', value: summary.unidentified ?? summary.unidentifiedCount ?? 0 },
          { key: 'unmatched', label: '未匹配人员记录', value: summary.unmatchedCount ?? summary.unmatched ?? 0, color: '#cf1322' },
        ]}
      />

      <Card size="small" title="原始刷卡明细" extra={<FlagLegend />}>
        <Table
          size="small"
          rowKey="idKey"
          loading={loading}
          dataSource={items}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (p, ps) => { setPage(p); setPageSize(ps); void load(p, ps); } }}
          scroll={{ x: 1200 }}
          columns={[
            { title: '卡号', dataIndex: 'cardNo', width: 105, fixed: 'left' },
            { title: '人员编号', dataIndex: 'personNo', width: 95, render: (v: string) => v || '—' },
            { title: '姓名', dataIndex: 'personName', width: 95, render: (v: string, r: Row) => v || (r.matched ? '—' : <Tooltip title="卡号未匹配到有效人员，整理时不会拼入其时刻串"><Tag color="orange">未匹配</Tag></Tooltip>) },
            { title: '部门', dataIndex: 'deptName', width: 130, ellipsis: true },
            { title: '日期', dataIndex: 'brushDate', width: 108 },
            { title: '时间', dataIndex: 'brushTime', width: 85 },
            { title: '机号 / 机名', key: 'moc', width: 165, render: (_: unknown, r: Row) => `${r.mocNo || '—'}${r.mocName ? ` ${r.mocName}` : ''}` },
            { title: <Tooltip title={FLAG_HELP_TEXT}>数据标志</Tooltip>, key: 'flag', width: 140, render: (_: unknown, r: Row) => <FlagTag value={r.dataFlag} text={r.flagText} /> },
            { title: '来源', dataIndex: 'source', width: 95, render: (v: string, r: Row) => <Tooltip title={r.fileName || ''}>{v}</Tooltip> },
            { title: '备注', dataIndex: 'fileName', width: 150, render: (v: string) => <LongText text={v} width={140} /> },
            {
              title: '操作',
              key: 'op',
              width: 210,
              fixed: 'right',
              render: (_: unknown, r: Row) => (
                <Space size={4} wrap>
                  <Button size="small" type="link" icon={<EyeOutlined />} disabled={!r.personId} onClick={() => setDetailTarget({ personId: Number(r.personId), date: r.brushDate })}>当日刷卡</Button>
                  <Button size="small" type="link" disabled={!r.personId} onClick={() => navigate(`/attendance/daily?personId=${r.personId}&date=${r.brushDate}`)}>去每日考勤</Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {tracker.panel}
      <PersonDayDrawer target={detailTarget ? { ...detailTarget, mode: 'data' } : null} onClose={() => setDetailTarget(null)} />
    </div>
  );
}

export default function RawDataPage() {
  return <AttendanceGuard><RawDataContent /></AttendanceGuard>;
}
