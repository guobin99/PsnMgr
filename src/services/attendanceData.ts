import type { AxiosRequestConfig } from 'axios';
import { request } from './http';
import * as httpNs from './http';
import { getKqAccount } from './attendance';

/**
 * 考勤管理-考勤数据（6 模块）与统计报表（日报/月报/年报）接口封装。
 * 三前端共用同一份服务层：Demo 通过 axios adapter 在内存中应答相同路径与信封结构。
 * 约定：
 *  - 账套上下文通过请求头 X-KQ-Account 传递；history 接口支持 accountOverride 指定要查看的历史账套。
 *  - GET 查询中的数组参数（deptIds/personIds/accounts/columns）统一拼成逗号分隔字符串，匹配后端 KqFilterBinder。
 *  - 文件导出统一走原始 axios 实例 + responseType='blob'，按 Content-Type 判断返回的是二进制流还是 {jobId} 异步信封。
 */
type Row = Record<string, any>;
type Method = 'get' | 'post' | 'put' | 'delete';

const DATA_BASE = '/attendance/data';
const REPORT_BASE = '/attendance/reports';
const SUCCESS_CODES = new Set<string | number>([0, 200, '0', '200', 'SUCCESS', 'OK']);

export interface AsyncOrFileResult {
  async: boolean;
  jobId?: string;
  job?: Row;
  fileName?: string;
  data?: any;
}

export type BizError = Error & { code?: string | number; status?: number; data?: any };

export function makeBizError(message: string, code?: string | number, status?: number, data?: any): BizError {
  const err = new Error(message || '操作失败，请稍后重试') as BizError;
  err.code = code;
  err.status = status;
  err.data = data;
  return err;
}

function rawClient(): any {
  const mod = httpNs as any;
  // DS 提供 blobClient（返回完整 AxiosResponse）；PsnMgr/Demo 的默认导出即为原始 axios 实例
  return mod.blobClient || mod.default;
}

export function cleanParams(params?: Row): Row | undefined {
  if (!params) return undefined;
  const out: Row = {};
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    if (v === '' && k !== 'accounts') return;
    if (Array.isArray(v)) {
      if (v.length === 0) return;
      out[k] = v.join(',');
    } else if (typeof v === 'boolean') {
      out[k] = v ? 'true' : 'false';
    } else {
      out[k] = v;
    }
  });
  return Object.keys(out).length ? out : undefined;
}

async function call<T = any>(method: Method, base: string, url: string, opts: { data?: unknown; params?: Row; account?: string | null; timeout?: number } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const acct = opts.account === undefined ? getKqAccount() : opts.account;
  if (acct) headers['X-KQ-Account'] = acct;
  return request<T>({
    url: `${base}${url}`,
    method,
    data: opts.data,
    params: method === 'get' ? cleanParams(opts.params) : opts.params,
    headers,
    timeout: opts.timeout ?? 180000,
  } as AxiosRequestConfig);
}

export function fileNameFromHeader(header: unknown, fallback: string): string {
  if (!header) return fallback;
  const str = String(header);
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(str);
  if (star) {
    try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* 忽略 */ }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(str);
  if (plain) return plain[1].trim();
  return fallback;
}

export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** CSV 文本转带 BOM 的 Blob（Excel 打开不乱码） */
export function buildCsvBlob(headers: string[], rows: Array<Array<unknown>>): Blob {
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n');
  return new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
}

/** 统一文件请求：同步返回二进制时直接触发浏览器下载；若返回 JSON 且含 jobId 则交给调用方做异步作业轮询 */
async function fileRequest(opts: { url: string; method: 'get' | 'post'; data?: unknown; params?: Row; fallbackName: string; account?: string | null }): Promise<AsyncOrFileResult> {
  const headers: Record<string, string> = {};
  const acct = opts.account === undefined ? getKqAccount() : opts.account;
  if (acct) headers['X-KQ-Account'] = acct;
  const resp = await rawClient().request({
    url: opts.url,
    method: opts.method,
    data: opts.data,
    params: opts.method === 'get' ? cleanParams(opts.params) : opts.params,
    responseType: 'blob',
    timeout: 180000,
    validateStatus: () => true,
    headers,
  });
  const rawData = resp?.data;
  const blob: Blob = rawData instanceof Blob ? rawData : new Blob([rawData ?? ''], { type: String(resp?.headers?.['content-type'] || '') });
  const ct = String(resp?.headers?.['content-type'] || blob.type || '');
  if (ct.includes('application/json') || resp?.status >= 400) {
    const text = await blob.text();
    let env: Row = {};
    try { env = JSON.parse(text); } catch { env = { message: text || `文件请求失败（HTTP ${resp?.status}）` }; }
    const code = env.code ?? env.Code;
    if (resp.status < 400 && (code === undefined || SUCCESS_CODES.has(code))) {
      const data = (env.data ?? env.Data) as Row;
      if (data && typeof data === 'object' && data.jobId) {
        return { async: true, jobId: String(data.jobId), job: data };
      }
      return { async: false, data };
    }
    throw makeBizError(env.message || env.Message || `请求失败（HTTP ${resp.status}）`, code, resp.status, env.data ?? env.Data);
  }
  const fileName = fileNameFromHeader(resp?.headers?.['content-disposition'], opts.fallbackName);
  triggerDownload(blob, fileName);
  return { async: false, fileName };
}

async function importFile(file: File | null | undefined, content: string | undefined, preview: boolean, formatConfig?: Row | null): Promise<Row> {
  const fd = new FormData();
  if (file) {
    fd.append('file', file);
    fd.append('fileName', file.name);
  }
  if (content && content.trim()) fd.append('content', content);
  if (formatConfig) fd.append('formatConfig', JSON.stringify(formatConfig));
  const acct = getKqAccount();
  const headers: Record<string, any> = { 'Content-Type': undefined };
  if (acct) headers['X-KQ-Account'] = acct;
  return request<Row>({
    url: `${DATA_BASE}/download/import`,
    method: 'post',
    params: { preview },
    data: fd,
    headers,
    timeout: 180000,
  });
}

/* ==================== 考勤数据（/api/attendance/data） ==================== */

export const dataApi = {
  meta: () => call<Row>('get', DATA_BASE, '/meta'),

  serviceStatus: () => call<Row>('get', DATA_BASE, '/download/service-status'),
  importPreview: (file?: File | null, content?: string, formatConfig?: Row | null) => importFile(file, content, true, formatConfig),
  importRun: (file?: File | null, content?: string, formatConfig?: Row | null) => importFile(file, content, false, formatConfig),
  getImportFormat: () => call<Row>('get', DATA_BASE, '/download/import-format'),
  saveImportFormat: (formatConfig: Row) => call<Row>('post', DATA_BASE, '/download/import-format', { data: formatConfig }),
  dealPreview: (dateBgn: string, dateEnd: string) => call<Row>('post', DATA_BASE, '/download/deal/preview', { data: { dateBgn, dateEnd } }),
  deal: (dateBgn: string, dateEnd: string, previewToken?: string) =>
    call<Row>('post', DATA_BASE, '/download/deal', { data: { dateBgn, dateEnd, previewToken, confirm: true } }),
  downloadRecords: (params: Row = {}, page = 1, pageSize = 20) =>
    call<Row>('get', DATA_BASE, '/download/records', { params: { ...params, page, pageSize } }),
  downloadJobs: (mode?: string, page = 1, pageSize = 20) =>
    call<Row>('get', DATA_BASE, '/download/jobs', { params: { mode, page, pageSize } }),

  raw: (params: Row = {}, page = 1, pageSize = 20) => call<Row>('get', DATA_BASE, '/raw', { params: { ...params, page, pageSize } }),
  rawSummary: (params: Row = {}) => call<Row>('get', DATA_BASE, '/raw/summary', { params }),
  rawByPerson: (opts: { personId?: number; cardNo?: string; date: string }, account?: string | null) =>
    call<Row>('get', DATA_BASE, '/raw/by-person', { params: opts, account }),
  rawExport: (filter: Row = {}) => call<Row>('post', DATA_BASE, '/raw/export', { data: filter }),

  inout: (params: Row = {}, page = 1, pageSize = 20) => call<Row>('get', DATA_BASE, '/inout', { params: { ...params, page, pageSize } }),
  inoutSummary: (params: Row = {}) => call<Row>('get', DATA_BASE, '/inout/summary', { params }),
  inoutExport: (filter: Row = {}) => call<Row>('post', DATA_BASE, '/inout/export', { data: filter }),
  inoutRebuild: (dateBgn: string, dateEnd: string, previewToken?: string) =>
    call<Row>('post', DATA_BASE, '/inout/rebuild', { data: { dateBgn, dateEnd, previewToken, confirm: true } }),

  daily: (params: Row = {}, page = 1, pageSize = 20) => call<Row>('get', DATA_BASE, '/daily', { params: { ...params, page, pageSize } }),
  dailySummary: (params: Row = {}) => call<Row>('get', DATA_BASE, '/daily/summary', { params }),
  dailyCalcPreview: (req: Row) => call<Row>('post', DATA_BASE, '/daily/calc/preview', { data: req }),
  dailyCalcCreate: (req: Row) => call<Row>('post', DATA_BASE, '/daily/calc', { data: { ...req, confirm: true } }),
  dailyExport: (filter: Row = {}) => call<Row>('post', DATA_BASE, '/daily/export', { data: filter }),

  historyAccounts: () => call<Row>('get', DATA_BASE, '/history/accounts', { account: null }),
  historyDaily: (params: Row, accountCode: string, page = 1, pageSize = 20) =>
    call<Row>('get', DATA_BASE, '/history/daily', { params: { ...params, page, pageSize }, account: accountCode }),
  historyPersonDay: (personId: number, date: string, accountCode: string) =>
    call<Row>('get', DATA_BASE, '/history/person-day', { params: { personId, date }, account: accountCode }),
  historyExport: (filter: Row, accountCode: string) => call<Row>('post', DATA_BASE, '/history/export', { data: filter, account: accountCode }),

  bioTerminals: (params: Row = {}) => call<Row>('get', DATA_BASE, '/biometric/terminals', { params }),
  bioTerminalDetail: (mocNo: string) => call<Row>('get', DATA_BASE, `/biometric/terminals/${encodeURIComponent(mocNo)}`),
  bioPersons: (params: Row = {}) => call<Row>('get', DATA_BASE, '/biometric/persons', { params }),
  bioSyncPreview: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/sync/preview', { data: req }),
  bioSync: (mocNo: string, req: Row) => call<Row>('post', DATA_BASE, `/biometric/terminals/${encodeURIComponent(mocNo)}/sync`, { data: { ...req, mocNo } }),
  bioBatchSync: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/terminals/batch-sync', { data: req }),
  bioLogs: (params: Row = {}) => call<Row>('get', DATA_BASE, '/biometric/logs', { params }),
  bioReadback: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/readback', { data: req }),
  bioCollectOffline: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/collect-offline', { data: req }),
  bioDownloadPersons: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/download-persons', { data: req }),
  bioClear: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/clear', { data: req }),
  bioRemove: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/remove', { data: req }),
  bioUnenroll: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/persons/unenroll', { data: req }),
  bioSetUserType: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/persons/user-type', { data: req }),
  bioNameLogs: (params: Row = {}) => call<Row>('get', DATA_BASE, '/biometric/name-logs', { params }),
  bioNameRetry: (req: Row) => call<Row>('post', DATA_BASE, '/biometric/name-logs/retry', { data: req }),
  bioManifestDownload: (fileName: string) =>
    fileRequest({ url: `${DATA_BASE}/jobs/file/${encodeURIComponent(fileName)}`, method: 'get', fallbackName: fileName }),

  getJob: (jobId: string) => call<Row>('get', DATA_BASE, `/jobs/${encodeURIComponent(jobId)}`),
  cancelJob: (jobId: string) => call<Row>('post', DATA_BASE, `/jobs/${encodeURIComponent(jobId)}/cancel`, { data: {} }),
  downloadJob: (jobId: string, fallbackName = '导出文件.csv') =>
    fileRequest({ url: `${DATA_BASE}/jobs/${encodeURIComponent(jobId)}/download`, method: 'get', fallbackName }),
};

/* ==================== 统计报表（/api/attendance/reports） ==================== */

export const reportApi = {
  dailyList: (params: Row = {}) => call<Row>('get', REPORT_BASE, '/daily', { params }),
  dailyPersonDay: (personId: number, date: string) =>
    call<Row>('get', REPORT_BASE, '/daily/person-day', { params: { personId, date } }),
  dailyExport: (filter: Row = {}) =>
    fileRequest({ url: `${REPORT_BASE}/daily/export`, method: 'post', data: filter, fallbackName: `考勤日报表_${filter.dateBgn || ''}_${filter.dateEnd || ''}.xlsx` }),
  dailySnapshot: (filter: Row = {}) => call<Row>('post', REPORT_BASE, '/daily/snapshot', { data: filter }),

  monthlyList: (params: Row = {}) => call<Row>('get', REPORT_BASE, '/monthly', { params }),
  monthlyDetail: (personId: number) => call<Row>('get', REPORT_BASE, `/monthly/${personId}`),
  monthlyAdjustLogs: (params: Row = {}) => call<Row>('get', REPORT_BASE, '/monthly/adjust-logs', { params }),
  monthlyCalcPreview: (req: Row) => call<Row>('post', REPORT_BASE, '/monthly/calc/preview', { data: req }),
  monthlyCalc: (req: Row) => call<Row>('post', REPORT_BASE, '/monthly/calc', { data: { ...req, confirm: true } }),
  monthlyAdjust: (req: Row) => call<Row>('post', REPORT_BASE, '/monthly/adjust', { data: req }),
  monthlyExport: (filter: Row = {}) =>
    fileRequest({ url: `${REPORT_BASE}/monthly/export`, method: 'post', data: filter, fallbackName: `考勤月报表_${filter.month || ''}.xlsx` }),
  monthlySnapshot: (filter: Row = {}) => call<Row>('post', REPORT_BASE, '/monthly/snapshot', { data: filter }),

  yearlyList: (params: Row = {}) => {
    const p: Row = { ...params };
    if (Array.isArray(p.accounts)) p.accounts = p.accounts.join(',');
    return call<Row>('get', REPORT_BASE, '/yearly', { params: p });
  },
  yearlyAccounts: () => call<Row>('get', REPORT_BASE, '/yearly/accounts'),
  yearlyTotalPreview: (accounts: string[]) => call<Row>('post', REPORT_BASE, '/yearly/total/preview', { data: { accounts } }),
  yearlyTotal: (accounts: string[]) => call<Row>('post', REPORT_BASE, '/yearly/total', { data: { accounts, confirm: true } }),
  yearlyExport: (filter: Row = {}) => {
    const body: Row = { ...filter };
    if (body.accounts && !Array.isArray(body.accounts)) body.accounts = String(body.accounts).split(',');
    const acctTag = Array.isArray(filter.accounts) && filter.accounts.length ? filter.accounts.slice(0, 3).join('-') + (filter.accounts.length > 3 ? '等' : '') : '全部';
    return fileRequest({ url: `${REPORT_BASE}/yearly/export`, method: 'post', data: body, fallbackName: `考勤年报表_${acctTag}.xlsx` });
  },
  yearlySnapshot: (filter: Row = {}) => call<Row>('post', REPORT_BASE, '/yearly/snapshot', { data: filter }),

  snapshots: (reportType?: string, page = 1, pageSize = 50) =>
    call<Row>('get', REPORT_BASE, '/snapshots', { params: { reportType, page, pageSize } }),
  snapshotDownload: (snapshotId: number, fallbackName = `快照_${snapshotId}.csv`) =>
    fileRequest({ url: `${REPORT_BASE}/snapshots/${snapshotId}/download`, method: 'get', fallbackName }),

  getJob: (jobId: string) => call<Row>('get', REPORT_BASE, `/jobs/${encodeURIComponent(jobId)}`),
  cancelJob: (jobId: string) => call<Row>('post', REPORT_BASE, `/jobs/${encodeURIComponent(jobId)}/cancel`, { data: {} }),
  downloadJob: (jobId: string, fallbackName = '报表导出.xlsx') =>
    fileRequest({ url: `${REPORT_BASE}/jobs/${encodeURIComponent(jobId)}/download`, method: 'get', fallbackName }),
};
