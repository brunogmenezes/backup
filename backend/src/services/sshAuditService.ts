import { db } from '../db/connection';
import { decryptSecret } from '../utils/crypto';
import { discoverDeviceViaSsh, SshDiscoveryResult } from './sshDiscoveryService';
import { discoverDeviceViaTelnet } from './telnetService';
import { notifySshScenarioChange } from './evolutionService';

export interface DeviceFieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface SshAuditCheckRecord {
  id: number;
  deviceId: number;
  companyId: number;
  status: 'ok' | 'changed' | 'error';
  triggerType: 'scheduled' | 'manual';
  targetHost: string;
  changes: DeviceFieldChange[];
  snapshot: Partial<SshDiscoveryResult> | null;
  errorMessage: string | null;
  alertAcknowledged: boolean;
  checkedAt: string;
}

export function diffDeviceSnapshot(
  device: Record<string, unknown>,
  discovered: SshDiscoveryResult
): {
  changes: DeviceFieldChange[];
  updatePayload: Record<string, unknown>;
} {
  const changes: DeviceFieldChange[] = [];
  const updatePayload: Record<string, unknown> = {};

  const compare = (
    field: string,
    label: string,
    dbColumn: string,
    currentRaw: unknown,
    nextRaw: string | number | null | undefined,
    extraUpdate?: () => void
  ) => {
    if (nextRaw === null || nextRaw === undefined) return;
    const nextStr = String(nextRaw).trim();
    if (!nextStr) return; // Never overwrite existing data with empty string

    const currStr = String(currentRaw ?? '').trim();
    if (currStr !== nextStr) {
      // Only raise a change alert if there was already a previous value (or always track in diff)
      changes.push({
        field,
        label,
        before: currStr || '(vazio)',
        after: nextStr,
      });
      updatePayload[dbColumn] = nextRaw;
      if (extraUpdate) extraUpdate();
    }
  };

  compare('name', 'Identity / Nome', 'name', device.name, discovered.identity);
  compare('brand', 'Marca', 'brand', device.brand, discovered.brand);
  compare('model', 'Modelo', 'model', device.model, discovered.model);
  compare(
    'firmwareVersion',
    'Versão Firmware / OS',
    'firmware_version',
    device.firmware_version,
    discovered.firmwareVersion,
    () => {
      if (discovered.brand === 'MikroTik') {
        updatePayload.routeros_version = discovered.routerOsVersion;
      }
    }
  );
  compare(
    'snmpCommunity',
    'Community SNMP',
    'snmp_community',
    device.snmp_community,
    discovered.snmpCommunity
  );

  if (discovered.winboxPort !== null && discovered.winboxPort > 0) {
    compare(
      'winboxPort',
      'Porta Winbox',
      'winbox_port',
      device.winbox_port,
      discovered.winboxPort
    );
  }

  return { changes, updatePayload };
}

export function serializeSshCheckRow(row: Record<string, unknown>): SshAuditCheckRecord {
  let changes: DeviceFieldChange[] = [];
  let snapshot: Partial<SshDiscoveryResult> | null = null;
  try {
    if (row.changes_json) changes = JSON.parse(String(row.changes_json));
  } catch {
    changes = [];
  }
  try {
    if (row.snapshot_json) snapshot = JSON.parse(String(row.snapshot_json));
  } catch {
    snapshot = null;
  }

  return {
    id: Number(row.id),
    deviceId: Number(row.device_id),
    companyId: Number(row.company_id),
    status: String(row.status) as 'ok' | 'changed' | 'error',
    triggerType: String(row.trigger_type || 'scheduled') as 'scheduled' | 'manual',
    targetHost: String(row.target_host || ''),
    changes,
    snapshot,
    errorMessage: row.error_message ? String(row.error_message) : null,
    alertAcknowledged: Boolean(row.alert_acknowledged),
    checkedAt: String(row.checked_at),
  };
}

async function pruneOldHistory(deviceId: number, keep = 100): Promise<void> {
  const rows = await db('device_ssh_checks')
    .where({ device_id: deviceId })
    .orderBy('id', 'desc')
    .offset(keep)
    .select('id');

  if (rows.length > 0) {
    await db('device_ssh_checks')
      .whereIn(
        'id',
        rows.map((r) => Number(r.id))
      )
      .del();
  }
}

export async function auditDeviceViaSsh(
  deviceId: number,
  triggerType: 'scheduled' | 'manual' = 'manual'
): Promise<SshAuditCheckRecord | null> {
  const device = await db('devices').where({ id: deviceId }).first();
  if (!device) return null;

  const password = decryptSecret(device.password_enc);
  const enablePassword = decryptSecret(device.enable_password_enc);
  const protocol = device.access_protocol === 'telnet' ? 'telnet' : 'ssh';
  const accessPort = Number(device.ssh_port || (protocol === 'telnet' ? 23 : 22));
  const primaryHost = String(device.ip_address || '').trim();
  const greTunnelHost =
    Boolean(device.has_gre_vpn) && device.gre_tunnel_ip
      ? String(device.gre_tunnel_ip).split('/')[0].trim()
      : '';

  const checkedAt = new Date().toISOString();
  let usedHost = primaryHost;

  const runDiscover = (host: string) =>
    protocol === 'telnet'
      ? discoverDeviceViaTelnet({
          host,
          port: accessPort,
          username: String(device.username),
          password,
          enablePassword,
        })
      : discoverDeviceViaSsh({
          host,
          port: accessPort,
          username: String(device.username),
          password,
        });

  try {
    let discovered: SshDiscoveryResult;
    try {
      discovered = await runDiscover(primaryHost);
    } catch (primaryErr) {
      // Fallback: if primary IP timed out / unreachable and GRE tunnel IP is different, try GRE IP!
      const msg = (primaryErr as Error).message || '';
      const isNetworkErr =
        msg.includes('Tempo esgotado') ||
        msg.includes('inacessível') ||
        msg.includes('Timeout');
      if (isNetworkErr && greTunnelHost && greTunnelHost !== primaryHost) {
        usedHost = greTunnelHost;
        discovered = await runDiscover(greTunnelHost);
      } else {
        throw primaryErr;
      }
    }

    const { changes, updatePayload } = diffDeviceSnapshot(device, discovered);
    const hasChanges = changes.length > 0;
    const status: 'ok' | 'changed' = hasChanges ? 'changed' : 'ok';

    const deviceUpdate: Record<string, unknown> = {
      ...updatePayload,
      last_ssh_check_at: checkedAt,
      last_ssh_status: status,
      updated_at: db.fn.now(),
    };
    if (hasChanges) {
      deviceUpdate.has_unseen_changes = true;
    }

    await db('devices').where({ id: deviceId }).update(deviceUpdate);

    const snapshotSummary = {
      identity: discovered.identity,
      brand: discovered.brand,
      model: discovered.model,
      firmwareVersion: discovered.firmwareVersion,
      uptime: discovered.uptime,
      serialNumber: discovered.serialNumber,
      snmpCommunity: discovered.snmpCommunity,
      winboxPort: discovered.winboxPort,
    };

    const [insertedId] = await db('device_ssh_checks').insert({
      device_id: deviceId,
      company_id: device.company_id,
      status,
      trigger_type: triggerType,
      target_host: usedHost,
      changes_json: hasChanges ? JSON.stringify(changes) : null,
      snapshot_json: JSON.stringify(snapshotSummary),
      error_message: null,
      alert_acknowledged: !hasChanges,
      checked_at: checkedAt,
    });

    await pruneOldHistory(deviceId).catch(() => {});

    if (hasChanges) {
      notifySshScenarioChange({
        companyId: Number(device.company_id),
        deviceId,
        deviceName: String(updatePayload.name || device.name),
        deviceIp: String(device.ip_address),
        changes,
      }).catch((err) => console.error('[Evolution SSH Alert]', err));
    }

    const inserted = await db('device_ssh_checks').where({ id: insertedId }).first();
    return serializeSshCheckRow(inserted);
  } catch (err) {
    const errorMessage = (err as Error).message || 'Falha desconhecida ao conectar via SSH.';

    await db('devices')
      .where({ id: deviceId })
      .update({
        last_ssh_check_at: checkedAt,
        last_ssh_status: 'error',
      });

    const [insertedId] = await db('device_ssh_checks').insert({
      device_id: deviceId,
      company_id: device.company_id,
      status: 'error',
      trigger_type: triggerType,
      target_host: usedHost,
      changes_json: null,
      snapshot_json: null,
      error_message: errorMessage,
      alert_acknowledged: true,
      checked_at: checkedAt,
    });

    await pruneOldHistory(deviceId).catch(() => {});

    const inserted = await db('device_ssh_checks').where({ id: insertedId }).first();
    return serializeSshCheckRow(inserted);
  }
}

let runningGlobalAudit = false;

export async function auditAllDevicesViaSsh(
  triggerType: 'scheduled' | 'manual' = 'scheduled',
  companyId?: number
): Promise<{
  checked: number;
  ok: number;
  changed: number;
  errors: number;
  skipped?: boolean;
}> {
  if (!companyId && runningGlobalAudit) {
    return { checked: 0, ok: 0, changed: 0, errors: 0, skipped: true };
  }

  if (!companyId) runningGlobalAudit = true;

  try {
    const query = db('devices').select('id');
    if (companyId) query.where({ company_id: companyId });
    const rows = await query;

    let ok = 0;
    let changed = 0;
    let errors = 0;

    // Gentle concurrency: 2 SSH checks at a time
    const CONCURRENCY = 2;
    for (let i = 0; i < rows.length; i += CONCURRENCY) {
      const batch = rows.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        batch.map((r) => auditDeviceViaSsh(Number(r.id), triggerType))
      );
      for (const res of results) {
        if (!res) continue;
        if (res.status === 'changed') changed++;
        else if (res.status === 'error') errors++;
        else ok++;
      }
    }

    return { checked: rows.length, ok, changed, errors };
  } finally {
    if (!companyId) runningGlobalAudit = false;
  }
}
