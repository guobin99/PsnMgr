import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Input,
  Modal,
  Row as AntRow,
  Space,
  Table,
  Tabs,
  Tooltip,
  Typography,
  Tag,
  Upload,
  message,
} from 'antd';
import { CloudUploadOutlined, FileSearchOutlined, ReloadOutlined, SettingOutlined } from '@ant-design/icons';
import type { UploadFile } from 'antd/es/upload/interface';
import dayjs, { type Dayjs } from 'dayjs';
import { dataApi, type BizError } from '@/services/attendanceData';
import { usePermission } from '@/hooks/usePermission';
import { AttendanceGuard, AttendancePageHeader, errText, useSelectedAccount } from './shared';
import {
  DealConfirmModal,
  FlagLegend,
  JobStatusTag,
  rangeToStr,
  useJobTracker,
  type Row,
} from './dataPageShared';
import { PersonSelect } from './exceptionShared';
import ImportFormatPanel from './ImportFormatPanel';
import { normalizeImportFormat, validateImportFormat, type KqImportFormatConfig } from '@/utils/importFormat';

function DownloadImportContent() {
  const navigate = useNavigate();
  const selectedAccount = useSelectedAccount();
  const readOnly = Number(selectedAccount?.accountFlag ?? 0) !== 0;
  const perm = usePermission() as any;
  const canDo = (code: string) => Boolean((perm.has || perm.can)?.(code));
  const canImport = canDo('attendance:download:import');
  const canDeal = canDo('attendance:download:deal');

  const [serviceStatus, setServiceStatus] = useState<Row | null>(null);
  const [svcLoading, setSvcLoading] = useState(false);
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [textContent, setTextContent] = useState('');
  const [preview, setPreview] = useState<Row | null>(null);
  const [pvLoading, setPvLoading] = useState(false);
  const [impLoading, setImpLoading] = useState(false);
  const [lastImportRange, setLastImportRange] = useState<[string, string] | undefined>(undefined);
  const [fmt, setFmt] = useState<KqImportFormatConfig>(() => normalizeImportFormat());
  const [previewFmtKey, setPreviewFmtKey] = useState<string | null>(null);

  const [dealOpen, setDealOpen] = useState(false);
  const [dealInitRange, setDealInitRange] = useState<[string, string] | undefined>(undefined);

  const [jobs, setJobs] = useState<Row[]>([]);
  const [jobsTotal, setJobsTotal] = useState(0);
  const [jobsPage, setJobsPage] = useState(1);
  const [jobsLoading, setJobsLoading] = useState(false);

  const [recRange, setRecRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [recKeyword, setRecKeyword] = useState('');
  const [recPersonIds, setRecPersonIds] = useState<number[]>([]);
  const [metaPersons, setMetaPersons] = useState<Row[]>([]);
  const [metaDepts, setMetaDepts] = useState<Row[]>([]);
  const [records, setRecords] = useState<Row[]>([]);
  const [recTotal, setRecTotal] = useState(0);
  const [recPage, setRecPage] = useState(1);
  const [recLoading, setRecLoading] = useState(false);

  const tracker = useJobTracker({
    scope: 'data',
    onFinished: (job) => {
      loadJobs(jobsPage);
      if (String(job.mode || '') === 'file' || String(job.modeText || '') === '文件导入' || String(job.jobType || '') === '') {
        if (job.mode === 'file' || (job.rowInserted !== undefined && job.mode !== 'deal')) {
          const bgn = job.dateBgn || lastImportRange?.[0];
          const end = job.dateEnd || lastImportRange?.[1];
          Modal.confirm({
            title: '文件导入已完成（本次未自动整理）',
            content: `本次入库 ${job.rowInserted ?? 0} 行，重复跳过 ${job.rowDup ?? 0} 行，格式错误 ${job.rowBad ?? 0} 行。整理将重建 ${bgn || '相应日期'} 至 ${end || ''} 的刷卡串与外进外出串（按日整体覆盖），是否立即去整理？`,
            okText: '去整理',
            cancelText: '稍后手动整理',
            onOk: () => {
              setDealInitRange(bgn && end ? [bgn, end] : undefined);
              setDealOpen(true);
            },
          });
        }
      }
      loadServiceStatus();
    },
  });

  const loadServiceStatus = useCallback(async () => {
    setSvcLoading(true);
    try { setServiceStatus(await dataApi.serviceStatus()); }
    catch (e) { message.error(errText(e, '加载服务端状态失败')); }
    finally { setSvcLoading(false); }
  }, []);

  const loadJobs = useCallback(async (page = 1) => {
    setJobsLoading(true);
    try {
      const res = await dataApi.downloadJobs(undefined, page, 20);
      setJobs(res.items || []);
      setJobsTotal(res.total || 0);
      setJobsPage(page);
    } catch (e) { message.error(errText(e, '加载导入作业失败')); }
    finally { setJobsLoading(false); }
  }, []);

  const loadRecords = useCallback(async (page = 1, range = recRange, kw = recKeyword, pids = recPersonIds) => {
    setRecLoading(true);
    try {
      const r = rangeToStr(range);
      const res = await dataApi.downloadRecords({ ...r, keyword: kw || undefined, personIds: pids.length ? pids : undefined }, page, 20);
      setRecords(res.items || []);
      setRecTotal(res.total || 0);
      setRecPage(page);
    } catch (e) { message.error(errText(e, '查询下载记录失败')); }
    finally { setRecLoading(false); }
  }, [recRange, recKeyword, recPersonIds]);

  useEffect(() => {
    void loadServiceStatus();
    void loadJobs(1);
    dataApi.meta().then((m) => {
      setMetaPersons(m.persons || []);
      setMetaDepts(m.departments || []);
      const acc = m.account || {};
      const today = dayjs();
      const b = acc.dateBgn && dayjs(acc.dateBgn).isValid() ? dayjs(acc.dateBgn) : today;
      const e = acc.dateEnd && dayjs(acc.dateEnd).isValid() ? dayjs(acc.dateEnd) : today;
      const end = today.isBefore(b) ? b : today.isAfter(e) ? e : today;
      setRecRange([end, end]);
      void loadRecords(1, [end, end], '', []);
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentFile = useMemo<File | null>(() => {
    const f = fileList[0];
    return f && f.originFileObj ? (f.originFileObj as File) : (f as unknown as File) || null;
  }, [fileList]);

  const doPreview = async () => {
    if (!currentFile && !textContent.trim()) { message.warning('请先选择 CSV/TXT 文件或粘贴导入内容'); return; }
    const norm = normalizeImportFormat(fmt);
    const verr = validateImportFormat(norm);
    if (verr) { message.warning(verr); return; }
    setPvLoading(true);
    try {
      const pv = await dataApi.importPreview(currentFile, textContent, norm as unknown as Row);
      setPreview(pv);
      setPreviewFmtKey(JSON.stringify(norm));
      if (pv.minDate && pv.maxDate) setLastImportRange([pv.minDate, pv.maxDate]);
    } catch (e) {
      const be = e as BizError;
      setPreview(be.data?.errors ? { ...(be.data || {}), previewFailed: true } : null);
      setPreviewFmtKey(null);
      message.error(errText(e, '文件解析预览失败'));
    } finally { setPvLoading(false); }
  };

  const fmtKeyNow = JSON.stringify(normalizeImportFormat(fmt));
  const previewStale = Boolean(preview && !preview.previewFailed && previewFmtKey !== fmtKeyNow);

  const doImport = async () => {
    if (!currentFile && !textContent.trim()) { message.warning('请先选择文件或粘贴内容'); return; }
    const norm = normalizeImportFormat(fmt);
    if (previewFmtKey !== JSON.stringify(norm)) { message.warning('文件格式已修改，请重新点击「解析预览」后再正式导入'); return; }
    setImpLoading(true);
    try {
      const res = await dataApi.importRun(currentFile, textContent, norm as unknown as Row);
      if (res.jobId) {
        tracker.track(String(res.jobId), `文件导入 ${res.sourceFile || ''}`);
        message.success('导入作业已提交，后台入库中（完成后将询问是否整理，不会自动整理）');
        setPreview(null);
        setFileList([]);
      }
      void loadJobs(1);
    } catch (e) {
      message.error(errText(e, '导入提交失败'));
    } finally { setImpLoading(false); }
  };

  const exportErrorsCsv = (errs: Row[]) => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = ['行号,卡号,日期,时刻,机号,原因,原始行', ...errs.map((x) => [x.lineNo ?? '', x.cardNo ?? '', x.brushDate ?? '', x.brushTime ?? '', x.mocNo ?? '', esc(x.message || x.reason || x.error || ''), esc(x.raw ?? '')].join(','))];
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = '导入校验错误明细.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const st = serviceStatus;
  const serverImport = st?.serverImport || {};
  const service = st?.service || {};
  const lastDeal = st?.lastDeal;

  return (
    <div>
      <AttendancePageHeader
        title="考勤数据导入与整理"
        description={'考勤机数据采集由 5501 ConsumeAndSvr 服务端自动完成并写入 KQ_Download；本页提供文件补数导入与按日整理（识别 Data_Flag、重建刷卡串与外进外出串）。\n导入完成后不会自动整理，避免半天数据覆盖整天刷卡串；账套采集结果以服务端回执为准。'}
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={svcLoading} onClick={() => { void loadServiceStatus(); void loadJobs(1); }}>刷新状态</Button>
            <Button onClick={() => navigate('/attendance/raw')}>原始刷卡数据</Button>
            <Button onClick={() => navigate('/attendance/biometric')}>生物识别考勤机</Button>
          </Space>
        }
      />

      {readOnly ? <Alert style={{ marginBottom: 12 }} type="info" showIcon message={`当前账套 ${selectedAccount?.accountCode}（${selectedAccount?.flagText}）为只读历史账套，文件导入与整理按钮已禁用。`} /> : null}
      {!readOnly && (!canImport || !canDeal) ? <Alert style={{ marginBottom: 12 }} type="info" showIcon message="当前账号缺少部分导入/整理操作权限，未授权按钮已隐藏。" /> : null}

      {serverImport.stale24h ? (
        <Alert
          style={{ marginBottom: 12 }}
          type="warning"
          showIcon
          message="最近 24 小时服务端无新考勤导入"
          description={`${serverImport.warning || ''}；服务端最近导入时间：${serverImport.lastBrushDateTime || '无'}。可用下方“文件导入”补历史数据。`}
        />
      ) : null}

      <Card size="small" title="服务端采集与整理状态（只读回执）" style={{ marginBottom: 12 }} extra={<span style={{ fontSize: 12, color: '#888' }}>服务地址：{service.address || '未配置'}（{service.source || '默认'}）</span>}>
        <Descriptions size="small" column={4}>
          <Descriptions.Item label="通讯服务状态"><Tag color={service.available ? 'green' : 'red'}>{service.available ? '端口可达' : '不可用/未探测'}</Tag>{!service.available && service.message ? <span style={{ fontSize: 12, color: '#999' }}>（{service.message}）</span> : null}</Descriptions.Item>
          <Descriptions.Item label="服务端最近导入">{serverImport.lastBrushDateTime || '—'}</Descriptions.Item>
          <Descriptions.Item label="近 24h 导入行数">{serverImport.rows24h ?? 0} / 累计 {serverImport.totalRows ?? 0} 行</Descriptions.Item>
          <Descriptions.Item label="库内最新记录日期">{st?.lastRawDate || '—'}</Descriptions.Item>
          <Descriptions.Item label="最近整理时间">{lastDeal?.finishTime || '—'}</Descriptions.Item>
          <Descriptions.Item label="整理操作人">{lastDeal?.operator || '—'}</Descriptions.Item>
          <Descriptions.Item label="最近整理区间">{lastDeal ? `${lastDeal.dateBgn} ~ ${lastDeal.dateEnd}` : '—'}</Descriptions.Item>
          <Descriptions.Item label="最近整理结果">{lastDeal ? `写入 ${lastDeal.writtenRows} / 删除 ${lastDeal.deletedRows}` : '—'}</Descriptions.Item>
        </Descriptions>
      </Card>

      <AntRow gutter={12} style={{ marginBottom: 12 }}>
        {canImport ? (
          <Col xs={24} lg={14}>
            <Card size="small" title="① 文件导入（CSV / TXT，支持自定义格式与补历史数据）" style={{ height: '100%' }}>
              <Space direction="vertical" style={{ width: '100%' }} size={10}>
                <ImportFormatPanel
                  value={fmt}
                  onChange={(next) => { setFmt(next); }}
                  onFillSample={(text) => { setTextContent(text); setPreview(null); setPreviewFmtKey(null); }}
                  disabled={readOnly}
                  persons={metaPersons}
                  sampleDate={(() => { const s = String((selectedAccount as Row)?.dateBgn || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined; })()}
                />
                <Upload.Dragger
                  maxCount={1}
                  accept=".csv,.txt,.CSV,.TXT"
                  fileList={fileList}
                  disabled={readOnly}
                  beforeUpload={() => false}
                  onChange={({ fileList: fl }) => { setFileList(fl.slice(-1)); setPreview(null); setPreviewFmtKey(null); }}
                >
                  <p style={{ margin: '8px 0' }}><CloudUploadOutlined style={{ fontSize: 28, color: '#1677ff' }} /></p>
                  <p>点击或拖拽文件到此处（默认：卡号/工号、日期、时间、机号；或选上方自定义格式）</p>
                </Upload.Dragger>
                <Input.TextArea rows={3} placeholder="或直接粘贴文本内容（自定义格式时可点击上方「填入示例行」查看样例）" value={textContent} onChange={(e) => { setTextContent(e.target.value); setPreview(null); setPreviewFmtKey(null); }} disabled={readOnly} />
                <Space wrap>
                  <Button icon={<FileSearchOutlined />} loading={pvLoading} disabled={readOnly || (!currentFile && !textContent.trim()) || Boolean(validateImportFormat(fmt))} onClick={() => void doPreview()}>解析预览</Button>
                  <Tooltip title={previewStale ? '文件格式在预览后已修改，请重新解析预览' : undefined}>
                    <Button type="primary" icon={<CloudUploadOutlined />} loading={impLoading} disabled={readOnly || !preview || Number(preview.validCount || 0) === 0 || previewStale} onClick={() => void doImport()}>
                      正式导入{preview ? `（${preview.validCount} 行有效）` : ''}
                    </Button>
                  </Tooltip>
                  {previewStale ? <Tag color="orange">格式已改动，请重新预览</Tag> : null}
                </Space>

                {preview ? (
                  <div style={{ borderTop: '1px dashed #e8e8e8', paddingTop: 8 }}>
                    <Space wrap style={{ marginBottom: 8 }}>
                      <Tag color={preview.previewFailed ? 'red' : 'blue'}>{preview.previewFailed ? '校验失败' : '预览通过'}</Tag>
                      <span>总行数 {preview.totalLines ?? '—'}，有效 <b>{preview.validCount ?? 0}</b>，错误 <b style={{ color: Number(preview.badCount || preview.rowBad) > 0 ? '#cf1322' : undefined }}>{preview.badCount ?? preview.rowBad ?? 0}</b>，文件内重复 {preview.dupInFile ?? 0}</span>
                      {preview.minDate ? <span>日期：{preview.minDate} ~ {preview.maxDate}</span> : null}
                      {preview.formatSummary ? <Tag color="geekblue">{preview.formatSummary}</Tag> : null}
                      {Array.isArray(preview.errors) && preview.errors.length ? <Button size="small" type="link" onClick={() => exportErrorsCsv(preview.errors)}>下载错误明细</Button> : null}
                    </Space>
                    {Array.isArray(preview.firstRows) && preview.firstRows.length ? (
                      <Table
                        size="small"
                        rowKey={(r: Row, i?: number) => String(r.lineNo || i)}
                        dataSource={preview.firstRows}
                        pagination={false}
                        scroll={{ x: 760 }}
                        columns={[
                          { title: '行号', dataIndex: 'lineNo', width: 60 },
                          { title: '卡号', dataIndex: 'cardNo', width: 105 },
                          { title: '日期', dataIndex: 'brushDate', width: 105 },
                          { title: '时间', dataIndex: 'brushTime', width: 80 },
                          { title: '机号', dataIndex: 'mocNo', width: 70 },
                          { title: 'Data_Flag', dataIndex: 'dataFlag', width: 85 },
                          { title: '原始行', dataIndex: 'raw', width: 230, ellipsis: true, render: (v: string) => <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span> },
                        ]}
                      />
                    ) : null}
                    {Array.isArray(preview.errors) && preview.errors.length ? (
                      <Alert
                        style={{ marginTop: 8 }}
                        type="warning"
                        showIcon
                        message={`部分行校验未通过（前 ${Math.min(preview.errors.length, 5)} 条）：`}
                        description={preview.errors.slice(0, 5).map((x: Row, i: number) => <div key={i}>{x.lineNo ? `第${x.lineNo}行：` : ''}{x.message || x.reason || JSON.stringify(x)}</div>)}
                      />
                    ) : null}
                  </div>
                ) : null}
              </Space>
            </Card>
          </Col>
        ) : null}

        {canDeal ? (
          <Col xs={24} lg={canImport ? 10 : 24}>
            <Card size="small" title="② 数据整理（识别 Data_Flag → 重建 KQ_BrushCard / KQ_InOutData）" style={{ height: '100%' }}>
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <Alert type="info" showIcon message="整理顺序不可颠倒：先按机号阈值把未识别记录归类为 21 外进 / 22 外出 / 10 刷卡，再按人按日聚合成时刻串。对所选日期先删后插。" />
                <Descriptions size="small" column={2} bordered>
                  <Descriptions.Item label="外进机号阈值 KQ_OutIn">≥ {st?.thresholds?.kqOutIn ?? '—'} → 21</Descriptions.Item>
                  <Descriptions.Item label="外出机号阈值 KQ_OutLeave">≥ {st?.thresholds?.kqOutLeave ?? '—'} 且 &lt; {st?.thresholds?.kqOutIn ?? '—'} → 22</Descriptions.Item>
                </Descriptions>
                <Space wrap>
                  <Button type="primary" icon={<SettingOutlined />} disabled={readOnly} onClick={() => { setDealInitRange(undefined); setDealOpen(true); }}>整理预演与执行</Button>
                  {lastImportRange ? <Button onClick={() => { setDealInitRange(lastImportRange); setDealOpen(true); }}>按最近导入区间（{lastImportRange[0]} ~ {lastImportRange[1]}）整理</Button> : null}
                </Space>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>提示：整理时刻串上限 256 字符，超长会截断并在结果中计数；同日与 CS 同时整理时后执行者覆盖前者。</Typography.Text>
              </Space>
            </Card>
          </Col>
        ) : null}
      </AntRow>

      {tracker.panel}

      <Card size="small" title="作业与原始记录" style={{ marginTop: 12 }}>
        <Tabs
          items={[
            {
              key: 'jobs',
              label: `最近导入/整理作业`,
              children: (
                <>
                  <div style={{ marginBottom: 8 }}><FlagLegend /></div>
                  <Table
                    size="small"
                    rowKey={(r: Row) => String(r.jobId)}
                    loading={jobsLoading}
                    dataSource={jobs}
                    pagination={{ current: jobsPage, pageSize: 20, total: jobsTotal, onChange: (p) => void loadJobs(p) }}
                    scroll={{ x: 1100 }}
                    columns={[
                      { title: '作业号', dataIndex: 'jobId', width: 100 },
                      { title: '方式', dataIndex: 'modeText', width: 90 },
                      { title: '时间', dataIndex: 'createTime', width: 160 },
                      { title: '文件名 / 区间', key: 'rng', width: 200, render: (_: unknown, r: Row) => r.sourceFile || (r.dateBgn ? `${r.dateBgn}~${r.dateEnd}` : '—') },
                      { title: '状态', key: 'st', width: 110, render: (_: unknown, r: Row) => <JobStatusTag status={r.status} statusText={r.statusText} /> },
                      { title: '进度', key: 'pg', width: 80, render: (_: unknown, r: Row) => `${r.percent ?? (r.status === 2 ? 100 : 0)}%` },
                      { title: '入库/重复/错误', key: 'res', width: 135, render: (_: unknown, r: Row) => `${r.rowInserted ?? 0} / ${r.rowDup ?? 0} / ${r.rowBad ?? 0}` },
                      { title: '删/写', key: 'dw', width: 100, render: (_: unknown, r: Row) => `${r.deletedRows ?? 0} / ${r.writtenRows ?? 0}` },
                      { title: '操作人', dataIndex: 'operator', width: 90 },
                      { title: '消息', dataIndex: 'message', ellipsis: true },
                    ]}
                  />
                </>
              ),
            },
            {
              key: 'records',
              label: '下载原始记录速查（KQ_Download）',
              children: (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <Space wrap>
                    <DatePicker.RangePicker value={recRange} onChange={(v) => setRecRange(v && v[0] && v[1] ? [v[0], v[1]] : null)} allowClear={false} />
                    <Input placeholder="编号/姓名/卡号" style={{ width: 180 }} allowClear value={recKeyword} onChange={(e) => setRecKeyword(e.target.value)} onPressEnter={() => void loadRecords(1)} />
                    <PersonSelect departments={metaDepts} persons={metaPersons} multiple value={recPersonIds} onChange={(v) => setRecPersonIds(Array.isArray(v) ? v : v ? [v] : [])} placeholder="选择人员（可多选）" />
                    <Button type="primary" onClick={() => void loadRecords(1)}>查询</Button>
                    <Button onClick={() => navigate('/attendance/raw')}>前往原始刷卡数据页</Button>
                  </Space>
                  <Table
                    size="small"
                    rowKey={(r: Row) => String(r.idKey)}
                    loading={recLoading}
                    dataSource={records}
                    pagination={{ current: recPage, pageSize: 20, total: recTotal, onChange: (p) => void loadRecords(p) }}
                    scroll={{ x: 1100 }}
                    columns={[
                      { title: '卡号', dataIndex: 'cardNo', width: 105 },
                      { title: '人员编号', dataIndex: 'personNo', width: 95 },
                      { title: '姓名', dataIndex: 'personName', width: 95, render: (v: string) => v || <Tag color="orange">未匹配</Tag> },
                      { title: '部门', dataIndex: 'deptName', width: 130 },
                      { title: '日期', dataIndex: 'brushDate', width: 108 },
                      { title: '时间', dataIndex: 'brushTime', width: 85 },
                      { title: '机号', dataIndex: 'mocNo', width: 85 },
                      { title: '机名', dataIndex: 'mocName', width: 120, ellipsis: true },
                      { title: 'Data_Flag', key: 'flag', width: 120, render: (_: unknown, r: Row) => <Tag color={Number(r.dataFlag) < 10 ? 'default' : 'blue'}>{r.flagText || r.dataFlag}</Tag> },
                      { title: '来源', dataIndex: 'source', width: 100 },
                    ]}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <DealConfirmModal open={dealOpen} initialRange={dealInitRange} onClose={() => setDealOpen(false)} onDone={() => { void loadJobs(1); void loadServiceStatus(); }} />
    </div>
  );
}

export default function DownloadImportPage() {
  return <AttendanceGuard><DownloadImportContent /></AttendanceGuard>;
}
