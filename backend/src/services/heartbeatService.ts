import { execFile } from 'child_process';
import { promisify } from 'util';
import { db } from '../db/connection';
import { notifyConnectivityTransition } from './evolutionService';

const execFileAsync = promisify(execFile);

const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]{1,80}$/;

export interface DevicePingResult {
  deviceId: number;
  targetIp: string;
  viaGre: boolean;
  isOnline: boolean;
  latencyMs: number | null;
  checkedAt: string;
}

export function resolveDevicePingTarget(device: {
  ip_address: string;
  has_gre_vpn?: number | boolean | null;
  gre_tunnel_ip?: string | null;
}): { targetIp: string; viaGre: boolean } {
  const hasGre = Boolean(device.has_gre_vpn);
  const greTunnelHost = device.gre_tunnel_ip
    ? String(device.gre_tunnel_ip).split('/')[0].trim()
    : '';

  if (hasGre && greTunnelHost && SAFE_HOST_REGEX.test(greTunnelHost)) {
    return { targetIp: greTunnelHost, viaGre: true };
  }

  return {
    targetIp: String(device.ip_address || '').trim(),
    viaGre: false,
  };
}

export async function pingHostOnce(
  targetIp: string
): Promise<{ isOnline: boolean; latencyMs: number | null }> {
  const clean = targetIp.trim();
  if (!SAFE_HOST_REGEX.test(clean) || clean.startsWith('-')) {
    return { isOnline: false, latencyMs: null };
  }

  try {
    // 1 single ICMP echo request, 2 seconds timeout (very lightweight)
    const { stdout } = await execFileAsync('ping', ['-c', '1', '-W', '2', clean], {
      timeout: 4000,
      env: { ...process.env, LC_ALL: 'C', PATH: '/usr/local/sbin:/usr/sbin:/sbin:/usr/bin:/bin' },
    });

    const match = stdout.match(/time[=<]\s*([0-9]+(?:[.,][0-9]+)?)\s*ms/i);
    const latencyMs = match ? Number(match[1].replace(',', '.')) : null;
    return {
      isOnline: true,
      latencyMs: latencyMs !== null && !Number.isNaN(latencyMs) ? Math.round(latencyMs * 10) / 10 : null,
    };
  } catch {
    return { isOnline: false, latencyMs: null };
  }
}

export async function checkDeviceHeartbeat(
  deviceId: number
): Promise<DevicePingResult | null> {
  const device = await db('devices').where({ id: deviceId }).first();
  if (!device) return null;

  const previousOnline =
    device.is_online === null || device.is_online === undefined
      ? null
      : Boolean(device.is_online);

  const { targetIp, viaGre } = resolveDevicePingTarget(device);
  const { isOnline, latencyMs } = await pingHostOnce(targetIp);
  const checkedAt = new Date().toISOString();

  await db('devices')
    .where({ id: deviceId })
    .update({
      is_online: isOnline,
      last_ping_at: checkedAt,
      last_ping_ms: latencyMs,
      last_ping_target: targetIp,
    });

  // Trigger WhatsApp alert only on state transitions (Online -> Offline or Offline -> Online) to prevent spam
  if (previousOnline !== null && previousOnline !== isOnline) {
    notifyConnectivityTransition({
      companyId: Number(device.company_id),
      deviceId,
      deviceName: String(device.name),
      targetIp,
      viaGre,
      isOnline,
      latencyMs,
    }).catch((err) => console.error('[Evolution Heartbeat Alert]', err));
  }

  return {
    deviceId,
    targetIp,
    viaGre,
    isOnline,
    latencyMs,
    checkedAt,
  };
}

let runningGlobalSweep = false;

export async function checkAllHeartbeats(companyId?: number): Promise<{
  checked: number;
  online: number;
  offline: number;
  skipped?: boolean;
}> {
  if (!companyId && runningGlobalSweep) {
    return { checked: 0, online: 0, offline: 0, skipped: true };
  }

  if (!companyId) runningGlobalSweep = true;

  try {
    const query = db('devices').select('id');
    if (companyId) query.where({ company_id: companyId });
    const rows = await query;

    let online = 0;
    let offline = 0;

    // Lightweight bounded concurrency (4 at a time)
    const CONCURRENCY = 4;
    for (let i = 0; i < rows.length; i += CONCURRENCY) {
      const batch = rows.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        batch.map((r) => checkDeviceHeartbeat(Number(r.id)))
      );
      for (const res of results) {
        if (!res) continue;
        if (res.isOnline) online++;
        else offline++;
      }
    }

    return { checked: rows.length, online, offline };
  } finally {
    if (!companyId) runningGlobalSweep = false;
  }
}
