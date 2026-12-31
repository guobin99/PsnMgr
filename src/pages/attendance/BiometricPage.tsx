import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Descriptions,
  Empty,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ClearOutlined,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ReloadOutlined,
  SearchOutlined,
  StopOutlined,
  UndoOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { dataApi } from '@/services/attendanceData';
import { fetchCardDeptTree } from '@/services/card';
import type { CardDeptNode } from '@/types/card';
import { CardDeptSearchRow, CardDeptTreePanel, filterCardDeptNodes } from '@/pages/card/shared';
import { ConsumeDeptSelect } from '@/pages/consume/shared';
import { ConsumeEmpty, ConsumeHint, ConsumePageHeader, formatTime, intText } from '@/pages/consume/shared';
import { AttendanceGuard, errText } from './shared';
import { JobStatusTag, defaultRangeOf, rangeToStr, useDataMeta, usePerm, type Row } from './dataPageShared';

type ActionKind = 'upload' | 'downloadPersons' | 'collectOffline' | 'delete' | 'clear' | 'unenroll' | 'userType' | null;

interface ActionResultRow {
  mocNo?: string;
  ok: boolean;
  batchNo?: string;
  logId?: number;
  personTotal?: number;
  running?: boolean;
  message?: string;
}

interface BioResult {
  title: string;
  summary: string;
  rows: ActionResultRow[];
  manifestFile?: string;
  kind?: ActionKind;
}

const OP_TYPE_OPTIONS = [
  { value: 1, label: '上传人员' },
  { value: 2, label: '上传模板' },
  { value: 3, label: '删除人员' },
  { value: 4, label: '下载脱机记录' },
  { value: 5, label: '下载员工信息' },
  { value: 6, label: '清空终端人员' },
];

const USER_TYPE_OPTIONS = [
  { value: 0, label: '用户' },
  { value: 1, label: '管理员' },
  { value: 2, label: '登记员' },
];

const NAME_LOG_STATES = [
  { value: 1, label: '下传成功' },
  { value: -1, label: '下传失败' },
  { value: 0, label: '未执行' },
];

const RECEIPT_LABELS: Record<string, string> = {
  message: '结果说明',
  serviceMessage: '服务端回执',
  readbackInserted: '新增入库行数',
  elapsedMs: '耗时(毫秒)',
  opType: '操作类型',
  batchNo: '批次号',
  personIds: '人员 ID',
  failures: '失败明细',
  error: '错误',
  serviceAddress: '服务地址',
};

function decodeUnicodeEscapes(text: string): string {
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** 将后端 Result_Detail（历史行含 \uXXXX 转义的 JSON）转为可读中文要点，并保留可展开的完整 JSON。 */
function ReceiptDetail({ raw }: { raw?: string | null }) {
  if (!raw) return <Typography.Text type="secondary">无附加说明</Typography.Text>;
  let obj: Row | null = null;
  try {
    obj = JSON.parse(String(raw));
  } catch {
    return <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{decodeUnicodeEscapes(String(raw))}</div>;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{String(obj ?? '')}</div>;
  }
  const lines: string[] = [];
  Object.entries(obj).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    const label = RECEIPT_LABELS[k] || k;
    if (Array.isArray(v)) {
      if (v.length === 0) return;
      const preview = v.slice(0, 8).map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join('；');
      lines.push(`${label}（${v.length} 条）：${preview}${v.length > 8 ? ' …' : ''}`);
    } else if (typeof v === 'object') {
      lines.push(`${label}：${JSON.stringify(v)}`);
    } else {
      lines.push(`${label}：${String(v)}`);
    }
  });
  return (
    <Space direction="vertical" size={4} style={{ width: '100%' }}>
      {lines.length > 0 ? (
        <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{lines.join('\n')}</div>
      ) : null}
      <details>
        <summary style={{ cursor: 'pointer', color: '#1677ff' }}>查看完整回执 JSON</summary>
        <pre style={{ margin: '6px 0 0', padding: 8, background: '#fafafa', borderRadius: 4, fontSize: 12, overflowX: 'auto' }}>
          {JSON.stringify(obj, null, 2)}
        </pre>
      </details>
    </Space>
  );
}

/** 后端与 Demo 批量动作返回 success，消费端页面使用 ok；此处统一归一，避免误判为失败。 */
function normalizeActionRows(rows?: Row[] | null): ActionResultRow[] {
  return (rows || []).map((r) => ({
    ...r,
    ok: r.ok !== undefined ? Boolean(r.ok) : Boolean(r.success),
  })) as ActionResultRow[];
}

function summarizeResults(results: ActionResultRow[]): string {
  if (results.length === 0) return '没有可执行的终端';
  const ok = results.filter((r) => r.ok);
  const fail = results.filter((r) => !r.ok);
  if (fail.length === 0) {
    if (ok.some((r) => r.running)) return `${ok.length} 台已提交执行中`;
    return `${ok.length} 台已受理`;
  }
  return `${ok.length} 台成功/已提交，${fail.length} 台失败（${fail[0].mocNo}：${fail[0].message || '未知原因'}）`;
}

/** 900210 生物识别考勤机管理：版式与动作对齐消费端「生物识别消费机管理」，通讯统一经 ConsumeAndSvr。 */
function BiometricContent() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { has } = usePerm();
  const { account, canWrite } = useDataMeta();
  const canSync = has('attendance:biometric:sync') && canWrite;
  const canDelete = has('attendance:biometric:delete') && canWrite;
  const canCollect = has('attendance:download:import') && canWrite;
  const canUpdate = canSync;

  /* ---------------- 设备（全局勾选） ---------------- */
  const [keyword, setKeyword] = useState('');
  const [devices, setDevices] = useState<Row[]>([]);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [checkedMocs, setCheckedMocs] = useState<string[]>([]);
  const [activeMoc, setActiveMoc] = useState('');
  const [serviceAddr, setServiceAddr] = useState<Row | null>(null);
  const [detailBatches, setDetailBatches] = useState<Row[]>([]);
  const preselectRef = useRef<string[] | null>(
    searchParams.get('mocs')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null,
  );
  const serviceReachable = serviceAddr ? serviceAddr.available !== false : false;

  /* ---------------- 组织树（与消费端一致） ---------------- */
  const [deptNodes, setDeptNodes] = useState<CardDeptNode[]>([]);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptKeyword, setDeptKeyword] = useState('');
  const [showDisabled, setShowDisabled] = useState(false);
  const [cardDeptId, setCardDeptId] = useState<number | null>(null);

  /* ---------------- 人员模板表 ---------------- */
  const [personKeyword, setPersonKeyword] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [includeLeft, setIncludeLeft] = useState(false);
  const [personItems, setPersonItems] = useState<Row[]>([]);
  const [personTotal, setPersonTotal] = useState(0);
  const [personSummary, setPersonSummary] = useState<Row>({});
  const [personPage, setPersonPage] = useState(1);
  const [personPageSize, setPersonPageSize] = useState(50);
  const [personLoading, setPersonLoading] = useState(false);
  const [checkedPersons, setCheckedPersons] = useState<number[]>([]);

  /* ---------------- 批次日志 ---------------- */
  const [batchItems, setBatchItems] = useState<Row[]>([]);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchPage, setBatchPage] = useState(1);
  const [batchPageSize, setBatchPageSize] = useState(20);
  const [batchMocNo, setBatchMocNo] = useState<string | undefined>();
  const [batchOpType, setBatchOpType] = useState<number | undefined>();
  const [batchFrom, setBatchFrom] = useState<Dayjs | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [detailRow, setDetailRow] = useState<Row | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  /* ---------------- 名单下传日志 ---------------- */
  const [nameLogs, setNameLogs] = useState<Row[]>([]);
  const [nameLogTotal, setNameLogTotal] = useState(0);
  const [nameLogPage, setNameLogPage] = useState(1);
  const [nameLogPageSize, setNameLogPageSize] = useState(50);
  const [nameLogMocNo, setNameLogMocNo] = useState<string | undefined>();
  const [nameLogState, setNameLogState] = useState<number | undefined>();
  const [nameLogKeyword, setNameLogKeyword] = useState('');
  const [nameLogLoading, setNameLogLoading] = useState(false);
  const [checkedLogIds, setCheckedLogIds] = useState<number[]>([]);

  /* ---------------- 动作弹窗 ---------------- */
  const [action, setAction] = useState<ActionKind>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionResult, setActionResult] = useState<BioResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  // 上传
  const [scopeMode, setScopeMode] = useState<'all' | 'dept' | 'persons'>('all');
  const [increment, setIncrement] = useState(false);
  const [scope, setScope] = useState<Row | null>(null);
  const [scopeLoading, setScopeLoading] = useState(false);
  // 下载员工信息
  const [downloadAll, setDownloadAll] = useState(false);
  // 下载脱机记录
  const [collectRange, setCollectRange] = useState<[Dayjs, Dayjs] | null>(null);
  // 删除 / 清空 / 注销确认
  const [deleteMocNo, setDeleteMocNo] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [confirmMap, setConfirmMap] = useState<Record<string, string>>({});
  const [rmStep1, setRmStep1] = useState<Row | null>(null);
  // 终端机权限
  const [userType, setUserType] = useState<number>(0);

  const [activeTab, setActiveTab] = useState('setting');
  const timersRef = useRef<number[]>([]);
  useEffect(() => () => { timersRef.current.forEach((t) => window.clearInterval(t)); }, []);

  /* ---------------- 派生 ---------------- */
  const selectedDevices = useMemo(() => devices.filter((d) => checkedMocs.includes(String(d.mocNo))), [devices, checkedMocs]);
  // 联机/脱机统一以 ST_MOC.Comm_Status 为准，与消费端保持一致
  const onlineCount = useMemo(() => devices.filter((d) => Number(d.commStatus) === 1).length, [devices]);
  const deviceOptions = useMemo(() => devices.map((d) => ({ value: String(d.mocNo), label: `${d.mocNo} ${d.mocName ?? ''}`.trim() })), [devices]);
  const treeDeptNodes = useMemo(() => (showDisabled ? deptNodes : deptNodes.filter((n) => n.isDel !== true)), [deptNodes, showDisabled]);
  const disabledDeptCount = useMemo(() => deptNodes.filter((n) => n.isDel === true).length, [deptNodes]);
  const matchedDeptCount = useMemo(() => filterCardDeptNodes(treeDeptNodes, deptKeyword).length, [treeDeptNodes, deptKeyword]);
  const checkedPersonRows = useMemo(() => personItems.filter((r) => checkedPersons.includes(Number(r.personId))), [personItems, checkedPersons]);

  /* ---------------- 数据加载 ---------------- */
  const loadDevices = useCallback(async () => {
    setDeviceLoading(true);
    try {
      const res = await dataApi.bioTerminals({ keyword: keyword.trim() || undefined });
      const items = (res.items || []) as Row[];
      setDevices(items);
      if (res.serviceAddress) setServiceAddr(res.serviceAddress as Row);
      const pending = preselectRef.current;
      if (pending) {
        preselectRef.current = null;
        const valid = pending.filter((no) => items.some((d) => String(d.mocNo) === no));
        if (valid.length > 0) { setCheckedMocs(valid); setActiveMoc(valid[0]); return; }
      }
      setCheckedMocs((prev) => {
        const next = prev.filter((no) => items.some((d) => String(d.mocNo) === no));
        return next.length === prev.length ? prev : next;
      });
      setActiveMoc((prev) => (prev && items.some((d) => String(d.mocNo) === prev) ? prev : (items[0] ? String(items[0].mocNo) : '')));
    } catch (e) { message.error(errText(e, '加载生物识别考勤机失败')); }
    finally { setDeviceLoading(false); }
  }, [keyword, message]);

  const loadDeptTree = useCallback(() => {
    setDeptLoading(true);
    fetchCardDeptTree(true).then(setDeptNodes).catch(() => setDeptNodes([])).finally(() => setDeptLoading(false));
  }, []);

  const loadPersons = useCallback(async (p = personPage, size = personPageSize) => {
    setPersonLoading(true);
    try {
      const res = await dataApi.bioPersons({
        deptId: cardDeptId ?? undefined,
        keyword: personKeyword.trim() || undefined,
        missingOnly: onlyMissing || undefined,
        includeLeft,
        page: p,
        pageSize: size,
      });
      setPersonItems(res.items || []);
      setPersonTotal(res.total || 0);
      setPersonSummary(res.summary || {});
      setPersonPage(p);
      setPersonPageSize(size);
      setCheckedPersons([]);
    } catch (e) { message.error(errText(e, '加载人员模板失败')); }
    finally { setPersonLoading(false); }
  }, [cardDeptId, personKeyword, onlyMissing, includeLeft, personPage, personPageSize, message]);

  const loadBatches = useCallback(async (p = batchPage, size = batchPageSize) => {
    setBatchLoading(true);
    try {
      const r = rangeToStr(batchFrom ? [batchFrom, batchFrom] : null);
      const res = await dataApi.bioLogs({
        mocNo: batchMocNo, opType: batchOpType, ...r, page: p, pageSize: size,
      });
      setBatchItems(res.items || []);
      setBatchTotal(res.total || 0);
      setBatchPage(p);
      setBatchPageSize(size);
      if (res.serviceAddress) setServiceAddr(res.serviceAddress as Row);
    } catch (e) { message.error(errText(e, '加载批次日志失败')); }
    finally { setBatchLoading(false); }
  }, [batchMocNo, batchOpType, batchFrom, batchPage, batchPageSize, message]);

  const loadDeviceDetail = useCallback(async (mocNo: string) => {
    if (!mocNo) { setDetailBatches([]); return; }
    try {
      const res = await dataApi.bioTerminalDetail(mocNo);
      setDetailBatches((res.recentBatches || []) as Row[]);
      if (res.serviceAddress) setServiceAddr(res.serviceAddress as Row);
    } catch { setDetailBatches([]); }
  }, []);

  const loadNameLogs = useCallback(async (p = nameLogPage, size = nameLogPageSize) => {
    setNameLogLoading(true);
    try {
      const res = await dataApi.bioNameLogs({
        mocNo: nameLogMocNo, state: nameLogState, keyword: nameLogKeyword.trim() || undefined,
        page: p, pageSize: size,
      });
      setNameLogs(res.items || []);
      setNameLogTotal(res.total || 0);
      setNameLogPage(p);
      setNameLogPageSize(size);
      setCheckedLogIds([]);
    } catch (e) { message.error(errText(e, '加载名单下传日志失败')); }
    finally { setNameLogLoading(false); }
  }, [nameLogPage, nameLogPageSize, nameLogMocNo, nameLogState, nameLogKeyword, message]);

  useEffect(() => { void loadDevices(); }, [loadDevices]);
  useEffect(() => { loadDeptTree(); }, [loadDeptTree]);
  useEffect(() => { void loadPersons(1); }, [cardDeptId, onlyMissing, includeLeft]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (activeTab === 'batches') void loadBatches(1); }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (activeTab === 'nameLogs') void loadNameLogs(1); }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (activeTab === 'detail') void loadDeviceDetail(activeMoc); }, [activeTab, activeMoc, loadDeviceDetail]);

  const refreshAll = useCallback(() => {
    void loadDevices();
    void loadPersons();
    if (activeTab === 'batches') void loadBatches();
    if (activeTab === 'nameLogs') void loadNameLogs();
    if (activeTab === 'detail') void loadDeviceDetail(activeMoc);
  }, [loadDevices, loadPersons, loadBatches, loadNameLogs, loadDeviceDetail, activeTab, activeMoc]);

  /** 轮询相关批次直到全部结束，再刷新设备/人员/批次并提示下一步 */
  const watchBatches = (logIds: number[], kind: ActionKind) => {
    const pending = new Set(logIds.filter((id) => Number(id) > 0));
    if (pending.size === 0) return;
    let ticks = 0;
    const timer = window.setInterval(async () => {
      ticks += 1;
      try {
        const res = await dataApi.bioLogs({ page: 1, pageSize: 100 });
        const items = (res.items || []) as Row[];
        pending.forEach((id) => {
          const found = items.find((x) => Number(x.logId) === id);
          if (found && !found.running) pending.delete(id);
        });
        if (pending.size === 0 || ticks > 180) {
          window.clearInterval(timer);
          timersRef.current = timersRef.current.filter((t) => t !== timer);
          refreshAll();
          if (kind === 'collectOffline') {
            modal.confirm({
              title: '下载脱机记录完成',
              content: '记录已写入 KQ_Download（Data_Flag=0，待整理），系统不会自动整理。请前往「考勤数据导入与整理」按日期区间识别并生成刷卡串。',
              okText: '去整理',
              cancelText: '稍后处理',
              onOk: () => navigate('/attendance/download'),
            });
          } else {
            message.info('批次已结束，可在「下发批次」查看最终结果');
          }
        }
      } catch { /* 轮询失败等待下一轮 */ }
    }, 2000);
    timersRef.current.push(timer);
  };

  const buildUploadBody = useCallback((mode = scopeMode, deptId = cardDeptId) => ({
    MocNos: checkedMocs,
    AllPersons: mode === 'all',
    DeptId: mode === 'dept' ? deptId ?? undefined : undefined,
    PersonIds: mode === 'persons' ? checkedPersons : undefined,
    Increment: increment,
  }), [checkedMocs, scopeMode, cardDeptId, checkedPersons, increment]);

  const runPreview = async (mode = scopeMode, deptId = cardDeptId) => {
    if (checkedMocs.length === 0 || (mode === 'persons' && checkedPersons.length === 0) || (mode === 'dept' && !deptId)) {
      setScope(null);
      return;
    }
    setScopeLoading(true);
    try { setScope(await dataApi.bioSyncPreview(buildUploadBody(mode, deptId))); }
    catch (e) { setScope(null); message.error(errText(e, '下发预演失败')); }
    finally { setScopeLoading(false); }
  };

  const openAction = (kind: Exclude<ActionKind, null>) => {
    setActionBusy(false);
    setActionResult(null);
    setConfirmText('');
    setConfirmMap({});
    setRmStep1(null);
    if (kind === 'upload') {
      const nextMode = checkedPersons.length > 0 ? 'persons' : 'all';
      setScope(null);
      setScopeMode(nextMode);
      setIncrement(false);
      void runPreview(nextMode);
    }
    if (kind === 'downloadPersons') setDownloadAll(checkedPersons.length === 0);
    if (kind === 'collectOffline') setCollectRange(defaultRangeOf(account, 7));
    if (kind === 'delete') setDeleteMocNo(checkedMocs[0] || activeMoc || '');
    setAction(kind);
  };

  const requireDevices = () => {
    if (checkedMocs.length === 0) { message.warning('请先在左侧勾选终端'); return false; }
    return true;
  };

  const showResult = (title: string, summary: string, rows: ActionResultRow[], manifestFile?: string, kind?: ActionKind) => {
    setActionResult({ title, summary, rows, manifestFile, kind });
    setResultOpen(true);
    refreshAll();
  };

  const runAction = async () => {
    if (!action) return;
    setActionBusy(true);
    try {
      switch (action) {
        case 'upload': {
          if (!requireDevices()) break;
          if (scopeMode === 'persons' && checkedPersons.length === 0) { message.warning('请先勾选人员'); break; }
          if (scopeMode === 'dept' && !cardDeptId) { message.warning('请先在弹窗内选择部门'); break; }
          const res = await dataApi.bioBatchSync(buildUploadBody());
          const rows = normalizeActionRows(res.results);
          showResult('上传员工信息', summarizeResults(rows), rows, undefined, 'upload');
          watchBatches(rows.filter((r) => r.ok && r.logId).map((r) => Number(r.logId)), 'upload');
          setAction(null);
          break;
        }
        case 'downloadPersons': {
          if (!requireDevices()) break;
          if (!downloadAll && checkedPersons.length === 0) { message.warning('请先勾选人员'); break; }
          const res = await dataApi.bioDownloadPersons({ MocNos: checkedMocs, PersonIds: downloadAll ? undefined : checkedPersons });
          const rows = normalizeActionRows(res.results);
          showResult('下载员工信息', summarizeResults(rows), rows, undefined, 'downloadPersons');
          watchBatches(rows.filter((r) => r.ok && r.logId).map((r) => Number(r.logId)), 'downloadPersons');
          setAction(null);
          break;
        }
        case 'collectOffline': {
          if (!requireDevices()) break;
          const r = rangeToStr(collectRange);
          const res = await dataApi.bioCollectOffline({ MocNos: checkedMocs, ...r });
          const rows = normalizeActionRows(res.results);
          showResult('下载脱机记录', summarizeResults(rows) + '；结果写入 KQ_Download，完成后需手动执行数据整理', rows, undefined, 'collectOffline');
          watchBatches(rows.filter((r) => r.ok && r.logId).map((r) => Number(r.logId)), 'collectOffline');
          setAction(null);
          break;
        }
        case 'delete': {
          if (!deleteMocNo) { message.warning('请选择目标设备'); break; }
          if (checkedPersons.length === 0) { message.warning('请先勾选人员'); break; }
          if (!rmStep1?.confirmToken) {
            const res = await dataApi.bioRemove({ MocNo: deleteMocNo, PersonIds: checkedPersons });
            setRmStep1(res);
            setConfirmText('');
            break;
          }
          if (confirmText.trim() !== String(rmStep1.persons?.[0]?.personNo || '')) {
            message.warning(`请输入清单第 1 个人员的人员编号「${rmStep1.persons?.[0]?.personNo || ''}」`);
            break;
          }
          const res = await dataApi.bioRemove({ MocNo: deleteMocNo, PersonIds: checkedPersons, ConfirmToken: rmStep1.confirmToken, ConfirmNo: confirmText.trim() });
          showResult('删除终端人员', `设备 ${deleteMocNo} 删除批次已提交（库内 ST_Fingerprint 模板保留）`,
            [{ mocNo: deleteMocNo, ok: true, batchNo: res.batchNo, logId: res.logId, personTotal: res.personTotal, message: res.message }],
            res.manifestFile, 'delete');
          watchBatches(res.logId ? [Number(res.logId)] : [], 'delete');
          setAction(null);
          break;
        }
        case 'clear': {
          if (!requireDevices()) break;
          const missing = checkedMocs.filter((no) => (confirmMap[no] ?? '').trim() !== no);
          if (missing.length > 0) { message.warning(`请为每台终端输入其机号以确认：${missing.join('、')}`); break; }
          const res = await dataApi.bioClear({ MocNos: checkedMocs, ConfirmTextMap: confirmMap });
          const rows = normalizeActionRows(res.results);
          showResult('清空终端人员', summarizeResults(rows) + '；库内 ST_Fingerprint 模板保留', rows, res.manifestFile, 'clear');
          watchBatches(rows.filter((r) => r.ok && r.logId).map((r) => Number(r.logId)), 'clear');
          setAction(null);
          break;
        }
        case 'unenroll': {
          if (checkedPersons.length === 0) { message.warning('请先勾选需要注销特征的人员'); break; }
          if (confirmText.trim() !== '注销') { message.warning('请输入「注销」两字以确认'); break; }
          const res = await dataApi.bioUnenroll({
            PersonNos: checkedPersonRows.map((r) => String(r.personNo || '')).filter(Boolean),
            PersonIds: checkedPersons,
            MocNos: checkedMocs.length > 0 && serviceReachable ? checkedMocs : undefined,
            ConfirmText: confirmText.trim(),
          });
          const rows = normalizeActionRows(res.terminalTasks?.results || []);
          showResult('注销员工生物识别信息', `${res.message || '已提交'}（库内 ${intText(res.affected)} 条）`, rows, undefined, 'unenroll');
          watchBatches(rows.filter((r) => r.ok && r.logId).map((r) => Number(r.logId)), 'delete');
          setAction(null);
          break;
        }
        case 'userType': {
          if (checkedPersons.length === 0) { message.warning('请先勾选需要修改权限的人员'); break; }
          const res = await dataApi.bioSetUserType({
            PersonNos: checkedPersonRows.map((r) => String(r.personNo || '')).filter(Boolean),
            PersonIds: checkedPersons,
            UserType: userType,
          });
          showResult('修改员工终端机权限', res.message || `已修改 ${intText(res.affected)} 条特征记录`, [], undefined, 'userType');
          setAction(null);
          break;
        }
        default: break;
      }
    } catch (e) { message.error(errText(e, '操作失败')); }
    finally { setActionBusy(false); }
  };

  const openBatchDetail = async (row: Row) => {
    setDetailRow(row);
    setDetailOpen(true);
    try {
      const res = await dataApi.bioLogs({ mocNo: String(row.mocNo || ''), page: 1, pageSize: 50 });
      const fresh = (res.items || []).find((x: Row) => Number(x.logId) === Number(row.logId));
      if (fresh) setDetailRow(fresh);
    } catch { /* 明细刷新失败仍展示列表行 */ }
  };

  const retryBatch = async (row: Row) => {
    try {
      const res = await dataApi.bioSync(String(row.mocNo), { retryFromLogId: Number(row.logId), MocNo: String(row.mocNo), confirm: true });
      message.success(`重发批次已创建：${res.batchNo || ''}`);
      void loadBatches();
      watchBatches(res.logId ? [Number(res.logId)] : [], 'upload');
    } catch (e) { message.error(errText(e, '重发失败')); }
  };

  const retryNameLogs = async () => {
    if (checkedLogIds.length === 0) return;
    try {
      const res = await dataApi.bioNameRetry({ LogIds: checkedLogIds });
      const rows = normalizeActionRows(res.results);
      message.success(`名单下传重试：${summarizeResults(rows)}`);
      void loadNameLogs();
      watchBatches(rows.filter((r) => r.ok && r.logId).map((r) => Number(r.logId)), 'upload');
    } catch (e) { message.error(errText(e, '重新下传失败')); }
  };

  /* ---------------- 列定义 ---------------- */
  const personColumns: ColumnsType<Row> = [
    { title: '人员编号', dataIndex: 'personNo', width: 110 },
    { title: '姓名', dataIndex: 'personName', width: 100, render: (v?: string) => v || '-' },
    { title: '部门', dataIndex: 'deptName', width: 140, render: (v?: string) => v || '-' },
    { title: '卡号', dataIndex: 'cardNo', width: 115, render: (v?: string) => v || '-' },
    {
      title: '卡状态', dataIndex: 'cardStateText', width: 95,
      render: (v?: string) => <Tag color={v === '正常' ? 'green' : 'orange'}>{v || '-'}</Tag>,
    },
    {
      title: '终端权限', dataIndex: 'userTypeText', width: 95,
      render: (v?: string) => <Tag>{v || '用户'}</Tag>,
    },
    {
      title: '库内模板', key: 'tpl', width: 175,
      render: (_, r) => r.missingTemplate ? <Tag color="red">无生物模板</Tag> : (
        <Space size={4} wrap>
          {r.hasFinger ? <Tag color="blue">指纹×{intText(r.fingerCount)}</Tag> : null}
          {r.hasFace ? <Tag color="geekblue">人脸×{intText(r.faceCount)}</Tag> : null}
          {r.hasCardTemplate ? <Tag>卡模板</Tag> : null}
        </Space>
      ),
    },
    { title: '登记/模板数', key: 'cnt', width: 105, render: (_, r) => `${intText(r.enrollCount)} / ${intText(r.templateCount)}` },
    {
      title: '人员状态', dataIndex: 'isLeft', width: 95,
      render: (v: boolean) => (v ? <Tag color="orange">离职/停用</Tag> : <Tag color="green">在职</Tag>),
    },
  ];

  const batchColumns: ColumnsType<Row> = [
    { title: '批次号', dataIndex: 'batchNo', width: 195 },
    { title: '设备', key: 'moc', width: 165, render: (_, r) => `${r.mocNo ?? '-'} ${r.mocName ?? ''}`.trim() },
    { title: '操作', dataIndex: 'opTypeText', width: 120, render: (v?: string) => v || '-' },
    { title: '总数', dataIndex: 'personTotal', width: 75, align: 'right', render: (v: number) => intText(v) },
    { title: '成功', dataIndex: 'successCount', width: 75, align: 'right', render: (v: number) => intText(v) },
    {
      title: '失败', dataIndex: 'failCount', width: 75, align: 'right',
      render: (v: number) => (v > 0 ? <span className="consume-danger">{intText(v)}</span> : intText(v)),
    },
    { title: '开始', dataIndex: 'startTime', width: 160, render: (v?: string) => formatTime(v) },
    {
      title: '结束', dataIndex: 'endTime', width: 150,
      render: (v: string | undefined, r: Row) => (v ? formatTime(v) : (r.running ? <Tag color="processing">进行中</Tag> : '-')),
    },
    {
      title: '状态', key: 'st', width: 100,
      render: (_, r) => <JobStatusTag status={r.status} statusText={r.statusText} />,
    },
    { title: '结果说明', dataIndex: 'detailMessage', ellipsis: true, render: (v?: string) => v || '-' },
    {
      title: '操作', key: 'op', width: 125, fixed: 'right',
      render: (_, r) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => void openBatchDetail(r)}>详情</Button>
          {canSync && r.canRetry ? <Button type="link" size="small" icon={<UndoOutlined />} onClick={() => void retryBatch(r)}>重发</Button> : null}
          {Number(r.opType) === 4 && !r.running ? (
            <Button type="link" size="small" onClick={() => navigate('/attendance/download')}>去整理</Button>
          ) : null}
        </Space>
      ),
    },
  ];

  const nameColumns: ColumnsType<Row> = [
    { title: '下发时间', dataIndex: 'uploadTime', width: 160, render: (v?: string) => formatTime(v) },
    { title: '终端', key: 'moc', width: 170, render: (_, r) => `${r.mocNo ?? '-'} ${r.mocName ?? ''}`.trim() },
    { title: '人员编号', dataIndex: 'personNo', width: 110, render: (v?: string) => v || '-' },
    { title: '姓名', dataIndex: 'personName', width: 100, render: (v?: string) => v || '-' },
    { title: '部门', dataIndex: 'deptName', width: 150, render: (v?: string) => v || '-' },
    {
      title: '结果', dataIndex: 'state', width: 110,
      render: (v: number, r: Row) => v === 1 ? <Tag color="green">{r.stateText || '下传成功'}</Tag>
        : v === -1 ? <Tag color="red">{r.stateText || '下传失败'}</Tag>
          : <Tag color="gold">{r.stateText || '未执行'}</Tag>,
    },
    { title: '失败原因', dataIndex: 'errorMsg', render: (v?: string) => v || '-' },
  ];

  /* ---------------- 渲染 ---------------- */
  const actionTitle: Record<Exclude<ActionKind, null>, string> = {
    upload: '上传员工信息到考勤机',
    downloadPersons: '从考勤机下载员工信息',
    collectOffline: '下载脱机记录（ConsumeAndSvr）',
    delete: '删除考勤机员工信息',
    clear: '清空考勤机全部员工信息',
    unenroll: '注销员工生物识别信息',
    userType: '修改员工终端机权限',
  };

  const renderDeptTree = () => (
    <aside>
      <Card size="small" className="system-context-card" title="组织结构"
        extra={<Button size="small" type="text" icon={<ReloadOutlined />} onClick={loadDeptTree}>刷新</Button>}>
        <CardDeptSearchRow keyword={deptKeyword} onKeywordChange={setDeptKeyword} showDisabled={showDisabled}
          disabledCount={disabledDeptCount} onToggleDisabled={() => setShowDisabled((v) => !v)} />
        <CardDeptTreePanel nodes={treeDeptNodes} loading={deptLoading} selectedKey={cardDeptId}
          keyword={deptKeyword} onSelect={(v) => setCardDeptId(v)} />
        <div className="card-tree-footer">
          <span className="card-muted">
            {deptKeyword.trim() ? `匹配 ${matchedDeptCount} 个部门`
              : showDisabled && disabledDeptCount > 0 ? `共 ${treeDeptNodes.length} 个部门（含 ${disabledDeptCount} 个停用）`
                : `共 ${treeDeptNodes.length} 个部门${disabledDeptCount > 0 ? `，已隐藏 ${disabledDeptCount} 个停用` : ''}`}
          </span>
          <Button size="small" type="link" disabled={!cardDeptId} onClick={() => setCardDeptId(null)}>清除</Button>
        </div>
      </Card>
    </aside>
  );

  const renderSettingTab = () => (
    <div className="system-page">
      {renderDeptTree()}
      <section className="system-workspace">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Card className="table-card" styles={{ body: { padding: 14 } }}>
            <Space wrap size={8}>
              <Button type="primary" icon={<CloudUploadOutlined />} disabled={!canSync || !serviceReachable} onClick={() => openAction('upload')}>上传员工信息</Button>
              <Button icon={<CloudDownloadOutlined />} disabled={!canSync || !serviceReachable} onClick={() => openAction('downloadPersons')}>下载员工信息</Button>
              <Button icon={<DeleteOutlined />} disabled={!canDelete || !serviceReachable} onClick={() => openAction('delete')}>删除终端人员</Button>
              <Button danger icon={<ClearOutlined />} disabled={!canDelete || !serviceReachable} onClick={() => openAction('clear')}>清空终端人员</Button>
              <Button type="primary" ghost icon={<DownloadOutlined />} disabled={!canCollect || !serviceReachable} onClick={() => openAction('collectOffline')}>下载脱机记录</Button>
              <Button icon={<StopOutlined />} disabled={!canDelete} onClick={() => openAction('unenroll')}>注销生物识别信息</Button>
              <Button icon={<UserSwitchOutlined />} disabled={!canUpdate} onClick={() => openAction('userType')}>修改终端机权限</Button>
              <Tooltip title="刷新人员">
                <Button type="text" icon={<ReloadOutlined />} onClick={() => void loadPersons()} />
              </Tooltip>
            </Space>
            <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
              已勾选 {checkedMocs.length} 台终端、{checkedPersons.length} 人；勾选是全局的，切换页签不丢失。下载脱机记录写入 KQ_Download，完成后需手动整理。
            </Typography.Text>
          </Card>

          <Card className="table-card" styles={{ body: { padding: 14 } }}>
            <Space wrap size={12}>
              <Typography.Text type="secondary">部门：{deptNodes.find((n) => n.deptId === cardDeptId)?.deptName || '全部（含下级）'}（在左侧组织结构树中选择）</Typography.Text>
              <Input allowClear style={{ width: 210 }} prefix={<SearchOutlined />} placeholder="人员编号 / 姓名 / 卡号"
                value={personKeyword} onChange={(e) => setPersonKeyword(e.target.value)}
                onPressEnter={() => void loadPersons(1)} />
              <Space size={6}><Switch size="small" checked={onlyMissing} onChange={setOnlyMissing} /><span className="consume-muted">只看缺生物模板</span></Space>
              <Space size={6}><Switch size="small" checked={includeLeft} onChange={setIncludeLeft} /><span className="consume-muted">含离职人员</span></Space>
              <Button type="primary" onClick={() => void loadPersons(1)}>查询</Button>
              <Button onClick={() => setCheckedPersons(personItems.map((r) => Number(r.personId)).filter((v) => v > 0))}>全选本页</Button>
              <Button onClick={() => setCheckedPersons([])}>清空勾选</Button>
              <span className="consume-muted">共 {intText(personTotal)} 人（缺模板 {intText(personSummary.missingTemplate)}）</span>
            </Space>
          </Card>

          <Card className="table-card" styles={{ body: { padding: 0 } }}>
            <Table size="small" rowKey="personId" loading={personLoading} dataSource={personItems} columns={personColumns}
              rowSelection={{ selectedRowKeys: checkedPersons, onChange: (keys) => setCheckedPersons(keys.map(Number)) }}
              pagination={{ current: personPage, pageSize: personPageSize, total: personTotal, showSizeChanger: true,
                showTotal: (total) => `共 ${intText(total)} 人`,
                onChange: (p, size) => void loadPersons(p, size) }}
              scroll={{ x: 1000 }}
              locale={{ emptyText: <ConsumeEmpty text="没有符合条件的人员" /> }} />
          </Card>
        </Space>
      </section>
    </div>
  );

  const renderBatchTab = () => (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Card className="table-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={12}>
          <span className="consume-muted">终端</span>
          <Select allowClear showSearch optionFilterProp="label" style={{ width: 190 }} placeholder="全部终端"
            value={batchMocNo} onChange={(v) => { setBatchMocNo(v); setBatchPage(1); }} options={deviceOptions} />
          <span className="consume-muted">操作</span>
          <Select allowClear style={{ width: 145 }} placeholder="全部操作" value={batchOpType}
            onChange={(v) => { setBatchOpType(v); setBatchPage(1); }} options={OP_TYPE_OPTIONS} />
          <span className="consume-muted">起始日期</span>
          <DatePicker style={{ width: 150 }} allowClear value={batchFrom}
            onChange={(v) => { setBatchFrom(v); setBatchPage(1); }} />
          <Button type="primary" onClick={() => { setBatchPage(1); void loadBatches(); }}>查询</Button>
          <Button icon={<ReloadOutlined />} onClick={() => void loadBatches()}>刷新</Button>
        </Space>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          批次覆盖上传、下载员工信息、删除、清空与下载脱机记录；脱机记录完成后请前往「考勤数据导入与整理」执行整理。
        </Typography.Text>
      </Card>
      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table rowKey="logId" size="small" loading={batchLoading} dataSource={batchItems} columns={batchColumns}
          expandable={{
            rowExpandable: (r) => Boolean(r.resultDetail || r.personIds?.length),
            expandedRowRender: (r) => (
              <div style={{ fontSize: 12, color: '#555' }}>
                <div style={{ marginBottom: 4 }}>人员 ID：{(r.personIds || []).join(', ') || '—'}</div>
                {r.detailMessage ? <div style={{ marginBottom: 4 }}>结果说明：{r.detailMessage}</div> : null}
                <div>回执详情：</div>
                <ReceiptDetail raw={r.resultDetail} />
              </div>
            ),
          }}
          pagination={{ current: batchPage, pageSize: batchPageSize, total: batchTotal, showSizeChanger: true,
            showTotal: (total) => `共 ${intText(total)} 条`,
            onChange: (p, size) => { setBatchPage(p); setBatchPageSize(size); } }}
          scroll={{ x: 1400 }}
          locale={{ emptyText: <ConsumeEmpty text="暂无下发/采集批次" /> }} />
      </Card>
    </Space>
  );

  const renderNameLogTab = () => (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Card className="table-card" styles={{ body: { padding: 14 } }}>
        <Space wrap size={12}>
          <span className="consume-muted">终端</span>
          <Select allowClear showSearch optionFilterProp="label" style={{ width: 190 }} placeholder="全部终端"
            value={nameLogMocNo} onChange={(v) => { setNameLogMocNo(v); setNameLogPage(1); }} options={deviceOptions} />
          <span className="consume-muted">结果</span>
          <Select allowClear style={{ width: 140 }} placeholder="全部" value={nameLogState}
            onChange={(v) => { setNameLogState(v); setNameLogPage(1); }} options={NAME_LOG_STATES} />
          <Input allowClear style={{ width: 200 }} prefix={<SearchOutlined />} placeholder="人员编号 / 姓名"
            value={nameLogKeyword} onChange={(e) => setNameLogKeyword(e.target.value)}
            onPressEnter={() => { setNameLogPage(1); void loadNameLogs(); }} />
          <Button type="primary" onClick={() => { setNameLogPage(1); void loadNameLogs(); }}>查询</Button>
          <Button icon={<UndoOutlined />} disabled={!canSync || checkedLogIds.length === 0}
            onClick={() => void retryNameLogs()}>重新下传（{checkedLogIds.length}）</Button>
        </Space>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          与消费端共享 st_moc_upload_name_log（CS / ConsumeAndSvr 写入）；BS 只读并触发重试，不修改历史行。
        </Typography.Text>
      </Card>
      <Card className="table-card" styles={{ body: { padding: 0 } }}>
        <Table rowKey="logId" size="small" loading={nameLogLoading} dataSource={nameLogs} columns={nameColumns}
          rowSelection={{ selectedRowKeys: checkedLogIds, onChange: (keys) => setCheckedLogIds(keys.map(Number)) }}
          pagination={{ current: nameLogPage, pageSize: nameLogPageSize, total: nameLogTotal, showSizeChanger: true,
            showTotal: (total) => `共 ${intText(total)} 条`,
            onChange: (p, size) => { setNameLogPage(p); setNameLogPageSize(size); } }}
          scroll={{ x: 1000 }}
          locale={{ emptyText: <ConsumeEmpty text="该范围内没有名单下传记录" /> }} />
      </Card>
    </Space>
  );

  const detailTerminal = devices.find((d) => String(d.mocNo) === activeMoc) || devices[0] || null;
  const renderDetailTab = () => (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Card className="table-card" title={`设备详情：${detailTerminal ? `${detailTerminal.mocNo} ${detailTerminal.mocName}` : '未选择'}`}
        extra={<Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => { void loadDevices(); void loadDeviceDetail(detailTerminal?.mocNo || activeMoc); }} />}
        styles={{ body: { padding: 14 } }}>
        {detailTerminal ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            {detailTerminal.recentCsSync ? <Alert type="warning" showIcon message={detailTerminal.csSyncHint} /> : null}
            <Descriptions size="small" bordered column={{ xs: 1, md: 2 }}>
              <Descriptions.Item label="机号 / 名称">{detailTerminal.mocNo} {detailTerminal.mocName}</Descriptions.Item>
              <Descriptions.Item label="机型">{detailTerminal.mocTypeText}（KQ_MocType={detailTerminal.kqMocType}，KQ_UseType={detailTerminal.kqUseType}）</Descriptions.Item>
              <Descriptions.Item label="IP / 通讯状态">{detailTerminal.ipAddr || '—'} / {detailTerminal.onlineText || detailTerminal.commStatusText}</Descriptions.Item>
              <Descriptions.Item label="心跳">{detailTerminal.lastHeartbeat || '—'}</Descriptions.Item>
              <Descriptions.Item label="同步锁">{detailTerminal.syncLock ? '已锁定' : '未锁定'}（运行批次 {detailTerminal.runningCount}）</Descriptions.Item>
              <Descriptions.Item label="固件版本">{detailTerminal.fwVersion || '—'}</Descriptions.Item>
              <Descriptions.Item label="最近下发">{formatTime(detailTerminal.downloadTime)} / {detailTerminal.commContent || '—'}</Descriptions.Item>
              <Descriptions.Item label="服务地址" span={2}>
                {serviceAddr?.address || '未解析'}（来源：{serviceAddr?.source || '—'}；{serviceReachable ? '可达' : '不可用'}）
              </Descriptions.Item>
            </Descriptions>
          </Space>
        ) : <ConsumeEmpty text="暂无生物识别考勤机" />}
      </Card>
      {detailTerminal ? (
        <Card className="table-card" title="最近批次" styles={{ body: { padding: 0 } }}>
          <Table size="small" rowKey="logId" pagination={false}
            dataSource={detailBatches.length > 0 ? detailBatches : (detailTerminal.lastBatch ? [detailTerminal.lastBatch as Row] : [])}
            columns={[
              { title: '批次号', dataIndex: 'batchNo', width: 195 },
              { title: '操作', dataIndex: 'opTypeText', width: 120 },
              { title: '结果', key: 'c', width: 105, render: (_, r: Row) => `${intText(r.successCount)} / ${intText(r.personTotal)}` },
              { title: '状态', key: 'st', width: 100, render: (_, r: Row) => <JobStatusTag status={r.status} statusText={r.statusText} /> },
              { title: '开始时间', dataIndex: 'startTime', width: 160, render: (v?: string) => formatTime(v) },
              { title: '说明', dataIndex: 'detailMessage', ellipsis: true },
            ]} />
        </Card>
      ) : null}
    </Space>
  );

  const renderActionBody = () => {
    switch (action) {
      case 'upload':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Radio.Group value={scopeMode} optionType="button"
              onChange={(e) => { setScopeMode(e.target.value); setScope(null); void runPreview(e.target.value); }}
              options={[{ value: 'all', label: '全部在册人员' }, { value: 'dept', label: '按部门' }, { value: 'persons', label: '已勾选人员' }]} />
            {scopeMode === 'dept' ? (
              <ConsumeDeptSelect
                value={cardDeptId}
                onChange={(deptId) => { setCardDeptId(deptId); setScope(null); void runPreview('dept', deptId); }}
                width="100%"
              />
            ) : null}
            <Space size={12}>
              <Switch checked={increment} disabled={scopeMode !== 'all'} onChange={setIncrement} />
              <Typography.Text>增量下发（ConsumeAndSvr mode=2，只发变化人员）；按部门或按人勾选时逐人强制下发</Typography.Text>
            </Space>
            <Typography.Text type="secondary">预演以第一台勾选终端为准；确认后对全部勾选终端逐台受理。</Typography.Text>
            {scopeLoading ? <Spin /> : scope ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space size={16} wrap>
                  <span>范围内 <b>{intText(scope.targetCount)}</b> 人</span>
                  <span>排除离职 <b>{intText(scope.excludedLeft)}</b> 人</span>
                  <span>其中无生物模板/卡号 <b>{intText(scope.excludedNoTemplate)}</b> 人</span>
                </Space>
                {scope.warning ? <Alert type="warning" showIcon message={scope.warning} /> : null}
                <Table size="small" rowKey="mocNo" pagination={false} scroll={{ y: 180 }} dataSource={scope.mocs || []}
                  columns={[
                    { title: '机号', dataIndex: 'mocNo', width: 90 },
                    { title: '名称', dataIndex: 'mocName', width: 130 },
                    { title: '新增/更新', key: 'nu', width: 105, render: (_, r: Row) => `${intText(r.newCount)} / ${intText(r.updateCount)}` },
                    { title: '可下发', dataIndex: 'canSync', width: 90, render: (v: boolean) => (v ? <Tag color="green">是</Tag> : <Tag color="red">否</Tag>) },
                    { title: '提示', key: 'tip', render: (_, r: Row) => [r.overCapacity ? '超出容量！' : '', r.running ? '有批次执行中！' : '', r.recentCsSyncWarning || ''].filter(Boolean).join('；') || '—' },
                  ]} />
              </Space>
            ) : <Typography.Text type="secondary">暂无预演结果</Typography.Text>}
          </Space>
        );
      case 'downloadPersons':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Radio.Group value={downloadAll ? 'all' : 'persons'} onChange={(e) => setDownloadAll(e.target.value === 'all')}
              optionType="button" options={[{ value: 'persons', label: `已勾选人员（${checkedPersons.length}）` }, { value: 'all', label: '下载全部人员' }]} />
            <Typography.Text type="secondary">经 ConsumeAndSvr 采集终端人员与特征值，结果记入「下发批次」；终端不支持的型号会返回明确失败原因。</Typography.Text>
          </Space>
        );
      case 'collectOffline':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert type="info" showIcon
              message="调用 ConsumeAndSvr 的「下载脱机记录」功能，逐台采集考勤机离线刷卡记录并写入 KQ_Download（Data_Flag=0，待整理）。" />
            <Typography.Text>作用于已勾选终端：{checkedMocs.join('、') || '（未勾选）'}</Typography.Text>
            <div>
              <div style={{ marginBottom: 6 }}>参考日期区间（可选，用于区间校验与留痕）：</div>
              <DatePicker.RangePicker style={{ width: '100%' }} value={collectRange}
                onChange={(v) => setCollectRange(v && v[0] && v[1] ? [v[0], v[1]] : null)} />
            </div>
            <Typography.Text type="warning">采集完成后系统不会自动整理。整理会按日重建刷卡串，请确认后在「考勤数据导入与整理」执行。</Typography.Text>
          </Space>
        );
      case 'delete':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Paragraph type="warning" style={{ margin: 0 }}>
              从指定终端删除勾选的 {checkedPersons.length} 人；库内 ST_Fingerprint 模板、人员档案与考勤记录均保留。
            </Typography.Paragraph>
            <Space wrap>
              <span>目标设备：</span>
              <Select style={{ width: 260 }} disabled={Boolean(rmStep1?.confirmToken)} value={deleteMocNo || undefined}
                onChange={setDeleteMocNo} options={deviceOptions} />
            </Space>
            {!rmStep1?.confirmToken ? (
              <Typography.Text type="secondary">第一步将生成删除清单与确认令牌，第二步输入清单首人编号后才会下发。</Typography.Text>
            ) : (
              <>
                <Alert type="info" showIcon message={rmStep1.confirmNoHint} description={`令牌有效期至：${rmStep1.expiresAt || '—'}；${rmStep1.note || ''}`} />
                <Table size="small" rowKey="personId" pagination={{ pageSize: 5 }} dataSource={rmStep1.persons || []}
                  columns={[
                    { title: '人员编号', dataIndex: 'personNo' },
                    { title: '姓名', dataIndex: 'personName' },
                    { title: '卡号', dataIndex: 'cardNo', render: (v?: string) => v || '-' },
                  ]} />
                <div>
                  <div style={{ marginBottom: 6 }}>请输入清单第 1 个人员的人员编号以确认删除：</div>
                  <Input style={{ width: 300 }} value={confirmText} onChange={(e) => setConfirmText(e.target.value)}
                    placeholder={`请输入：${rmStep1.persons?.[0]?.personNo || ''}`} />
                </div>
              </>
            )}
          </Space>
        );
      case 'clear':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Paragraph type="warning" style={{ margin: 0 }}>
              清空后终端上没有可用人员，直到重新下发；库内 ST_Fingerprint 模板保留。请为每台终端输入其机号以确认：
            </Typography.Paragraph>
            {selectedDevices.map((d) => (
              <Input key={String(d.mocNo)} addonBefore={`${d.mocNo} ${d.mocName ?? ''}`.trim()}
                placeholder={`输入 ${d.mocNo} 确认`} value={confirmMap[String(d.mocNo)] ?? ''}
                onChange={(e) => setConfirmMap((prev) => ({ ...prev, [String(d.mocNo)]: e.target.value }))} />
            ))}
          </Space>
        );
      case 'unenroll':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Paragraph type="warning" style={{ margin: 0 }}>
              注销后库内特征标记为删除（IS_Del=1，卡模板除外）
              {serviceReachable && checkedMocs.length > 0 ? `，并同步删除 ${checkedMocs.length} 台终端上的特征` : '，不删除终端上的特征（ConsumeAndSvr 不可用或未勾选终端）'}。
            </Typography.Paragraph>
            <Typography.Text>请输入「注销」两字以确认：</Typography.Text>
            <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="注销" />
          </Space>
        );
      case 'userType':
        return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Text>对勾选的 {checkedPersons.length} 人设置终端机权限：</Typography.Text>
            <Select style={{ width: 220 }} value={userType} onChange={setUserType} options={USER_TYPE_OPTIONS} />
            <Typography.Text type="secondary">权限写在 ST_Fingerprint.User_type，随下次名单下发生效。</Typography.Text>
          </Space>
        );
      default:
        return null;
    }
  };

  return (
    <div className="system-page biometric-device-layout">
      <aside>
        <Card className="system-context-card" styles={{ body: { padding: 14 } }}
          extra={<Tooltip title="刷新终端"><Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => void loadDevices()} /></Tooltip>}>
          <p className="system-context-title">生物识别考勤机（KQ_MocType 4–9） · 联机 {onlineCount}/{devices.length}</p>
          <Input allowClear size="small" className="system-context-search" prefix={<SearchOutlined />}
            placeholder="搜索编号 / 名称 / IP" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          <Space size={8} style={{ marginBottom: 6 }}>
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setCheckedMocs(devices.map((d) => String(d.mocNo)))}>全选</Button>
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setCheckedMocs([])}>全清</Button>
            <Typography.Text type="secondary">已选 {checkedMocs.length} 台</Typography.Text>
          </Space>
          <div className="system-context-list">
            <Spin spinning={deviceLoading}>
              {devices.length === 0 ? <ConsumeEmpty text="暂无生物识别考勤机" /> : devices.map((d) => {
                const mocNo = String(d.mocNo);
                const checked = checkedMocs.includes(mocNo);
                const online = Number(d.commStatus) === 1;
                return (
                  <div key={mocNo}
                    className={`system-context-item consume-device-item${mocNo === activeMoc ? ' is-active' : ''}`}
                    role="button" tabIndex={0} onClick={() => setActiveMoc(mocNo)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setActiveMoc(mocNo); }}>
                    <Checkbox checked={checked} onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setCheckedMocs((prev) => (e.target.checked ? [...prev, mocNo] : prev.filter((x) => x !== mocNo)))} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>
                        {d.mocName || mocNo}
                        {d.syncing ? <Tag color="processing">下发中</Tag> : null}
                        {online ? <Tag color="green">联机</Tag> : <Tag>脱机</Tag>}
                      </strong>
                      <span>{mocNo} · {d.mocTypeText}</span>
                      {d.downloadTime ? <span>上次 {formatTime(d.downloadTime)}</span> : null}
                    </div>
                  </div>
                );
              })}
            </Spin>
          </div>
        </Card>
      </aside>

      <section className="system-workspace">
        <ConsumePageHeader
          title="生物识别考勤机管理"
          description={'库中人员/模板与考勤机的下发、采集与清洗，以及脱机刷卡记录下载；BS 不直连终端，统一经 ConsumeAndSvr 通道\n勾选终端后执行动作；下载脱机记录写入 KQ_Download，须再执行「考勤数据导入与整理」'}
          extra={<Space><Tag color="blue">人员 {intText(personTotal)}</Tag><Tag color="green">联机 {onlineCount}</Tag><Tag>终端 {devices.length}</Tag></Space>}
        />

        <ConsumeHint items={[
          !serviceReachable ? `ConsumeAndSvr 通讯服务不可用：${serviceAddr?.message || '正在检测服务地址…'}（${serviceAddr?.address || '未解析'}），下发与采集已禁用` : null,
          checkedMocs.length === 0 ? '尚未勾选终端：所有设备动作都需要先在左侧勾选终端' : null,
          selectedDevices.some((d) => d.syncing) ? '有终端存在进行中的批次，同一终端同一时刻只允许一个批次' : null,
        ]} />

        {!canWrite ? <Alert style={{ marginBottom: 12 }} type="warning" showIcon message="当前为历史账套（只读），下发、删除、清空与下载脱机记录已禁用；设备与批次日志仍可查看。" /> : null}

        <Tabs activeKey={activeTab} onChange={setActiveTab} items={[
          { key: 'setting', label: '生物识别信息设置', children: renderSettingTab() },
          { key: 'nameLogs', label: '名单下传日志', children: renderNameLogTab() },
          { key: 'batches', label: '下发批次', children: renderBatchTab() },
          { key: 'detail', label: '设备详情', children: renderDetailTab() },
        ]} />
      </section>

      {/* 统一动作受理弹窗 */}
      <Modal title={action ? actionTitle[action] : ''} open={action !== null} onCancel={() => setAction(null)}
        onOk={() => void runAction()} confirmLoading={actionBusy}
        okText={action === 'delete' && !rmStep1?.confirmToken ? '第一步：生成删除清单' : '确认执行'}
        width={action === 'upload' ? 760 : 560} destroyOnClose>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary">作用于已勾选终端：{checkedMocs.length > 0 ? checkedMocs.join('、') : '（未勾选）'}</Typography.Text>
          {checkedPersonRows.length > 0 && action !== 'collectOffline' ? (
            <Typography.Text type="secondary">
              已勾选人员：{checkedPersonRows.slice(0, 6).map((r) => `${r.personNo || ''} ${r.personName || ''}`.trim()).join('、')}
              {checkedPersonRows.length > 6 ? ` 等 ${checkedPersonRows.length} 人` : ''}
            </Typography.Text>
          ) : null}
          {renderActionBody()}
        </Space>
      </Modal>

      {/* 批次详情 */}
      <Modal title={detailRow ? `批次详情：${detailRow.batchNo || ''}` : '批次详情'} open={detailOpen}
        onCancel={() => setDetailOpen(false)} width={640}
        footer={<Space>
          <Button onClick={() => setDetailOpen(false)}>关闭</Button>
          {detailRow && detailRow.failCount > 0 && canSync ? (
            <Button type="primary" icon={<UndoOutlined />} onClick={() => void retryBatch(detailRow)}>重试失败人员</Button>
          ) : null}
        </Space>}>
        {detailRow ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} items={[
              { key: 'moc', label: '设备', children: `${detailRow.mocNo ?? '-'} ${detailRow.mocName ?? ''}` },
              { key: 'op', label: '操作', children: detailRow.opTypeText || '-' },
              { key: 'total', label: '人数', children: intText(detailRow.personTotal) },
              { key: 'res', label: '成功/失败', children: `${intText(detailRow.successCount)} / ${intText(detailRow.failCount)}` },
              { key: 'start', label: '开始', children: formatTime(detailRow.startTime) },
              { key: 'end', label: '结束', children: detailRow.running ? '进行中' : formatTime(detailRow.endTime) },
              { key: 'user', label: '操作人', children: detailRow.operator || '-' },
            ]} />
            <div>
              <Typography.Text type="secondary">回执详情：</Typography.Text>
              <ReceiptDetail raw={detailRow.resultDetail} />
            </div>
          </Space>
        ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未选择批次" />}
      </Modal>

      {/* 逐台执行结果 */}
      <Modal title={actionResult ? `执行结果：${actionResult.title}` : '执行结果'} open={resultOpen}
        onCancel={() => setResultOpen(false)} width={760}
        footer={<Space>
          {actionResult?.manifestFile ? (
            <Button icon={<DownloadOutlined />} onClick={() => void dataApi.bioManifestDownload(String(actionResult.manifestFile))
              .then(() => message.success('清单已下载')).catch((e) => message.error(errText(e, '清单下载失败')))}>下载清单</Button>
          ) : null}
          <Button onClick={() => { setResultOpen(false); setBatchPage(1); setActiveTab('batches'); void loadBatches(); }}>查看批次</Button>
          {actionResult?.kind === 'collectOffline' ? (
            <Button type="primary" onClick={() => { setResultOpen(false); navigate('/attendance/download'); }}>去整理</Button>
          ) : <Button type="primary" onClick={() => setResultOpen(false)}>知道了</Button>}
        </Space>} destroyOnClose>
        {actionResult ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Typography.Text type="secondary">{actionResult.summary}</Typography.Text>
            {actionResult.rows.length > 0 ? (
              <Table size="small" rowKey={(r, i) => `${r?.mocNo || 'row'}-${i}`} dataSource={actionResult.rows} pagination={false}
                scroll={{ y: 360 }}
                columns={[
                  { title: '终端', dataIndex: 'mocNo', width: 110, render: (v?: string) => v || '-' },
                  { title: '结果', dataIndex: 'ok', width: 90, render: (ok: boolean, r?: ActionResultRow) =>
                    (ok ? (r?.running ? <Tag color="processing">执行中</Tag> : <Tag color="green">成功</Tag>) : <Tag color="red">失败</Tag>) },
                  { title: '人数', dataIndex: 'personTotal', width: 80, align: 'right', render: (v?: number) => (v == null ? '-' : intText(v)) },
                  { title: '批次号', dataIndex: 'batchNo', width: 185, render: (v?: string) => v || '-' },
                  { title: '说明', dataIndex: 'message', render: (v?: string, r?: ActionResultRow) => (r?.running ? `${v || ''}（进行中）` : v || '-') },
                ]} />
            ) : <Typography.Text type="secondary">本次操作无逐台终端结果。</Typography.Text>}
            <Typography.Text type="secondary">异步批次可在「下发批次」页签查看进度与结果；下载脱机记录完成后请手动执行数据整理。</Typography.Text>
          </Space>
        ) : null}
      </Modal>
    </div>
  );
}

export default function BiometricPage() {
  return <AttendanceGuard><BiometricContent /></AttendanceGuard>;
}
