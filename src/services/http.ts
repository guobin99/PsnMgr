import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import { readText, STORAGE_KEYS } from '@/utils/storage';

/** 全局未授权事件：任一接口 401 时派发一次，由会话上下文统一清理 */
export const UNAUTHORIZED_EVENT = 'psnmgr:unauthorized';

/** 模块被停用事件：接口返回 40303 时派发，由模块上下文刷新启用清单 */
export const MODULE_DISABLED_EVENT = 'psnmgr:module-disabled';

const SUCCESS_CODES: Array<string | number> = [0, 200, '0', '200', 'SUCCESS', 'OK'];

export class ApiError extends Error {
  code?: string | number;

  status?: number;

  /** 后端业务错误携带的 data（如 40980 needConfirm） */
  data?: unknown;

  /** 网络层异常（超时、断网、服务未启动），演示登录回退据此判定 */
  network: boolean;

  constructor(message: string, options: { code?: string | number; status?: number; network?: boolean; data?: unknown } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = options.code;
    this.status = options.status;
    this.network = options.network ?? false;
    this.data = options.data;
  }
}

const client = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  timeout: 20000,
  headers: { 'Content-Type': 'application/json' },
});

/** 批量登记/作业查询可能逐条写库，放宽超时避免被全局 20 秒误判为“网络异常” */
const LONG_TIMEOUT_PATH = /\/batch(?:\/|$)|\/batch-jobs(?:\/|$)/i;
const LONG_TIMEOUT_MS = 180000;

client.interceptors.request.use((config) => {
  const token = readText(STORAGE_KEYS.token);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  if (LONG_TIMEOUT_PATH.test(config.url || '')) config.timeout = LONG_TIMEOUT_MS;
  return config;
});

/** ASP.NET Core 框架级模型校验英文提示转中文，避免直接暴露 "The req field is required." */
function localizeValidation(msg: string): string {
  const t = msg.trim();
  if (/A non-empty request body is required/i.test(t)) return '请求内容为空，请重新点击操作或检查网络后重试';
  const m = /^The (.+) field is required\.?$/i.exec(t);
  if (m) return `缺少必填参数 ${m[1]}，请重新提交`;
  if (/The JSON value could not be converted to/i.test(t)) return '请求参数格式有误（存在无效的人员或部门编号），请重新选择后重试';
  return t;
}

/** 从后端错误体提取可读信息：兼容 Api 信封(message)、Web API 2(Message/MessageDetail)、ValidationProblemDetails(errors/title/detail) */
function extractServerMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback;
  const data = body as {
    message?: unknown;
    Message?: unknown;
    MessageDetail?: unknown;
    title?: unknown;
    detail?: unknown;
    errors?: Record<string, string[] | string>;
  };
  if (typeof data.message === 'string' && data.message.trim()) return data.message;
  // .NET Framework(Web API 2) 的框架级错误体是 PascalCase 的 Message / MessageDetail
  if (typeof data.Message === 'string' && data.Message.trim()) {
    const message = data.Message.trim();
    const detail = typeof data.MessageDetail === 'string' ? data.MessageDetail.trim() : '';
    return detail ? `${message}（${detail}）` : message;
  }
  if (data.errors && typeof data.errors === 'object') {
    for (const value of Object.values(data.errors)) {
      if (Array.isArray(value) && value.length && typeof value[0] === 'string' && value[0].trim()) return localizeValidation(value[0]);
      if (typeof value === 'string' && value.trim()) return localizeValidation(value);
    }
  }
  if (typeof data.detail === 'string' && data.detail.trim()) return localizeValidation(data.detail);
  if (typeof data.title === 'string' && data.title.trim()) return localizeValidation(data.title);
  return fallback;
}

function normalizeError(error: unknown): ApiError {
  const axiosError = error as AxiosError<{ message?: string; code?: string | number }>;
  const isTimeout = axiosError.code === 'ECONNABORTED' || axiosError.code === 'ETIMEDOUT'
    || (typeof axiosError.message === 'string' && /timeout/i.test(axiosError.message));
  if (!axiosError.response) {
    if (isTimeout) {
      return new ApiError('请求超时，服务端可能仍在执行或已完成写入，请刷新列表确认结果后再试', {
        code: 'CLIENT_TIMEOUT', status: 408, network: true,
      });
    }
    return new ApiError('网络异常或服务不可用，请稍后重试', { network: true });
  }
  const status = axiosError.response.status;
  if (status === 502 || status === 503 || status === 504) {
    return new ApiError('服务未启动或暂不可用，请稍后重试', { status, network: true });
  }
  if (status === 401) {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
    return new ApiError('登录状态已失效，请重新登录', { status, network: false });
  }
  const bizCode = (axiosError.response.data as { code?: string | number } | undefined)?.code;
  const bizData = (axiosError.response.data as { data?: unknown } | undefined)?.data;
  if (status === 403) {
    const body = axiosError.response.data;
    // 模块停用属于配置态，不应提示成“无权限”；同时刷新模块清单让菜单立即收敛
    if (String(body?.code) === '40303') {
      window.dispatchEvent(new CustomEvent(MODULE_DISABLED_EVENT));
      return new ApiError(extractServerMessage(body, '模块未启用'), { code: '40303', status, network: false, data: bizData });
    }
    return new ApiError(extractServerMessage(body, '无权限访问该资源'), { code: bizCode, status, network: false, data: bizData });
  }
  return new ApiError(
    extractServerMessage(axiosError.response.data, '服务返回异常，请稍后重试'),
    { code: bizCode, status, network: false, data: bizData },
  );
}

client.interceptors.response.use(
  (response) => response,
  (error) => Promise.reject(normalizeError(error)),
);

interface ResponseBody<T> {
  code?: string | number;
  message?: string;
  data?: T;
}

/** 统一返回体解包：只依 code 判定成功，异常统一抛出 ApiError */
export async function request<T>(config: AxiosRequestConfig): Promise<T> {
  const response = await client.request<ResponseBody<T> | T>(config);
  const body = response.data;
  if (body && typeof body === 'object' && 'code' in (body as ResponseBody<T>)) {
    const envelope = body as ResponseBody<T>;
    if (!SUCCESS_CODES.includes(envelope.code as string | number)) {
      throw new ApiError(extractServerMessage(body, '服务返回异常，请稍后重试'), { code: envelope.code, status: response.status, data: envelope.data });
    }
    return envelope.data as T;
  }
  return body as T;
}

export default client;
