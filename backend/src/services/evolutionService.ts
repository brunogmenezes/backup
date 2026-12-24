import http from 'http';
import https from 'https';
import { db } from '../db/connection';
import { decryptSecret, encryptSecret } from '../utils/crypto';
import type { DeviceFieldChange } from './sshAuditService';

export interface EvolutionConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  instanceName: string;
  defaultRecipientId: string;
  notifyOffline: boolean;
  notifySshChanges: boolean;
  notifyBackupOverdue: boolean;
  backupOverdueDays: number;
  ignoreSslErrors: boolean;
}

export interface EvolutionConnectionStatus {
  connected: boolean;
  state: string;
  instanceName: string;
  message: string;
}

export interface EvolutionGroupItem {
  id: string;
  subject: string;
  size: number | null;
}

function normalizeBaseUrl(raw: string): string {
  let clean = raw.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  return clean;
}

function evolutionHttpRequest(params: {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  ignoreSslErrors: boolean;
  timeoutMs?: number;
}): Promise<{ ok: boolean; status: number; json: Record<string, unknown>; raw: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(params.url);
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;

    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: params.method,
        headers: params.headers,
        timeout: params.timeoutMs ?? 10000,
        ...(isHttps ? { rejectUnauthorized: !params.ignoreSslErrors } : {}),
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk: Buffer) => {
          raw += chunk.toString('utf8');
        });
        res.on('end', () => {
          const status = res.statusCode || 0;
          let json: Record<string, unknown> = {};
          try {
            json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
          } catch {
            json = {};
          }
          resolve({
            ok: status >= 200 && status < 300,
            status,
            json,
            raw,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('TIMEOUT'));
    });

    req.on('error', (err) => {
      reject(err);
    });

    if (params.body) {
      req.write(params.body);
    }
    req.end();
  });
}

export async function getEvolutionConfig(): Promise<EvolutionConfig> {
  const row = await db('evolution_config').orderBy('id', 'asc').first();
  if (!row) {
    return {
      enabled: false,
      baseUrl: '',
      apiKey: '',
      instanceName: '',
      defaultRecipientId: '',
      notifyOffline: true,
      notifySshChanges: true,
      notifyBackupOverdue: true,
      backupOverdueDays: 3,
      ignoreSslErrors: false,
    };
  }
  return {
    enabled: Boolean(row.enabled),
    baseUrl: String(row.base_url || ''),
    apiKey: decryptSecret(row.api_key_enc),
    instanceName: String(row.instance_name || ''),
    defaultRecipientId: String(row.default_recipient_id || ''),
    notifyOffline: Boolean(row.notify_offline),
    notifySshChanges: Boolean(row.notify_ssh_changes),
    notifyBackupOverdue: Boolean(row.notify_backup_overdue),
    backupOverdueDays: Number(row.backup_overdue_days || 3),
    ignoreSslErrors: Boolean(row.ignore_ssl_errors),
  };
}

export async function saveEvolutionConfig(
  input: Partial<EvolutionConfig>
): Promise<EvolutionConfig> {
  const current = await getEvolutionConfig();
  const next: EvolutionConfig = {
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : current.enabled,
    baseUrl:
      input.baseUrl !== undefined ? normalizeBaseUrl(input.baseUrl) : current.baseUrl,
    apiKey:
      input.apiKey !== undefined && input.apiKey.trim().length > 0
        ? input.apiKey.trim()
        : current.apiKey,
    instanceName:
      input.instanceName !== undefined
        ? input.instanceName.trim()
        : current.instanceName,
    defaultRecipientId:
      input.defaultRecipientId !== undefined
        ? input.defaultRecipientId.trim()
        : current.defaultRecipientId,
    notifyOffline:
      input.notifyOffline !== undefined
        ? Boolean(input.notifyOffline)
        : current.notifyOffline,
    notifySshChanges:
      input.notifySshChanges !== undefined
        ? Boolean(input.notifySshChanges)
        : current.notifySshChanges,
    notifyBackupOverdue:
      input.notifyBackupOverdue !== undefined
        ? Boolean(input.notifyBackupOverdue)
        : current.notifyBackupOverdue,
    backupOverdueDays:
      input.backupOverdueDays !== undefined
        ? Math.max(1, Math.min(90, Number(input.backupOverdueDays) || 3))
        : current.backupOverdueDays,
    ignoreSslErrors:
      input.ignoreSslErrors !== undefined
        ? Boolean(input.ignoreSslErrors)
        : current.ignoreSslErrors,
  };

  const payload = {
    enabled: next.enabled,
    base_url: next.baseUrl,
    api_key_enc: next.apiKey ? encryptSecret(next.apiKey) : null,
    instance_name: next.instanceName,
    default_recipient_id: next.defaultRecipientId || null,
    notify_offline: next.notifyOffline,
    notify_ssh_changes: next.notifySshChanges,
    notify_backup_overdue: next.notifyBackupOverdue,
    backup_overdue_days: next.backupOverdueDays,
    ignore_ssl_errors: next.ignoreSslErrors,
    updated_at: db.fn.now(),
  };

  const existing = await db('evolution_config').orderBy('id', 'asc').first();
  if (existing) {
    await db('evolution_config').where({ id: existing.id }).update(payload);
  } else {
    await db('evolution_config').insert(payload);
  }

  return next;
}

export async function checkEvolutionConnection(
  override?: {
    baseUrl?: string;
    apiKey?: string;
    instanceName?: string;
    ignoreSslErrors?: boolean;
  }
): Promise<EvolutionConnectionStatus> {
  const cfg = await getEvolutionConfig();
  const baseUrl = normalizeBaseUrl(override?.baseUrl ?? cfg.baseUrl);
  const apiKey = (override?.apiKey?.trim() || cfg.apiKey || '').trim();
  const instanceName = (override?.instanceName ?? cfg.instanceName).trim();
  const ignoreSslErrors =
    override?.ignoreSslErrors !== undefined
      ? Boolean(override.ignoreSslErrors)
      : cfg.ignoreSslErrors;

  if (!baseUrl || !apiKey || !instanceName) {
    return {
      connected: false,
      state: 'unconfigured',
      instanceName,
      message: 'Informe IP/URL da Evolution API, API Key e Nome da Instância.',
    };
  }

  try {
    const url = `${baseUrl}/instance/connectionState/${encodeURIComponent(instanceName)}`;
    const res = await evolutionHttpRequest({
      url,
      method: 'GET',
      headers: { apikey: apiKey },
      ignoreSslErrors,
      timeoutMs: 8000,
    });
    const body = res.json;

    if (!res.ok) {
      const errMsg =
        (body.message as string) ||
        (body.error as string) ||
        `HTTP ${res.status} ao consultar Evolution API.`;
      return {
        connected: false,
        state: 'error',
        instanceName,
        message: `Falha na Evolution API: ${errMsg}`,
      };
    }

    const instanceObj = (body.instance as Record<string, unknown> | undefined) || {};
    const state = String(
      instanceObj.state || body.state || body.status || 'unknown'
    ).toLowerCase();
    const connected = state === 'open' || state === 'connected';

    return {
      connected,
      state,
      instanceName,
      message: connected
        ? `Instância "${instanceName}" conectada (estado: ${state}).`
        : `Instância "${instanceName}" não conectada (estado atual: ${state}).`,
    };
  } catch (err) {
    const e = err as Error & { code?: string };
    return {
      connected: false,
      state: 'unreachable',
      instanceName,
      message:
        e.message === 'TIMEOUT'
          ? `Tempo esgotado ao conectar em ${baseUrl}.`
          : `Não foi possível acessar ${baseUrl}: ${e.message}${e.code ? ` (${e.code})` : ''}`,
    };
  }
}

export async function fetchEvolutionGroups(): Promise<EvolutionGroupItem[]> {
  const cfg = await getEvolutionConfig();
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.instanceName) {
    throw new Error('Configure a Evolution API antes de listar os grupos.');
  }

  const url = `${cfg.baseUrl}/group/fetchAllGroups/${encodeURIComponent(cfg.instanceName)}?getParticipants=false`;
  const res = await evolutionHttpRequest({
    url,
    method: 'GET',
    headers: { apikey: cfg.apiKey },
    ignoreSslErrors: cfg.ignoreSslErrors,
    timeoutMs: 15000,
  });

  if (!res.ok) {
    const errMsg =
      (res.json.message as string) ||
      (res.json.error as string) ||
      `HTTP ${res.status} ao buscar grupos na Evolution API.`;
    throw new Error(errMsg);
  }

  let rawList: unknown = [];
  try {
    const parsed = res.raw ? JSON.parse(res.raw) : [];
    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      rawList = Array.isArray(obj.groups)
        ? obj.groups
        : Array.isArray(obj.data)
          ? obj.data
          : [];
    }
  } catch {
    rawList = [];
  }

  const groups: EvolutionGroupItem[] = [];
  for (const item of rawList as Array<Record<string, unknown>>) {
    const id = String(item.id || item.jid || '').trim();
    if (!id) continue;
    const subject = String(item.subject || item.name || id).trim();
    const size =
      typeof item.size === 'number'
        ? item.size
        : Array.isArray(item.participants)
          ? item.participants.length
          : null;
    groups.push({ id, subject, size });
  }

  return groups.sort((a, b) => a.subject.localeCompare(b.subject, 'pt-BR'));
}

async function logAlertDelivery(params: {
  companyId?: number | null;
  deviceId?: number | null;
  alertType: string;
  recipientId: string;
  message: string;
  status: 'sent' | 'error';
  errorMessage?: string | null;
}): Promise<void> {
  try {
    await db('alert_logs').insert({
      company_id: params.companyId ?? null,
      device_id: params.deviceId ?? null,
      alert_type: params.alertType,
      recipient_id: params.recipientId,
      message: params.message.slice(0, 2000),
      status: params.status,
      error_message: params.errorMessage ? params.errorMessage.slice(0, 500) : null,
      sent_at: new Date().toISOString(),
    });

    // Keep latest 150 alert logs
    const oldRows = await db('alert_logs')
      .orderBy('id', 'desc')
      .offset(150)
      .select('id');
    if (oldRows.length > 0) {
      await db('alert_logs')
        .whereIn(
          'id',
          oldRows.map((r) => Number(r.id))
        )
        .del();
    }
  } catch {
    // never crash caller on log write error
  }
}

export async function sendEvolutionMessage(params: {
  recipientId: string;
  text: string;
  alertType: 'offline' | 'online' | 'ssh_change' | 'backup_overdue' | 'test';
  companyId?: number | null;
  deviceId?: number | null;
  bypassEnabledCheck?: boolean;
}): Promise<{ sent: boolean; error?: string }> {
  const cfg = await getEvolutionConfig();
  const recipient = params.recipientId.trim();

  if (!params.bypassEnabledCheck && !cfg.enabled) {
    return { sent: false, error: 'Integração Evolution desativada.' };
  }
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.instanceName) {
    return { sent: false, error: 'Evolution API não configurada.' };
  }
  if (!recipient) {
    return { sent: false, error: 'ID de destino WhatsApp não informado.' };
  }

  const url = `${cfg.baseUrl}/message/sendText/${encodeURIComponent(cfg.instanceName)}`;

  const postPayload = async (bodyObj: Record<string, unknown>) => {
    const bodyStr = JSON.stringify(bodyObj);
    return evolutionHttpRequest({
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(bodyStr)),
        apikey: cfg.apiKey,
      },
      body: bodyStr,
      ignoreSslErrors: cfg.ignoreSslErrors,
      timeoutMs: 10000,
    });
  };

  try {
    // Try Evolution API v2 format first: { number, text }
    let attempt = await postPayload({ number: recipient, text: params.text });

    // Automatic fallback for Evolution API v1 format: { number, textMessage: { text } }
    if (!attempt.ok && attempt.status === 400) {
      attempt = await postPayload({
        number: recipient,
        options: { delay: 1000 },
        textMessage: { text: params.text },
      });
    }

    if (!attempt.ok) {
      const errMsg =
        (attempt.json.message as string) ||
        JSON.stringify(attempt.json.response || attempt.json) ||
        `HTTP ${attempt.status}`;
      await logAlertDelivery({
        companyId: params.companyId,
        deviceId: params.deviceId,
        alertType: params.alertType,
        recipientId: recipient,
        message: params.text,
        status: 'error',
        errorMessage: errMsg,
      });
      return { sent: false, error: errMsg };
    }

    await logAlertDelivery({
      companyId: params.companyId,
      deviceId: params.deviceId,
      alertType: params.alertType,
      recipientId: recipient,
      message: params.text,
      status: 'sent',
    });
    return { sent: true };
  } catch (err) {
    const errMsg = (err as Error).message;
    await logAlertDelivery({
      companyId: params.companyId,
      deviceId: params.deviceId,
      alertType: params.alertType,
      recipientId: recipient,
      message: params.text,
      status: 'error',
      errorMessage: errMsg,
    });
    return { sent: false, error: errMsg };
  }
}

async function resolveCompanyRecipient(companyId: number): Promise<{
  companyName: string;
  recipientId: string;
} | null> {
  const company = await db('companies').where({ id: companyId }).first();
  if (!company) return null;
  const cfg = await getEvolutionConfig();
  const recipientId = String(
    company.alert_whatsapp_id || cfg.defaultRecipientId || ''
  ).trim();
  if (!recipientId) return null;
  return { companyName: String(company.name), recipientId };
}

export async function notifyConnectivityTransition(params: {
  companyId: number;
  deviceId: number;
  deviceName: string;
  targetIp: string;
  viaGre: boolean;
  isOnline: boolean;
  latencyMs: number | null;
}): Promise<void> {
  const cfg = await getEvolutionConfig();
  if (!cfg.enabled || !cfg.notifyOffline) return;

  const target = await resolveCompanyRecipient(params.companyId);
  if (!target) return;

  const nowStr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const text = params.isOnline
    ? [
        `✅ *NetSolutions — EQUIPAMENTO ONLINE*`,
        `🏢 *Empresa:* ${target.companyName}`,
        `📡 *Dispositivo:* ${params.deviceName}`,
        `🌐 *Alvo:* ${params.viaGre ? 'GRE ' : ''}${params.targetIp}${params.latencyMs !== null ? ` (${params.latencyMs} ms)` : ''}`,
        `🕒 *Horário:* ${nowStr}`,
      ].join('\n')
    : [
        `🚨 *NetSolutions — FALHA DE COMUNICAÇÃO (OFFLINE)*`,
        `🏢 *Empresa:* ${target.companyName}`,
        `📡 *Dispositivo:* ${params.deviceName}`,
        `🌐 *Alvo sem resposta:* ${params.viaGre ? 'GRE ' : ''}${params.targetIp}`,
        `🕒 *Detectado em:* ${nowStr}`,
      ].join('\n');

  await sendEvolutionMessage({
    recipientId: target.recipientId,
    text,
    alertType: params.isOnline ? 'online' : 'offline',
    companyId: params.companyId,
    deviceId: params.deviceId,
  });
}

export async function notifySshScenarioChange(params: {
  companyId: number;
  deviceId: number;
  deviceName: string;
  deviceIp: string;
  changes: DeviceFieldChange[];
}): Promise<void> {
  const cfg = await getEvolutionConfig();
  if (!cfg.enabled || !cfg.notifySshChanges || params.changes.length === 0) return;

  const target = await resolveCompanyRecipient(params.companyId);
  if (!target) return;

  const nowStr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const diffLines = params.changes.map(
    (c) => `• *${c.label}:* \`${c.before}\` ➜ \`${c.after}\``
  );

  const text = [
    `⚠️ *NetSolutions — MUDANÇA DE CENÁRIO DETECTADA (SSH)*`,
    `🏢 *Empresa:* ${target.companyName}`,
    `📡 *Dispositivo:* ${params.deviceName} (${params.deviceIp})`,
    '',
    ...diffLines,
    '',
    `🕒 *Verificado em:* ${nowStr}`,
  ].join('\n');

  await sendEvolutionMessage({
    recipientId: target.recipientId,
    text,
    alertType: 'ssh_change',
    companyId: params.companyId,
    deviceId: params.deviceId,
  });
}

export async function runOverdueBackupAlerts(forceIgnoreCooldown = false): Promise<{
  companiesNotified: number;
  devicesAlerted: number;
  skippedReason?: string;
}> {
  const cfg = await getEvolutionConfig();
  if (!cfg.enabled || !cfg.notifyBackupOverdue) {
    return {
      companiesNotified: 0,
      devicesAlerted: 0,
      skippedReason: 'Alertas de backup via Evolution estão desativados.',
    };
  }

  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const COOLDOWN_MS = 23 * 60 * 60 * 1000; // at most 1 backup alert per device per ~24h
  const overdueDays = Math.max(1, cfg.backupOverdueDays || 3);

  const companies = await db('companies').orderBy('name', 'asc');
  let companiesNotified = 0;
  let devicesAlerted = 0;

  for (const company of companies) {
    const recipientId = String(
      company.alert_whatsapp_id || cfg.defaultRecipientId || ''
    ).trim();
    if (!recipientId) continue;

    const devices = await db('devices')
      .where({ company_id: company.id })
      .orderBy('name', 'asc');

    const overdueList: Array<{
      id: number;
      name: string;
      ip: string;
      reason: string;
    }> = [];

    for (const d of devices) {
      // Skip if alerted within the last ~23 hours (unless manual trigger)
      if (!forceIgnoreCooldown && d.last_backup_alert_at) {
        const lastAlertTs = new Date(d.last_backup_alert_at).getTime();
        if (!Number.isNaN(lastAlertTs) && now - lastAlertTs < COOLDOWN_MS) {
          continue;
        }
      }

      if (!d.last_backup_at) {
        overdueList.push({
          id: Number(d.id),
          name: String(d.name),
          ip: String(d.ip_address),
          reason: 'Nunca realizado',
        });
      } else {
        const ageDays = Math.floor(
          (now - new Date(d.last_backup_at).getTime()) / DAY_MS
        );
        if (ageDays >= overdueDays) {
          overdueList.push({
            id: Number(d.id),
            name: String(d.name),
            ip: String(d.ip_address),
            reason: `Último há ${ageDays} dia(s)`,
          });
        }
      }
    }

    if (overdueList.length === 0) continue;

    const nowStr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const lines = overdueList.map(
      (item) => `• *${item.name}* (${item.ip}) — ${item.reason}`
    );

    const text = [
      `📦 *NetSolutions — ALERTA DE BACKUP PENDENTE / ANTIGO*`,
      `🏢 *Empresa:* ${company.name}`,
      `📋 *Equipamentos (${overdueList.length}):*`,
      ...lines,
      '',
      `🕒 *Verificado em:* ${nowStr}`,
    ].join('\n');

    const sendRes = await sendEvolutionMessage({
      recipientId,
      text,
      alertType: 'backup_overdue',
      companyId: Number(company.id),
    });

    if (sendRes.sent) {
      companiesNotified++;
      devicesAlerted += overdueList.length;
      const nowIso = new Date().toISOString();
      await db('devices')
        .whereIn(
          'id',
          overdueList.map((i) => i.id)
        )
        .update({ last_backup_alert_at: nowIso });
    }
  }

  return { companiesNotified, devicesAlerted };
}
