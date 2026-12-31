import { useCallback, useEffect, useState } from 'react';
import { Button, Card, DatePicker, Input, Space, Switch, Table, Tag, Tooltip, message } from 'antd';
import { DownloadOutlined, ReloadOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { dataApi } from '@/services/attendanceData';
import { usePermission } from '@/hooks/usePermission';
import { AttendanceGuard, AttendancePageHeader, errText, useSelectedAccount } from './shared';
import { disabledByAccount } from './exceptionShared';
import {
  INOUT_HELP_TEXT,
  DealConfirmModal,
  DeptSelect,
  LongText,
  PersonDayDrawer,
  StatStrip,
  defaultRangeOf,
  rangeToStr,
  useDataMeta,
  useJobTracker,
  type Row,
} from './dataPageShared';

function InOutDataContent() {
  const perm = usePermission() as any;
  const canDeal = Boolean((perm.has || perm.can)?.('attendance:download:deal'));
  const selectedAccount = useSelectedAccount();
  const readOnly = Number(selectedAccount?.accountFlag ?? 0) !== 0;
  const { meta, departments } = useDataMeta();

  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [deptId, setDeptId] = useState<number | undefined>();
  const [keyword, setKeyword] = useState('');
  const [cardNo, setCardNo] = useState('');
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);
  const [flagGroup, setFlagGroup] = useState<string>('');

  const [applied, setApplied] = useState<Row>({});
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Row>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  const [dealOpen, setDealOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<{ personId: number; date: string } | null>(null);

  const tracker = useJobTracker({ scope: 'data' });

  const buildParams = useCallback((src: Row) => ({
    dateBgn: src.dateBgn, dateEnd: src.dateEnd,
    deptId: src.deptId, keyword: src.keyword || undefined, cardNo: src.cardNo || undefined,
    onlyIncomplete: src.onlyIncomplete ? true : undefined, flagGroup: src.flagGroup || undefined,
  }), []);

  const load = useCallback(async (p = 1, ps = pageSize, src = applied) => {
    setLoading(true);
    try {
      const res = await dataApi.inout(buildParams(src), p, ps);
      setItems(res.items || []);
      setTotal(res.total || 0);
      setSummary(res.summary || {});
      setPage(p);
      setPageSize(ps);
    } catch (e) { message.error(errText(e, '查询外进外出数据失败')); }
    finally { setLoading(false); }
  }, [applied, buildParams, pageSize]);

  useEffect(() => {
    if (!meta?.account || range) return;
    const r = defaultRangeOf(meta.account, 7);
    setRange(r);
    const init = rangeToStr(r);
    setApplied(init);
    void load(1, 20, init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.account]);

  const applyFilter = (extra: Row = {}) => {
    const next = { ...rangeToStr(range), deptId, keyword: keyword.trim() || undefined, cardNo: cardNo.trim() || undefined, onlyIncomplete, flagGroup, ...extra };
    setApplied(next);
    void load(1, pageSize, next);
  };

  const toggleIncomplete = (v: boolean) => {
    setOnlyIncomplete(v);
    if (!v && !flagGroup) applyFilter({ onlyIncomplete: false });
    else applyFilter({ onlyIncomplete: v });
  };


  return (
    <div>
      <AttendancePageHeader
        title="外进外出数据"
        description={'查询整理后生成的 KQ_InOutData，只读展示；单次可查 366 天（限当前账套区间），默认 7 天。\n外进刷卡时刻（Data_In）= 当日 Data_Flag=21（机号 ≥ KQ_OutIn，默认 61）的刷卡时刻串；外出刷卡时刻（Data_Out）= 当日 Data_Flag=22（机号 ≥ KQ_OutLeave，默认 31 且 < KQ_OutIn）的刷卡时刻串；多个时刻按升序以空格分隔。配对不完整指外进或外出次数为 0，如需修正请先在导入与整理页补数据再重新整理。'}
        extra={
          <Space wrap>
            <Button icon={<DownloadOutlined />} onClick={async () => {
              try {
                const res = await dataApi.inoutExport({ ...applied, onlyIncomplete: onlyIncomplete || undefined, flagGroup: flagGroup || undefined });
                if (res.jobId) { tracker.track(String(res.jobId), '外进外出数据导出'); message.success('已创建异步导出任务'); }
              } catch (e) { message.error(errText(e, '导出失败')); }
            }}>导出 CSV（异步）</Button>
            {canDeal && !readOnly ? <Button type="primary" icon={<SettingOutlined />} onClick={() => setDealOpen(true)}>重新整理（当前区间）</Button> : null}
          </Space>
        }
      />

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap size={8}>
          <DatePicker.RangePicker value={range} onChange={(v) => setRange(v && v[0] && v[1] ? [v[0], v[1]] : null)} disabledDate={disabledByAccount(meta?.account)} allowClear={false} />
          <DeptSelect departments={departments} value={deptId} onChange={setDeptId} />
          <Input placeholder="人员编号/姓名/卡号" style={{ width: 175 }} allowClear value={keyword} onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => applyFilter()} />
          <Input placeholder="卡号" style={{ width: 120 }} allowClear value={cardNo} onChange={(e) => setCardNo(e.target.value)} onPressEnter={() => applyFilter()} />
          <span>只看配对不完整：</span><Switch checked={onlyIncomplete} onChange={toggleIncomplete} />
          <Button type="primary" icon={<SearchOutlined />} onClick={() => applyFilter()}>查询</Button>
          <Button icon={<ReloadOutlined />} onClick={() => {
            const r = defaultRangeOf(meta?.account || {}, 7);
            setRange(r); setDeptId(undefined); setKeyword(''); setCardNo(''); setOnlyIncomplete(false); setFlagGroup('');
            const next = rangeToStr(r); setApplied(next); void load(1, pageSize, next);
          }}>重置</Button>
        </Space>
      </Card>

      <StatStrip
        onSelect={(key) => {
          if (key === 'total') { setOnlyIncomplete(false); setFlagGroup(''); applyFilter({ onlyIncomplete: false, flagGroup: '' }); }
          else if (key === 'incomplete') { setOnlyIncomplete(true); setFlagGroup(''); applyFilter({ onlyIncomplete: true, flagGroup: '' }); }
          else if (key === 'multiOut') { setFlagGroup(flagGroup === 'multiOut' ? '' : 'multiOut'); setOnlyIncomplete(false); applyFilter({ flagGroup: flagGroup === 'multiOut' ? '' : 'multiOut', onlyIncomplete: false }); }
          else if (key === 'in') { setFlagGroup('inOnly'); setOnlyIncomplete(false); applyFilter({ flagGroup: 'inOnly', onlyIncomplete: false }); }
          else if (key === 'out') { setFlagGroup('outOnly'); setOnlyIncomplete(false); applyFilter({ flagGroup: 'outOnly', onlyIncomplete: false }); }
        }}
        items={[
          { key: 'total', label: '记录总数', value: summary.total ?? total },
          { key: 'persons', label: '涉及人数（去重）', value: summary.persons ?? 0 },
          { key: 'multiOut', label: '多次外出人数', value: summary.multiOutPersons ?? 0, color: flagGroup === 'multiOut' ? '#1677ff' : undefined },
          { key: 'incomplete', label: '配对不完整（可点筛）', value: summary.incomplete ?? summary.incompleteRows ?? 0, color: Number(summary.incomplete) > 0 ? '#cf1322' : undefined },
          { key: 'in', label: '外进时刻总次数（点筛仅有外进）', value: summary.inTimes ?? 0 },
          { key: 'out', label: '外出时刻总次数（点筛仅有外出）', value: summary.outTimes ?? 0 },
        ]}
      />

      <Card size="small" title="外进外出明细（展开行查看当日全部原始刷卡）">
        <Table
          size="small"
          rowKey="idKey"
          loading={loading}
          dataSource={items}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (p, ps) => { void load(p, ps); } }}
          scroll={{ x: 1350 }}
          expandable={{
            expandedRowRender: (record) => (
              <ExpandedPunches personId={record.personId} date={record.brushDate} />
            ),
          }}
          columns={[
            { title: '部门', dataIndex: 'deptName', width: 125, ellipsis: true },
            { title: '人员', key: 'person', width: 150, render: (_: unknown, r: Row) => `${r.personNo || '—'} ${r.personName || ''}` },
            { title: '卡号', dataIndex: 'cardNo', width: 105 },
            { title: '日期', dataIndex: 'brushDate', width: 110 },
            { title: <Tooltip title={INOUT_HELP_TEXT}>外进刷卡时刻（Data_In）</Tooltip>, dataIndex: 'dataIn', width: 200, render: (v: string) => <LongText text={v} width={190} /> },
            { title: <Tooltip title={INOUT_HELP_TEXT}>外出刷卡时刻（Data_Out）</Tooltip>, dataIndex: 'dataOut', width: 200, render: (v: string) => <LongText text={v} width={190} /> },
            { title: '进/出次数', key: 'cnt', width: 100, align: 'center' as const, render: (_: unknown, r: Row) => `${r.inCount} / ${r.outCount}` },
            { title: '异常提示', key: 'hint', width: 125, render: (_: unknown, r: Row) => r.incomplete ? <Tag color="red">{r.pairHint || '不完整'}</Tag> : r.pairHint ? <Tag color="orange">{r.pairHint}</Tag> : <Tag color="green">正常</Tag> },
            {
              title: '操作',
              key: 'op',
              width: 130,
              fixed: 'right',
              render: (_: unknown, r: Row) => (
                <Button size="small" type="link" onClick={() => setDetailTarget({ personId: Number(r.personId), date: r.brushDate })}>当日刷卡详情</Button>
              ),
            },
          ]}
        />
      </Card>

      {tracker.panel}
      <PersonDayDrawer target={detailTarget ? { ...detailTarget, mode: 'data' } : null} onClose={() => setDetailTarget(null)} />
      <DealConfirmModal open={dealOpen} initialRange={range ? [range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD')] : undefined} onClose={() => setDealOpen(false)} onDone={() => void load(1)} />
    </div>
  );
}

function ExpandedPunches({ personId, date }: { personId?: number; date?: string }) {
  const [items, setItems] = useState<Row[] | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!personId || !date) return;
    let alive = true;
    setLoading(true);
    dataApi.rawByPerson({ personId: Number(personId), date: String(date) })
      .then((r) => { if (alive) setItems(r.items || []); })
      .catch(() => { if (alive) setItems([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [personId, date]);

  return (
    <div>
      <div style={{ marginBottom: 6, color: '#666' }}>该日原始刷卡记录（KQ_Download，含数据标志）：</div>
      {loading ? '加载中…' : (
        <div style={{ wordBreak: 'break-all', background: '#fff', padding: 6 }}>
          {(items || []).map((r) => `${r.brushTime || ''} ${r.flagText || ''}${r.dataFlag != null ? ` (${r.dataFlag})` : ''}`.trim()).filter(Boolean).join('　') || '无刷卡记录'}
        </div>
      )}
    </div>
  );
}

export default function InOutDataPage() {
  return <AttendanceGuard><InOutDataContent /></AttendanceGuard>;
}
