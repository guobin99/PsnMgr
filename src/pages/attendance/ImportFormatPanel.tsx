import { useEffect, useState } from 'react';
import { Alert, Button, Input, InputNumber, Radio, Select, Space, Switch, Tooltip, Typography, message } from 'antd';
import { ReloadOutlined, SaveOutlined, SnippetsOutlined } from '@ant-design/icons';
import { dataApi } from '@/services/attendanceData';
import { errText } from './shared';
import {
  DEFAULT_IMPORT_FORMAT,
  buildSampleImportText,
  formatImportSummary,
  normalizeImportFormat,
  validateImportFormat,
  type KqImportFormatConfig,
} from '@/utils/importFormat';
import type { Row } from './dataPageShared';

const labelStyle: React.CSSProperties = { color: '#333', fontWeight: 500, whiteSpace: 'nowrap' };
const itemStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 };
const gridStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(255px, 1fr))', gap: '8px 14px' };

function Item({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div style={itemStyle}>
      <span style={labelStyle}>{label}</span>
      {children}
      {hint ? <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{hint}</Typography.Text> : null}
    </div>
  );
}

export default function ImportFormatPanel({
  value,
  onChange,
  onFillSample,
  disabled,
  persons,
  sampleDate,
}: {
  value: KqImportFormatConfig;
  onChange: (cfg: KqImportFormatConfig) => void;
  onFillSample: (text: string) => void;
  disabled?: boolean;
  persons?: Row[];
  sampleDate?: string;
}) {
  const [saving, setSaving] = useState(false);
  const cfg = value;
  const invalidMsg = validateImportFormat(cfg);
  const set = <K extends keyof KqImportFormatConfig>(key: K, v: KqImportFormatConfig[K]) => onChange({ ...cfg, [key]: v });

  useEffect(() => {
    // 挂载时读取一次数据库保存的默认格式（失败保持 standard 默认，不打断页面）
    dataApi.getImportFormat()
      .then((res) => {
        const savedCfg = (res as Row)?.config as Partial<KqImportFormatConfig> | undefined;
        // 后端返回 PascalCase（Mode/SelfFormat/...），这里交给 normalizeImportFormat 大小写无关解析，不再直接判断 savedCfg.mode
        if (savedCfg && Object.keys(savedCfg).length > 0) onChange(normalizeImportFormat(savedCfg));
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveDefault = async () => {
    if (invalidMsg) { message.warning(invalidMsg); return; }
    setSaving(true);
    try {
      await dataApi.saveImportFormat(normalizeImportFormat(cfg) as unknown as Row);
      message.success('已设为默认导入格式（保存至 BS_SysConfig，不影响考勤机参数；正式导入会记录本次格式快照）');
    } catch (e) {
      message.error(errText(e, '保存默认导入格式失败'));
    } finally { setSaving(false); }
  };

  const handleFillSample = () => {
    const p = (persons || []).map((x) => ({ cardNo: String(x.cardNo ?? x.Card_No ?? ''), personNo: String(x.personNo ?? x.Person_No ?? '') }));
    onFillSample(buildSampleImportText(cfg, p, sampleDate));
    message.info('已按当前格式生成 2 行示例（粘贴框内可直接修改后再解析预览）');
  };

  const toggleDateTimeCol = (on: boolean) => {
    if (on) { onChange(normalizeImportFormat({ ...cfg, colDateTime: 2 })); return; }
    let moc = cfg.colMoc;
    if ([cfg.colCard, cfg.colDate, cfg.colTime, cfg.colDateTime].includes(moc)) {
      for (let c = 1; c <= 99; c++) {
        if (![cfg.colCard, cfg.colDate, cfg.colTime].includes(c)) { moc = c; break; }
      }
    }
    onChange(normalizeImportFormat({ ...cfg, colDateTime: 0, colMoc: moc }));
  };

  const isGeneralLogPreset = cfg.mode === 'columnMap' && cfg.delimiter === '|' && cfg.matchBy === 'personNo'
    && cfg.colCard === 1 && cfg.colDateTime === 2 && cfg.colMoc === 3 && cfg.headerSkip === 0 && cfg.fMode === 'ignore';
  const applyGeneralLogPreset = () => {
    onChange(normalizeImportFormat({
      ...cfg,
      mode: 'columnMap',
      delimiter: '|',
      matchBy: 'personNo',
      colCard: 1,
      colDateTime: 2,
      colMoc: 3,
      colFlag: 0,
      headerSkip: 0,
      fMode: 'ignore',
    }));
    message.info('已套用 CS GeneralLog（指纹机）预设：工号|日期时间|机号|验证模式|进出类型（按工号匹配，后两列忽略）');
  };

  return (
    <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: '10px 12px', background: '#fafafa' }}>
      <Space wrap style={{ width: '100%', justifyContent: 'space-between', marginBottom: cfg.mode === 'standard' ? 0 : 10 }}>
        <Space wrap>
          <span style={labelStyle}>文件格式</span>
          <Radio.Group value={cfg.mode} disabled={disabled} onChange={(e) => onChange(normalizeImportFormat({ ...cfg, mode: e.target.value }))}>
            <Radio.Button value="standard">标准 CSV/TXT</Radio.Button>
            <Radio.Button value="selfFormat">CS 自定义格式串</Radio.Button>
            <Radio.Button value="columnMap">分隔 CSV 列映射</Radio.Button>
          </Radio.Group>
        </Space>
        <Space wrap size={6}>
          {cfg.mode !== 'standard' ? <Button size="small" icon={<SnippetsOutlined />} disabled={disabled} onClick={handleFillSample}>填入示例行</Button> : null}
          {cfg.mode !== 'standard' ? (
            <Tooltip title="恢复为本系统标准格式（仅当前编辑，不改动数据库默认）">
              <Button size="small" icon={<ReloadOutlined />} disabled={disabled} onClick={() => onChange({ ...DEFAULT_IMPORT_FORMAT })}>恢复标准默认</Button>
            </Tooltip>
          ) : null}
          <Button size="small" type="primary" ghost icon={<SaveOutlined />} loading={saving} disabled={disabled || Boolean(invalidMsg)} onClick={() => void handleSaveDefault()}>设为默认格式</Button>
        </Space>
      </Space>

      {cfg.mode === 'standard' ? (
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>
          固定列序：卡号,日期,时刻,机号[,Data_Flag]（自动识别逗号/Tab 与表头；日期 yyyy-MM-dd、时刻 HH:mm）。点击「设为默认格式」后，不传格式参数的外部调用也会使用该默认格式。
        </Typography.Text>
      ) : null}

      {cfg.mode === 'selfFormat' ? (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div style={gridStyle}>
            <Item label="卡号格式 C" hint="0补零/9不补"><Input size="small" style={{ width: 118 }} value={cfg.c} disabled={disabled} onChange={(e) => set('c', e.target.value)} /></Item>
            <Item label="时间格式 T" hint="如 HH:MM"><Input size="small" style={{ width: 105 }} value={cfg.t} disabled={disabled} onChange={(e) => set('t', e.target.value)} /></Item>
            <Item label="日期格式 D" hint="如 YYYYMMDD"><Input size="small" style={{ width: 110 }} value={cfg.d} disabled={disabled} onChange={(e) => set('d', e.target.value)} /></Item>
            <Item label="机号格式 J" hint="1–3 位"><Input size="small" style={{ width: 80 }} value={cfg.j} disabled={disabled} onChange={(e) => set('j', e.target.value)} /></Item>
            <Item label="上/下班 F" hint="第1位上/第3位下"><Input size="small" style={{ width: 80 }} value={cfg.f} disabled={disabled} onChange={(e) => set('f', e.target.value)} /></Item>
            <Item label="默认机号" hint="未取到 J 时用"><Input size="small" style={{ width: 70 }} value={cfg.defaultMoc} disabled={disabled} onChange={(e) => set('defaultMoc', e.target.value)} /></Item>
          </div>
          <Space wrap style={{ rowGap: 6 }}>
            <span style={labelStyle}>记录格式</span>
            <Input size="small" style={{ width: 220, fontFamily: 'monospace' }} placeholder="如 CTDJ 或 D,T,C,J" value={cfg.selfFormat} disabled={disabled} onChange={(e) => set('selfFormat', e.target.value.toUpperCase())} />
            <Space size={4} wrap>
              {['CTDJ', 'CTDJF', 'DTCJ', 'C,D,T,J'].map((preset) => (
                <Button key={preset} size="small" type={cfg.selfFormat === preset ? 'primary' : 'default'} disabled={disabled} onClick={() => set('selfFormat', preset)}>{preset}</Button>
              ))}
            </Space>
          </Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            规则对齐 CS：C/J 含 0 不足左补 0、超长取右端 N 位，9 不补零；F 记录中占 1 字符（取配置第 1 位为上班、第 3 位为下班）；SelfFormat 中字母以外的字符按字面分隔符匹配（如 C,D,T,J 为逗号分隔，CTDJ 为紧凑定宽）。
          </Typography.Text>
        </Space>
      ) : null}

      {cfg.mode === 'columnMap' ? (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div style={gridStyle}>
            <Item label="分隔符">
              <Select size="small" style={{ width: 150 }} value={cfg.delimiter} disabled={disabled} onChange={(v) => set('delimiter', v)}
                options={[
                  { value: ',', label: '逗号 (,)' },
                  { value: '\\t', label: '制表符 (Tab)' },
                  { value: ';', label: '分号 (;)' },
                  { value: '|', label: '竖线 (|)' },
                  { value: ' ', label: '空格' },
                  { value: 'auto', label: '自动识别' },
                ]} />
            </Item>
            <Item label="日期时间同列" hint="CS GeneralLog"><Switch size="small" checked={cfg.colDateTime > 0} disabled={disabled} onChange={toggleDateTimeCol} /></Item>
            <Item label={cfg.matchBy === 'personNo' ? '工号所在列' : '卡号所在列'} hint="从第 1 列起"><InputNumber size="small" min={1} max={99} style={{ width: 75 }} value={cfg.colCard} disabled={disabled} onChange={(v) => set('colCard', Number(v || 1))} /></Item>
            {cfg.colDateTime > 0 ? (
              <Item label="日期时间所在列" hint="如 2026-12-15 08:30:00"><InputNumber size="small" min={1} max={99} style={{ width: 75 }} value={cfg.colDateTime} disabled={disabled} onChange={(v) => set('colDateTime', Number(v || 2))} /></Item>
            ) : (
              <>
                <Item label="日期所在列"><InputNumber size="small" min={1} max={99} style={{ width: 75 }} value={cfg.colDate} disabled={disabled} onChange={(v) => set('colDate', Number(v || 1))} /></Item>
                <Item label="时间所在列"><InputNumber size="small" min={1} max={99} style={{ width: 75 }} value={cfg.colTime} disabled={disabled} onChange={(v) => set('colTime', Number(v || 1))} /></Item>
              </>
            )}
            <Item label="机号所在列" hint="0=用默认机号"><InputNumber size="small" min={0} max={99} style={{ width: 75 }} value={cfg.colMoc} disabled={disabled} onChange={(v) => set('colMoc', Number(v ?? 0))} /></Item>
            <Item label="默认机号"><Input size="small" style={{ width: 75 }} value={cfg.defaultMoc} disabled={disabled || cfg.colMoc > 0} onChange={(e) => set('defaultMoc', e.target.value)} /></Item>
          </div>
          <Space wrap size={6}>
            <span style={labelStyle}>快捷预设</span>
            <Tooltip title="CS GeneralLog.txt：工号|yyyy-MM-dd HH:mm:ss|机号(Addr485)|验证模式|进出类型，按工号匹配，第 4/5 列忽略">
              <Button size="small" type={isGeneralLogPreset ? 'primary' : 'default'} disabled={disabled} onClick={applyGeneralLogPreset}>CS GeneralLog（指纹机）</Button>
            </Tooltip>
          </Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            列号按文件从左到右第 1、2、3… 列数；支持双引号包裹的 CSV 字段。开启「日期时间同列」后从该列按空格或 T 拆分日期与时间（如 2026-12-15 08:30:00），其余未映射列自动忽略。
          </Typography.Text>
        </Space>
      ) : null}

      {cfg.mode !== 'standard' ? (
        <>
          <div style={{ ...gridStyle, marginTop: 8, paddingTop: 8, borderTop: '1px dashed #e8e8e8' }}>
            <Item label="表头处理">
              <Select size="small" style={{ width: 165 }} value={cfg.headerSkip} disabled={disabled} onChange={(v) => set('headerSkip', Number(v))}
                options={[
                  { value: -1, label: '自动识别并跳过表头' },
                  { value: 0, label: '不跳过（首行即数据）' },
                  { value: 1, label: '跳过第 1 行' },
                  { value: 2, label: '跳过前 2 行' },
                  { value: 3, label: '跳过前 3 行' },
                ]} />
            </Item>
            <Item label="人员匹配依据">
              <Select size="small" style={{ width: 220 }} value={cfg.matchBy} disabled={disabled} onChange={(v) => set('matchBy', v as KqImportFormatConfig['matchBy'])}
                options={[
                  { value: 'card', label: '按卡号（Card_No）匹配' },
                  { value: 'personNo', label: '按人员编号（工号 Person_No）' },
                ]} />
            </Item>
            <Item label="标志处理">
              <Select size="small" style={{ width: 240 }} value={cfg.fMode} disabled={disabled} onChange={(v) => set('fMode', v as KqImportFormatConfig['fMode'])}
                options={[
                  { value: 'ignore', label: '忽略置 0，交整理按机号识别（默认）' },
                  { value: 'map', label: '按 F 上班/下班字符映射' },
                  { value: 'raw', label: '标志列直接作为 Data_Flag 整数' },
                ]} />
            </Item>
            {cfg.fMode === 'map' ? (
              <>
                <Item label="上班写入 Data_Flag"><InputNumber size="small" min={0} max={32767} style={{ width: 90 }} value={cfg.fOn} disabled={disabled} onChange={(v) => set('fOn', Number(v ?? 0))} /></Item>
                <Item label="下班写入 Data_Flag"><InputNumber size="small" min={0} max={32767} style={{ width: 90 }} value={cfg.fOff} disabled={disabled} onChange={(v) => set('fOff', Number(v ?? 0))} /></Item>
              </>
            ) : null}
            {cfg.mode === 'columnMap' && cfg.fMode !== 'ignore' ? (
              <Item label="标志所在列" hint="0=不取，置 0"><InputNumber size="small" min={0} max={99} style={{ width: 75 }} value={cfg.colFlag} disabled={disabled} onChange={(v) => set('colFlag', Number(v ?? 0))} /></Item>
            ) : null}
          </div>
          {cfg.matchBy === 'personNo' ? (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>按工号匹配：用文件中的人员编号查 ST_Person.Person_No，找到后自动写入该人员的卡号与 Person_ID；工号不存在或未登记卡号的行会计入错误。</Typography.Text>
          ) : null}
          <div style={{ fontSize: 12, color: '#1677ff' }}>当前格式摘要：{formatImportSummary(cfg)}</div>
        </>
      ) : null}

      {invalidMsg ? <Alert style={{ marginTop: 8 }} type="error" showIcon message={`格式配置有误：${invalidMsg}`} /> : null}
    </div>
  );
}
