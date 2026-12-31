/** 考勤文件导入自定义格式：与后端 KqImportFormat 同一套字段含义与解析规则（纯 TS，无外部依赖） */

export type ImportFormatMode = 'standard' | 'selfFormat' | 'columnMap';
export type ImportMatchBy = 'card' | 'personNo';
export type ImportFMode = 'ignore' | 'map' | 'raw';

export interface KqImportFormatConfig {
  mode: ImportFormatMode;
  c: string;
  t: string;
  d: string;
  j: string;
  f: string;
  selfFormat: string;
  delimiter: string;
  colCard: number;
  colDate: number;
  colTime: number;
  /** 日期时间同列（0=未启用，>0 时从该列按空格/T 拆出日期与时间，忽略 colDate/colTime） */
  colDateTime: number;
  colMoc: number;
  colFlag: number;
  defaultMoc: string;
  headerSkip: number;
  matchBy: ImportMatchBy;
  fMode: ImportFMode;
  fOn: number;
  fOff: number;
}

export const DEFAULT_IMPORT_FORMAT: KqImportFormatConfig = {
  mode: 'standard',
  c: '0000000000',
  t: 'HH:MM',
  d: 'YYYYMMDD',
  j: '00',
  f: '1/2',
  selfFormat: 'CTDJF',
  delimiter: ',',
  colCard: 1,
  colDate: 2,
  colTime: 3,
  colDateTime: 0,
  colMoc: 4,
  colFlag: 0,
  defaultMoc: '1',
  headerSkip: -1,
  matchBy: 'card',
  fMode: 'ignore',
  fOn: 1,
  fOff: 2,
};

const FIELD_CHARS = 'CTDJF';

function escapeReg(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeImportFormat(input?: Partial<KqImportFormatConfig> | Record<string, any> | null): KqImportFormatConfig {
  const d = DEFAULT_IMPORT_FORMAT;
  const raw = (input || {}) as Record<string, any>;
  // 后端 Envelope 按 PascalCase 序列化 FormatConfig（Mode/SelfFormat/...），Demo 与本地配置为 camelCase；统一大小写无关读取
  const pick = (key: keyof KqImportFormatConfig): unknown => {
    if (raw[key] !== undefined) return raw[key];
    const lower = key.toLowerCase();
    const found = Object.keys(raw).find((k) => k.toLowerCase() === lower);
    return found ? raw[found] : undefined;
  };
  const m = String(pick('mode') || 'standard').toLowerCase();
  const mode: ImportFormatMode = m === 'selfformat' ? 'selfFormat' : m === 'columnmap' ? 'columnMap' : 'standard';
  const toInt = (v: unknown, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : fb;
  };
  const fm = String(pick('fMode') || 'ignore').toLowerCase();
  const str = (v: unknown, fb: string) => (v === undefined || v === null ? fb : String(v).trim());
  const sf = pick('selfFormat');
  const delim = pick('delimiter');
  return {
    mode,
    c: str(pick('c'), d.c),
    t: str(pick('t'), d.t),
    d: str(pick('d'), d.d),
    j: str(pick('j'), d.j),
    f: str(pick('f'), d.f),
    selfFormat: (sf === undefined || sf === null ? d.selfFormat : String(sf)).trim().toUpperCase(),
    delimiter: delim === undefined || delim === null ? d.delimiter : String(delim),
    colCard: Math.max(1, toInt(pick('colCard'), d.colCard)),
    colDate: Math.max(1, toInt(pick('colDate'), d.colDate)),
    colTime: Math.max(1, toInt(pick('colTime'), d.colTime)),
    colDateTime: Math.min(99, Math.max(0, toInt(pick('colDateTime'), d.colDateTime))),
    colMoc: Math.min(99, Math.max(0, toInt(pick('colMoc'), d.colMoc))),
    colFlag: Math.min(99, Math.max(0, toInt(pick('colFlag'), d.colFlag))),
    defaultMoc: str(pick('defaultMoc'), d.defaultMoc),
    headerSkip: (() => { const h = toInt(pick('headerSkip'), -1); return h < -1 || h > 1000 ? -1 : h; })(),
    matchBy: String(pick('matchBy')).toLowerCase() === 'personno' ? 'personNo' : 'card',
    fMode: fm === 'map' ? 'map' : fm === 'raw' ? 'raw' : 'ignore',
    fOn: (() => { const n = toInt(pick('fOn'), 1); return n >= 0 && n <= 32767 ? n : 1; })(),
    fOff: (() => { const n = toInt(pick('fOff'), 2); return n >= 0 && n <= 32767 ? n : 2; })(),
  };
}

interface Token { isField: boolean; text: string }

function tokenizeSelfFormat(sf: string): Token[] {
  const list: Token[] = [];
  let lit = '';
  for (const ch of sf || '') {
    if (FIELD_CHARS.includes(ch)) {
      if (lit) { list.push({ isField: false, text: lit }); lit = ''; }
      list.push({ isField: true, text: ch });
    } else lit += ch;
  }
  if (lit) list.push({ isField: false, text: lit });
  return list;
}

/** 与后端 Validate 一致：返回 null 表示合法，否则返回中文错误原因 */
export function validateImportFormat(input: Partial<KqImportFormatConfig>): string | null {
  const cfg = normalizeImportFormat(input);
  if (cfg.headerSkip < -1 || cfg.headerSkip > 1000) return '表头跳过行数须为 -1（自动）或 0–1000';
  if (cfg.mode === 'selfFormat') {
    if (!/^[09]{1,12}$/.test(cfg.c)) return '卡号格式 C 仅允许 0 或 9，长度 1–12 位';
    if (!/^[09]{1,3}$/.test(cfg.j)) return '机号格式 J 仅允许 0 或 9，长度 1–3 位';
    if (!/^[HhMmSs:\-./ ]{1,14}$/.test(cfg.t) || !/[Hh]/.test(cfg.t) || !/[Mm]/.test(cfg.t)) return '时间格式 T 须含 H 与 M（如 HHMM、HH:MM、HHMMSS）';
    if (!/^[YyMmDd:\-./ ]{1,14}$/.test(cfg.d) || !/[Yy]/.test(cfg.d) || !/[Mm]/.test(cfg.d) || !/[Dd]/.test(cfg.d)) return '日期格式 D 须含 Y、M、D（如 YYYYMMDD、YYYY-MM-DD）';
    if (cfg.f.length < 3 || cfg.f[0] === cfg.f[2] || /\s/.test(cfg.f[0]) || /\s/.test(cfg.f[2])) return '上/下班标志 F 须至少 3 个字符且第 1、3 位不同（如 1/2：上班=1、下班=2）';
    if (!cfg.selfFormat || cfg.selfFormat.length > 60) return '记录格式 SelfFormat 不能为空且不超过 60 个字符';
    const seen = new Set<string>();
    for (const ch of cfg.selfFormat) {
      if (FIELD_CHARS.includes(ch)) {
        if (seen.has(ch)) return `记录格式 SelfFormat 中字段 ${ch} 重复`;
        seen.add(ch);
      } else if (ch.charCodeAt(0) < 32 && ch !== '\t') {
        return '记录格式 SelfFormat 含非法控制字符';
      }
    }
    if (!seen.has('C') || !seen.has('D') || !seen.has('T')) return '记录格式 SelfFormat 必须包含卡号 C、日期 D、时间 T';
    const tokens = tokenizeSelfFormat(cfg.selfFormat);
    for (let i = 0; i < tokens.length; i++) {
      if (!tokens[i].isField) continue;
      const touchField = (i > 0 && tokens[i - 1].isField) || (i + 1 < tokens.length && tokens[i + 1].isField);
      if (touchField && tokens[i].text === 'C' && !cfg.c.includes('0')) return '卡号 C 与其他字段紧挨着（无分隔字符）时，卡号格式 C 必须含 0（定宽补零）';
      if (touchField && tokens[i].text === 'J' && !cfg.j.includes('0')) return '机号 J 与其他字段紧挨着（无分隔字符）时，机号格式 J 必须含 0（定宽补零）';
    }
  }
  if (cfg.mode === 'columnMap') {
    if (!cfg.delimiter) return '分隔符不能为空';
    if (cfg.colDateTime < 0 || cfg.colDateTime > 99) return '日期时间列号须为 0–99（0 表示未启用）';
    if (cfg.colCard > 99 || cfg.colDate > 99 || cfg.colTime > 99 || cfg.colMoc > 99 || cfg.colFlag > 99) return '列号须为 0–99（从第 1 列开始，0 表示不映射）';
    const cols = cfg.colDateTime > 0 ? [cfg.colCard, cfg.colDateTime] : [cfg.colCard, cfg.colDate, cfg.colTime];
    if (cfg.colMoc > 0) cols.push(cfg.colMoc);
    if (cfg.colFlag > 0 && cfg.fMode !== 'ignore') cols.push(cfg.colFlag);
    if (new Set(cols).size !== cols.length) return '编号/日期/时间/机号/标志列的列号不能重复';
    if (cfg.colMoc === 0 && !/^\d{1,3}$/.test(cfg.defaultMoc)) return '未指定机号列时，默认机号须为 1–999 的整数';
    if (cfg.colMoc === 0 && (Number(cfg.defaultMoc) < 1 || Number(cfg.defaultMoc) > 999)) return '未指定机号列时，默认机号须为 1–999 的整数';
  }
  return null;
}

export function formatImportSummary(input: Partial<KqImportFormatConfig>): string {
  const cfg = normalizeImportFormat(input);
  if (cfg.mode === 'standard') return '标准 CSV/TXT（卡号,日期,时刻,机号[,Data_Flag]）';
  if (cfg.mode === 'selfFormat') return `自定义格式串 ${cfg.selfFormat}（C=${cfg.c}，T=${cfg.t}，D=${cfg.d}，J=${cfg.j}）`;
  const dtPart = cfg.colDateTime > 0 ? `日期时间第 ${cfg.colDateTime} 列` : `日期第 ${cfg.colDate} 列，时间第 ${cfg.colTime} 列`;
  return `分隔 CSV 列映射（${cfg.matchBy === 'personNo' ? '工号' : '卡号'}第 ${cfg.colCard} 列，${dtPart}，机号 ${cfg.colMoc > 0 ? '第 ' + cfg.colMoc + ' 列' : '默认 ' + cfg.defaultMoc}）`;
}

export function resolveDelimiter(cfg: KqImportFormatConfig): string {
  const d = cfg.delimiter;
  if (d === 'auto') return ',';
  if (d === '\\t' || d === 'tab' || d === 'TAB') return '\t';
  return d || ',';
}

function formatMask(mask: string, values: Record<string, string>): string {
  return (mask || '').replace(/H+|M+|S+|Y+|D+/g, (run) => {
    const key = run[0].toUpperCase();
    const val = values[key] || '';
    if (val.length === 1 && run.length > 1) return val.padStart(run.length, '0');
    return val;
  });
}

function padTemplate(value: string, tpl: string): string {
  let s = value;
  if (tpl.includes('0')) s = s.padStart(tpl.length, '0');
  if (s.length > tpl.length) s = s.slice(s.length - tpl.length);
  return s;
}

export function buildSampleLine(
  cfgInput: Partial<KqImportFormatConfig>,
  fields: { code: string; date: string; hhmm: string; moc: string; flagChar?: string },
): string {
  const cfg = normalizeImportFormat(cfgInput);
  const [y, m, d] = fields.date.split('-');
  const [hh, mm] = fields.hhmm.split(':');
  if (cfg.mode === 'selfFormat') {
    let out = '';
    for (const ch of cfg.selfFormat) {
      if (ch === 'C') out += padTemplate(fields.code, cfg.c);
      else if (ch === 'T') out += formatMask(cfg.t, { H: hh, M: mm, S: '00' });
      else if (ch === 'D') out += formatMask(cfg.d, { Y: y, M: m, D: d });
      else if (ch === 'J') out += padTemplate(fields.moc, cfg.j);
      else if (ch === 'F') out += fields.flagChar ?? cfg.f[0];
      else out += ch;
    }
    return out;
  }
  if (cfg.mode === 'columnMap') {
    const sep = resolveDelimiter(cfg);
    const dtCol = cfg.colDateTime > 0 ? cfg.colDateTime : Math.max(cfg.colDate, cfg.colTime);
    const maxCol = Math.max(cfg.colCard, dtCol, cfg.colMoc, cfg.fMode !== 'ignore' ? cfg.colFlag : 0);
    const cells = new Array<string>(Math.max(4, maxCol)).fill('备注');
    cells[cfg.colCard - 1] = fields.code;
    if (cfg.colDateTime > 0) cells[cfg.colDateTime - 1] = `${fields.date} ${fields.hhmm}:00`;
    else { cells[cfg.colDate - 1] = fields.date; cells[cfg.colTime - 1] = fields.hhmm; }
    if (cfg.colMoc > 0) cells[cfg.colMoc - 1] = fields.moc;
    if (cfg.colFlag > 0 && cfg.fMode !== 'ignore') cells[cfg.colFlag - 1] = fields.flagChar ?? cfg.f[0];
    return cells.map((x) => (sep === ' ' ? x.replace(/\s+/g, '_') : x)).join(sep);
  }
  return `${fields.code},${fields.date},${fields.hhmm},${fields.moc},0`;
}

export function buildSampleImportText(input: Partial<KqImportFormatConfig>, samplePersons?: Array<{ cardNo?: string; personNo?: string }>, dateStr = '2026-12-15'): string {
  const cfg = normalizeImportFormat(input);
  const pick = (idx: number) => {
    const p = (samplePersons || [])[idx % Math.max(1, (samplePersons || []).length)];
    return cfg.matchBy === 'personNo' ? String(p?.personNo || p?.cardNo || `1000${idx}`) : String(p?.cardNo || `1000${idx + 1}`);
  };
  const c0 = pick(0); const c1 = pick(1) || c0;
  const lines: string[] = [];
  if (cfg.headerSkip === 1 || cfg.headerSkip === -1) {
    if (cfg.mode === 'selfFormat') {
      const labels: Record<string, string> = { C: cfg.matchBy === 'personNo' ? '工号' : '卡号', T: '时间', D: '日期', J: '机号', F: '上下班' };
      let head = '';
      for (const ch of cfg.selfFormat) head += FIELD_CHARS.includes(ch) ? (labels[ch] || '') : ch;
      lines.push(head);
    } else if (cfg.mode === 'columnMap') {
      const sep = resolveDelimiter(cfg);
      const dtCol = cfg.colDateTime > 0 ? cfg.colDateTime : Math.max(cfg.colDate, cfg.colTime);
      const maxCol = Math.max(cfg.colCard, dtCol, cfg.colMoc, cfg.fMode !== 'ignore' ? cfg.colFlag : 0, 4);
      const cells = new Array<string>(maxCol).fill('备注');
      cells[cfg.colCard - 1] = cfg.matchBy === 'personNo' ? '工号' : '卡号';
      if (cfg.colDateTime > 0) cells[cfg.colDateTime - 1] = '日期时间';
      else { cells[cfg.colDate - 1] = '日期'; cells[cfg.colTime - 1] = '时间'; }
      if (cfg.colMoc > 0) cells[cfg.colMoc - 1] = '机号';
      if (cfg.colFlag > 0 && cfg.fMode !== 'ignore') cells[cfg.colFlag - 1] = cfg.fMode === 'map' ? '上下班' : 'Data_Flag';
      lines.push(cells.join(sep));
    }
  }
  lines.push(buildSampleLine(cfg, { code: c0, date: dateStr, hhmm: '08:30', moc: cfg.defaultMoc || '1', flagChar: cfg.f[0] }));
  lines.push(buildSampleLine(cfg, { code: c1, date: dateStr, hhmm: '17:45', moc: cfg.defaultMoc || '2', flagChar: cfg.f[2] || cfg.f[0] }));
  return lines.join('\n');
}

/* ==================== Demo 端自定义解析（与后端 KqImportFormat.ParseCustom 同规则） ==================== */

export interface CustomParseLine {
  lineNo: number;
  cardNo: string;
  brushDate: string;
  brushTime: string;
  mocNo: string;
  dataFlag: number;
  person: Record<string, any> | null;
  raw: string;
  error: string | null;
}

export interface CustomParseResult {
  totalLines: number;
  rows: CustomParseLine[];
  fatal?: string;
  formatSummary: string;
}

function unquote(s: string): string {
  let v = (s || '').trim();
  if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) v = v.slice(1, -1).trim();
  return v;
}

function numKey(code: string): string {
  const digits = (code || '').replace(/\D/g, '');
  if (!digits) return code || '';
  return digits.replace(/^0+/, '') || '0';
}

function normTime(raw: string, mask: string): { val?: string; err?: string } {
  const s = unquote(raw);
  if (!s) return { err: '时间为空' };
  let h = -1; let m = -1; let sec = 0;
  let m1 = /^(\d{1,2})[:：.\-](\d{1,2})(?:[:：.\-](\d{1,2}))?$/.exec(s);
  if (m1) {
    h = Number(m1[1]); m = Number(m1[2]); sec = m1[3] ? Number(m1[3]) : 0;
  } else if (/^\d{3,6}$/.test(s)) {
    const mk = mask || 'HHMM';
    let hIdx = mk.indexOf('H'); if (hIdx < 0) hIdx = mk.indexOf('h');
    let mIdx = mk.indexOf('M'); if (mIdx < 0) mIdx = mk.indexOf('m');
    if (hIdx >= 0 && mIdx > hIdx && s.length >= mk.length && mk.length - hIdx >= 2) {
      h = Number(s.substr(hIdx, 2)); m = Number(s.substr(mIdx, 2));
    } else if (s.length === 3) { h = Number(s.slice(0, 1)); m = Number(s.slice(1, 3)); }
    else { h = Number(s.slice(0, 2)); m = Number(s.slice(2, 4)); }
  } else return { err: `时间格式非法：${s}` };
  if (h < 0 || h > 23 || m < 0 || m > 59 || sec < 0 || sec > 59) return { err: `时间超出范围（00:00–23:59）：${s}` };
  return { val: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
}

function normDate(raw: string, mask: string): { val?: string; err?: string } {
  const s = unquote(raw);
  if (!s) return { err: '日期为空' };
  let y = 0; let m = 0; let d = 0;
  let m1 = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(s);
  if (m1) { y = Number(m1[1]); m = Number(m1[2]); d = Number(m1[3]); }
  else if ((m1 = /^(\d{2})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) { y = 2000 + Number(m1[1]); m = Number(m1[2]); d = Number(m1[3]); }
  else if (/^\d{6}(\d{2})?$/.test(s)) {
    const mk = mask || 'YYYYMMDD';
    let yIdx = mk.indexOf('Y'); if (yIdx < 0) yIdx = mk.indexOf('y');
    const yLen = mk.toUpperCase().includes('YYYY') ? 4 : 2;
    let mIdx = mk.indexOf('M'); if (mIdx < 0) mIdx = mk.indexOf('m');
    let dIdx = mk.indexOf('D'); if (dIdx < 0) dIdx = mk.indexOf('d');
    if (yIdx >= 0 && mIdx > yIdx && dIdx > mIdx && s.length >= yIdx + yLen && s.length >= mIdx + 2 && s.length >= dIdx + 2) {
      y = Number(s.substr(yIdx, yLen)); if (yLen === 2) y += 2000;
      m = Number(s.substr(mIdx, 2)); d = Number(s.substr(dIdx, 2));
    } else if (s.length === 6) { y = 2000 + Number(s.slice(0, 2)); m = Number(s.slice(2, 4)); d = Number(s.slice(4, 6)); }
  }
  const ds = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (!y || m < 1 || m > 12 || d < 1 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return { err: `日期格式非法或不存在该日期：${s}` };
  return { val: ds };
}

function normMoc(raw: string, defaultMoc: string): { val?: string; err?: string } {
  let s = unquote(raw);
  if (!s) s = defaultMoc || '1';
  if (!/^\d{1,6}$/.test(s)) return { err: `机号须为数字：${s}` };
  const n = Number(s);
  if (n < 1 || n > 999) return { err: `机号须为 1–999 的整数：${s}` };
  return { val: String(n) };
}

function splitCsvLine(line: string, sep: string): string[] {
  const list: string[] = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { list.push(field); field = ''; }
    else field += ch;
  }
  list.push(field);
  return sep === ' ' ? list.filter((x) => x.trim().length > 0) : list;
}

function buildJsSelfFormatRegex(cfg: KqImportFormatConfig): RegExp {
  const tokens = tokenizeSelfFormat(cfg.selfFormat);
  const pureCompact = tokens.every((t) => t.isField);
  let p = '^\\s*';
  for (const tk of tokens) {
    if (!tk.isField) { p += tk.text.trim().length === 0 ? '\\s+' : escapeReg(tk.text); continue; }
    const g = tk.text.toLowerCase();
    if (!pureCompact) p += `(?<${g}>.+?)`;
    else if (tk.text === 'C') p += `(?<c>.{${cfg.c.length}})`;
    else if (tk.text === 'D') p += `(?<d>.{${cfg.d.length}})`;
    else if (tk.text === 'T') p += `(?<t>.{${cfg.t.length}})`;
    else if (tk.text === 'J') p += `(?<j>.{${cfg.j.length}})`;
    else p += '(?<f>.?)';
  }
  p += '\\s*$';
  return new RegExp(p);
}

function isHeaderLine(line: string): boolean {
  const s = line.toLowerCase();
  return s.includes('卡') || s.includes('日期') || s.includes('时间') || s.includes('工号') || s.includes('card') || s.includes('date') || s.includes('moc_no');
}

export function parseCustomImportText(
  content: string,
  cfgInput: Partial<KqImportFormatConfig>,
  persons: Array<Record<string, any>>,
  opts?: { accBgn?: string; accEnd?: string },
): CustomParseResult {
  const cfg = normalizeImportFormat(cfgInput);
  const verr = validateImportFormat(cfg);
  if (verr) return { totalLines: 0, rows: [], fatal: verr, formatSummary: formatImportSummary(cfg) };
  const rawLines = String(content || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const lines = rawLines.map((text, i) => ({ no: i + 1, text })).filter((x) => x.text.trim().length > 0);
  if (!lines.length) return { totalLines: 0, rows: [], fatal: '未解析到任何数据行', formatSummary: formatImportSummary(cfg) };
  let skip = cfg.headerSkip < 0 ? (isHeaderLine(lines[0].text) ? 1 : 0) : Math.min(cfg.headerSkip, lines.length);

  const cardExact = new Map<string, Record<string, any>>();
  const cardNum = new Map<string, Record<string, any>>();
  const pnoExact = new Map<string, Record<string, any>>();
  const pnoNum = new Map<string, Record<string, any>>();
  for (const p of persons || []) {
    const c = String(p.cardNo ?? p.Card_No ?? '').trim();
    const pn = String(p.personNo ?? p.Person_No ?? '').trim();
    if (c) { if (!cardExact.has(c.toLowerCase())) cardExact.set(c.toLowerCase(), p); const k = numKey(c); if (!cardNum.has(k)) cardNum.set(k, p); }
    if (pn) { if (!pnoExact.has(pn.toLowerCase())) pnoExact.set(pn.toLowerCase(), p); const k = numKey(pn); if (!pnoNum.has(k)) pnoNum.set(k, p); }
  }

  let sfRe: RegExp | null = null;
  if (cfg.mode === 'selfFormat') sfRe = buildJsSelfFormatRegex(cfg);
  const sepRaw = resolveDelimiter(cfg);
  let delim = sepRaw;
  if (cfg.delimiter === 'auto') {
    const first = lines[0].text;
    delim = first.includes(',') ? ',' : first.includes('\t') ? '\t' : first.includes(';') ? ';' : first.includes('|') ? '|' : ' ';
  }

  const out: CustomParseLine[] = [];
  for (let i = skip; i < lines.length; i++) {
    const { no: lineNo, text: raw } = lines[i];
    let codeRaw = ''; let dateRaw = ''; let timeRaw = ''; let mocRaw = ''; let fRaw = '';
    let error: string | null = null;

    if (cfg.mode === 'selfFormat' && sfRe) {
      const m = sfRe.exec(raw);
      if (!m) error = '行内容与 SelfFormat 格式串不匹配';
      else {
        const g: Record<string, string | undefined> = m.groups || {};
        codeRaw = g.c ?? '';
        dateRaw = g.d ?? '';
        timeRaw = g.t ?? '';
        mocRaw = cfg.selfFormat.includes('J') ? (g.j ?? '') : cfg.defaultMoc;
        fRaw = g.f ?? '';
      }
    } else {
      const cols = splitCsvLine(raw, delim);
      const col = (oneBased: number) => (oneBased >= 1 && oneBased <= cols.length ? cols[oneBased - 1] : '');
      codeRaw = col(cfg.colCard);
      mocRaw = cfg.colMoc > 0 ? col(cfg.colMoc) : cfg.defaultMoc;
      fRaw = cfg.colFlag > 0 ? col(cfg.colFlag) : '';
      if (cfg.colDateTime > 0) {
        const dtRaw = unquote(col(cfg.colDateTime));
        const dm = /^(\S+)[T\s]+(\S+)$/.exec(dtRaw);
        if (dm) { dateRaw = dm[1]; timeRaw = dm[2]; }
        else { dateRaw = dtRaw; timeRaw = ''; if (dtRaw) error = `日期时间列须为"日期 时间"格式（如 2026-12-15 08:30:00）：${dtRaw}`; }
      } else { dateRaw = col(cfg.colDate); timeRaw = col(cfg.colTime); }
      let maxCol = cfg.colDateTime > 0 ? cfg.colDateTime : Math.max(cfg.colCard, cfg.colDate, cfg.colTime);
      maxCol = Math.max(maxCol, cfg.colMoc);
      if (cfg.fMode !== 'ignore') maxCol = Math.max(maxCol, cfg.colFlag);
      if (cols.length < maxCol) error = `列数不足（需到第 ${maxCol} 列，本行共 ${cols.length} 列）`;
    }

    let card = unquote(codeRaw).replace(/\s+/g, '');
    let brushDate = ''; let brushTime = ''; let mocNo = ''; let dataFlag = 0; let person: Record<string, any> | null = null;

    if (!error) {
      if (!card) error = cfg.matchBy === 'personNo' ? '人员编号为空' : '卡号为空';
      else if (cfg.matchBy === 'card' && !/^\d+$/.test(card)) error = `卡号含非数字字符：${card}`;
      else if (cfg.matchBy === 'card' && !(card.replace(/^0+/, ''))) error = '卡号不能全为 0';
      else if (cfg.matchBy === 'card' && card.replace(/^0+/, '').length > 12) error = '卡号超过 12 位';
      else {
        const nd = normDate(dateRaw, cfg.d);
        const nt = normTime(timeRaw, cfg.t);
        const nm = normMoc(mocRaw, cfg.defaultMoc);
        if (nd.err) error = nd.err;
        else if (nt.err) error = nt.err;
        else if (nm.err) error = nm.err;
        else { brushDate = nd.val!; brushTime = nt.val!; mocNo = nm.val!; }
      }
      if (!error && cfg.fMode !== 'ignore') {
        const fs = unquote(fRaw);
        if (fs) {
          if (cfg.fMode === 'raw') {
            const n = Number(fs);
            if (!/^\d+$/.test(fs) || n < 0 || n > 32767) error = `Data_Flag 须为 0–32767 整数，当前值：${fs}`;
            else dataFlag = n;
          } else if (fs === cfg.f[0]) dataFlag = cfg.fOn;
          else if (fs === cfg.f[2]) dataFlag = cfg.fOff;
          else error = `上下班标志无法识别（配置上班=${cfg.f[0]}、下班=${cfg.f[2]}，当前值：${fs}）`;
        }
      }
      if (!error) {
        if (cfg.matchBy === 'personNo') {
          person = pnoExact.get(card.toLowerCase()) || pnoNum.get(numKey(card)) || null;
          const pc = String(person?.cardNo ?? '').trim();
          if (!person) error = `人员编号不存在：${card}`;
          else if (!pc) error = `该人员未登记卡号（人员编号 ${card}）`;
          else card = pc;
        } else {
          person = cardExact.get(card.toLowerCase()) || cardNum.get(numKey(card)) || null;
          if (person) card = String(person.cardNo ?? card);
          else if (card.length > 12) card = card.slice(-12);
        }
      }
      if (!error) {
        if (opts?.accBgn && brushDate < opts.accBgn) error = `日期超出当前账套开始日期(${opts.accBgn})`;
        else if (opts?.accEnd && brushDate > opts.accEnd) error = `日期超出当前账套结束日期(${opts.accEnd})`;
      }
    }

    out.push({ lineNo, cardNo: card, brushDate, brushTime, mocNo: mocNo || '1', dataFlag, person, raw, error });
  }
  return { totalLines: out.length, rows: out, formatSummary: formatImportSummary(cfg) };
}
