import { execFile } from 'child_process';
import { promisify } from 'util';
import { db } from '../db/connection';
import { listVpsGreTunnels } from './vpsGreService';

const execFileAsync = promisify(execFile);

export type IpamRole = 'gre' | 'management' | 'loopback' | 'p2p' | 'clients' | 'other';
export type IpamStatus = 'active' | 'reserved' | 'deprecated';

export interface ParsedCidr {
  inputIp: string;
  networkIp: string;
  broadcastIp: string;
  cidr: string; // normalized network CIDR, e.g. 172.16.0.0/24 or 172.16.0.4/30
  prefixLen: number;
  networkInt: number;
  broadcastInt: number;
  size: number;
  vpsTunnelIp: string; // e.g. .1/30 or .0/31
  remoteTunnelIp: string; // e.g. .2/30 or .1/31
}

export interface EffectiveAllocation {
  id: number | null; // null when auto-detected from Device or VPS without explicit ipam_allocations row
  prefixId: number;
  cidr: string;
  networkInt: number;
  broadcastInt: number;
  prefixLen: number;
  status: IpamStatus;
  source: 'ipam' | 'device' | 'vps';
  label: string;
  companyId: number | null;
  companyName: string | null;
  deviceId: number | null;
  deviceName: string | null;
  greInterface: string | null;
  vpsTunnelIp: string;
  remoteTunnelIp: string;
  notes: string;
  createdAt?: string;
}

export interface FreeGap {
  startInt: number;
  endInt: number;
  startIp: string;
  endIp: string;
  size: number;
  availableBlocks: number; // number of aligned target-mask blocks inside this gap
  firstBlockCidr: string | null;
  firstVpsTunnelIp: string | null;
  firstRemoteTunnelIp: string | null;
}

export interface GreSubnetSuggestion {
  prefixId: number;
  prefixCidr: string;
  prefixName: string;
  role: IpamRole;
  mask: number;
  subnetCidr: string;
  vpsTunnelIp: string;
  remoteTunnelIp: string;
  availableBlocks: number;
  utilizationPercent: number;
}

export interface IpamPrefixSummary {
  id: number;
  cidr: string;
  networkIp: string;
  broadcastIp: string;
  networkInt: number;
  broadcastInt: number;
  prefixLen: number;
  name: string;
  role: IpamRole;
  defaultSubnetMask: number;
  companyId: number | null;
  companyName: string | null;
  vlan: string;
  description: string;
  totalIps: number;
  usedIps: number;
  availableIps: number;
  utilizationPercent: number;
  allocationCount: number;
  nextAvailable: {
    mask: number;
    subnetCidr: string;
    vpsTunnelIp: string;
    remoteTunnelIp: string;
    availableBlocks: number;
  } | null;
  createdAt?: string;
}

export interface IpamBlockCell {
  cidr: string;
  networkInt: number;
  broadcastInt: number;
  vpsTunnelIp: string;
  remoteTunnelIp: string;
  state: 'free' | 'active' | 'reserved' | 'deprecated';
  allocation: EffectiveAllocation | null;
}

const IPV4_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.').map(Number);
  return (
    ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
  );
}

export function intToIp(num: number): string {
  const u = num >>> 0;
  return [
    (u >>> 24) & 255,
    (u >>> 16) & 255,
    (u >>> 8) & 255,
    u & 255,
  ].join('.');
}

export function buildPairIps(networkInt: number, prefixLen: number): {
  vpsTunnelIp: string;
  remoteTunnelIp: string;
} {
  if (prefixLen === 30) {
    return {
      vpsTunnelIp: `${intToIp(networkInt + 1)}/30`,
      remoteTunnelIp: `${intToIp(networkInt + 2)}/30`,
    };
  }
  if (prefixLen === 31) {
    return {
      vpsTunnelIp: `${intToIp(networkInt)}/31`,
      remoteTunnelIp: `${intToIp(networkInt + 1)}/31`,
    };
  }
  if (prefixLen === 32) {
    const ip = `${intToIp(networkInt)}/32`;
    return { vpsTunnelIp: ip, remoteTunnelIp: '' };
  }
  return {
    vpsTunnelIp: `${intToIp(networkInt + 1)}/${prefixLen}`,
    remoteTunnelIp: `${intToIp(networkInt + 2)}/${prefixLen}`,
  };
}

export function parseCidr(raw: string, label = 'CIDR'): ParsedCidr {
  const clean = raw.trim();
  const hasSlash = clean.includes('/');
  const [ipPart, maskPart] = hasSlash ? clean.split('/') : [clean, '32'];

  if (!ipPart || !IPV4_REGEX.test(ipPart)) {
    throw new Error(`${label} inválido: "${raw}". Use um endereço IPv4/máscara válido (ex: 172.16.0.0/24).`);
  }

  const prefixLen = Number(maskPart);
  if (!Number.isInteger(prefixLen) || prefixLen < 8 || prefixLen > 32) {
    throw new Error(`${label} com máscara inválida: "/${maskPart}". Use máscara entre /8 e /32.`);
  }

  const maskInt = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  const inputInt = ipToInt(ipPart);
  const networkInt = (inputInt & maskInt) >>> 0;
  const size = Math.pow(2, 32 - prefixLen);
  const broadcastInt = (networkInt + size - 1) >>> 0;
  const networkIp = intToIp(networkInt);
  const broadcastIp = intToIp(broadcastInt);
  const { vpsTunnelIp, remoteTunnelIp } = buildPairIps(networkInt, prefixLen);

  return {
    inputIp: ipPart,
    networkIp,
    broadcastIp,
    cidr: `${networkIp}/${prefixLen}`,
    prefixLen,
    networkInt,
    broadcastInt,
    size,
    vpsTunnelIp,
    remoteTunnelIp,
  };
}

export function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function mergeRanges(ranges: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function countAlignedBlocksInGap(gapStart: number, gapEnd: number, blockSize: number): {
  count: number;
  firstStart: number | null;
} {
  const firstAligned = Math.ceil(gapStart / blockSize) * blockSize;
  if (firstAligned + blockSize - 1 > gapEnd) {
    return { count: 0, firstStart: null };
  }
  const count = Math.floor((gapEnd - firstAligned + 1) / blockSize);
  return { count, firstStart: firstAligned };
}

interface DiscoveredExternalUse {
  parsed: ParsedCidr;
  source: 'device' | 'vps';
  role: IpamRole;
  label: string;
  companyId: number | null;
  companyName: string | null;
  deviceId: number | null;
  deviceName: string | null;
  greInterface: string | null;
  notes: string;
}

/**
 * Parses a route line like:
 * - "172.16.101.0/29"
 * - "172.16.10.2/32 via 172.16.201.1"
 * - "172.16.70.6" (host route without /32, as shown by `ip route`)
 */
export function parseRouteEntry(rawLine: string): { parsed: ParsedCidr; via: string | null } | null {
  const clean = rawLine.trim();
  if (!clean || clean === 'default') return null;

  const viaMatch = clean.match(/^([^\s]+)(?:\s+via\s+([^\s]+))?/i);
  if (!viaMatch) return null;

  const destToken = viaMatch[1].trim();
  const viaIp = viaMatch[2] ? viaMatch[2].trim() : null;

  // Reject link-local / loopback / multicast / default 0.0.0.0
  if (/^(0\.|127\.|169\.254\.|224\.|240\.)/.test(destToken)) {
    return null;
  }

  try {
    const parsed = parseCidr(destToken.includes('/') ? destToken : `${destToken}/32`);
    return { parsed, via: viaIp };
  } catch {
    return null;
  }
}

/**
 * Computes the enclosing parent prefix with a minimum size of /24:
 * - For /24../32 (e.g. 172.16.70.6/32 or 172.16.101.0/29), returns its /24 (172.16.70.0/24 or 172.16.101.0/24).
 * - For broader networks (< /24, e.g. 10.50.0.0/22), preserves the broader network CIDR.
 */
export function computeMinimumSlash24Parent(parsed: ParsedCidr): ParsedCidr {
  if (parsed.prefixLen < 24) {
    return parsed;
  }
  const slash24NetInt = (parsed.networkInt & 0xffffff00) >>> 0;
  return parseCidr(`${intToIp(slash24NetInt)}/24`);
}

function chooseDefaultMaskForAutoPrefix(role: IpamRole, childPrefixLen: number): number {
  if (role === 'gre' || role === 'p2p') {
    return childPrefixLen === 31 ? 31 : 30;
  }
  if (childPrefixLen === 32) return 32;
  if (childPrefixLen === 31) return 31;
  if (childPrefixLen === 29) return 29;
  return 30;
}

/**
 * Ensures an ipam_prefixes row exists covering `parsed`.
 * If none exists yet, automatically creates at least the enclosing /24 network
 * (without colliding with existing prefixes).
 */
export async function ensurePrefixForCidr(
  parsed: ParsedCidr,
  opts: {
    role: IpamRole;
    companyId?: number | null;
    companyName?: string | null;
    sourceHint?: string;
  }
): Promise<{ prefix: Record<string, unknown>; created: boolean } | null> {
  // 1. Reuse most specific existing prefix that already encloses this subnet
  const existingContaining = await db('ipam_prefixes')
    .where('network_int', '<=', parsed.networkInt)
    .andWhere('broadcast_int', '>=', parsed.broadcastInt)
    .orderBy('prefix_len', 'desc')
    .first();

  if (existingContaining) {
    return { prefix: existingContaining, created: false };
  }

  // 2. Build minimum /24 parent prefix
  const candidate = computeMinimumSlash24Parent(parsed);
  const allPrefixes = await db('ipam_prefixes').select('id', 'network_int', 'broadcast_int');

  const overlapsCandidate = allPrefixes.some((p) =>
    rangesOverlap(
      candidate.networkInt,
      candidate.broadcastInt,
      Number(p.network_int),
      Number(p.broadcast_int)
    )
  );

  let toCreate: ParsedCidr | null = null;
  if (!overlapsCandidate) {
    toCreate = candidate;
  } else {
    // Fallback: if /24 collides with a smaller manual prefix, check if child CIDR itself is free
    const overlapsChild = allPrefixes.some((p) =>
      rangesOverlap(
        parsed.networkInt,
        parsed.broadcastInt,
        Number(p.network_int),
        Number(p.broadcast_int)
      )
    );
    if (!overlapsChild) {
      toCreate = parsed;
    }
  }

  if (!toCreate) return null;

  const defaultMask = Math.max(
    toCreate.prefixLen,
    chooseDefaultMaskForAutoPrefix(opts.role, parsed.prefixLen)
  );

  const prefixTitle =
    opts.role === 'gre'
      ? `Túneis GRE ${toCreate.cidr}${opts.companyName ? ` — ${opts.companyName}` : ''}`
      : `Rede ${toCreate.cidr}${opts.companyName ? ` — ${opts.companyName}` : ' (Rota GRE)'}`;

  const [insertedId] = await db('ipam_prefixes').insert({
    cidr: toCreate.cidr,
    network_int: toCreate.networkInt,
    broadcast_int: toCreate.broadcastInt,
    prefix_len: toCreate.prefixLen,
    name: prefixTitle.slice(0, 120),
    role: opts.role,
    default_subnet_mask: defaultMask,
    company_id: opts.companyId ?? null,
    vlan: null,
    description: opts.sourceHint
      ? `Criado automaticamente pelo IPAM (${opts.sourceHint})`
      : 'Criado automaticamente a partir de rota/túnel GRE',
    created_at: db.fn.now(),
    updated_at: db.fn.now(),
  });

  const createdRow = await db('ipam_prefixes').where({ id: insertedId }).first();
  return createdRow ? { prefix: createdRow, created: true } : null;
}

/**
 * Inspects live Linux routing table (`ip -4 route show`) for static routes pointing to GRE interfaces
 * (e.g. `172.16.70.6 dev virtualnet03 scope link`, `172.16.101.0/29 dev bjnet01 scope link`).
 */
async function getKernelGreRoutes(greIfaces: Set<string>): Promise<Map<string, string[]>> {
  const byIface = new Map<string, string[]>();
  if (greIfaces.size === 0) return byIface;

  try {
    const { stdout } = await execFileAsync('ip', ['-4', 'route', 'show'], {
      env: { ...process.env, PATH: '/usr/local/sbin:/usr/sbin:/sbin:/usr/bin:/bin' },
      timeout: 3000,
    });
    for (const rawLine of stdout.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('default ') || /\bproto\s+kernel\b/i.test(line)) {
        continue;
      }
      const devMatch = line.match(/\bdev\s+([^\s]+)/);
      if (!devMatch) continue;
      const iface = devMatch[1].trim().toLowerCase();
      if (!greIfaces.has(iface)) continue;

      const destToken = line.split(/\s+/)[0];
      const viaMatch = line.match(/\bvia\s+([^\s]+)/);
      const routeStr = viaMatch ? `${destToken} via ${viaMatch[1]}` : destToken;
      const arr = byIface.get(iface) || [];
      arr.push(routeStr);
      byIface.set(iface, arr);
    }
  } catch {
    // non-Linux dev machine or `ip` unavailable
  }

  return byIface;
}

async function gatherExternalUses(): Promise<DiscoveredExternalUse[]> {
  const uses: DiscoveredExternalUse[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (item: DiscoveredExternalUse) => {
    const key = `${item.parsed.networkInt}-${item.parsed.broadcastInt}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    uses.push(item);
  };

  // Load all devices with companies so we can enrich routes pointing to registered device IPs
  const allDevices = await db('devices')
    .leftJoin('companies', 'devices.company_id', 'companies.id')
    .select(
      'devices.id',
      'devices.name',
      'devices.ip_address',
      'devices.company_id',
      'devices.has_gre_vpn',
      'devices.gre_vps_tunnel_ip',
      'devices.gre_tunnel_ip',
      'devices.gre_interface_name',
      'devices.gre_remote_ip',
      'devices.gre_routes',
      'companies.name as company_name'
    );

  const deviceByIp = new Map<
    string,
    { id: number; name: string; companyId: number | null; companyName: string | null }
  >();
  const deviceByIface = new Map<
    string,
    { id: number; name: string; companyId: number | null; companyName: string | null }
  >();
  const knownGreIfaces = new Set<string>();

  for (const row of allDevices) {
    const info = {
      id: Number(row.id),
      name: String(row.name),
      companyId: row.company_id ? Number(row.company_id) : null,
      companyName: row.company_name ? String(row.company_name) : null,
    };
    const ip = String(row.ip_address || '').trim();
    if (ip) deviceByIp.set(ip, info);
    if (row.gre_interface_name) {
      const iface = String(row.gre_interface_name).trim().toLowerCase();
      if (iface) {
        knownGreIfaces.add(iface);
        deviceByIface.set(iface, info);
      }
    }
  }

  // 1. Devices with GRE tunnels + their configured routes in database
  for (const row of allDevices) {
    if (!row.has_gre_vpn) continue;
    const iface = row.gre_interface_name
      ? String(row.gre_interface_name).trim().toLowerCase()
      : null;
    const companyId = row.company_id ? Number(row.company_id) : null;
    const companyName = row.company_name ? String(row.company_name) : null;

    const rawCidr = String(row.gre_vps_tunnel_ip || row.gre_tunnel_ip || '').trim();
    if (rawCidr && rawCidr.includes('/')) {
      try {
        const parsed = parseCidr(rawCidr);
        pushUnique({
          parsed,
          source: 'device',
          role: 'gre',
          label: iface ? `GRE ${iface} — ${row.name}` : `GRE ${row.name}`,
          companyId,
          companyName,
          deviceId: Number(row.id),
          deviceName: String(row.name),
          greInterface: iface,
          notes: row.gre_remote_ip ? `Peer remoto: ${row.gre_remote_ip}` : '',
        });
      } catch {
        // skip malformed legacy CIDR
      }
    }

    const rawRoutes = String(row.gre_routes || '').trim();
    if (rawRoutes) {
      for (const line of rawRoutes.split(/\r?\n/)) {
        const entry = parseRouteEntry(line);
        if (!entry) continue;
        const targetDev =
          entry.parsed.prefixLen === 32 ? deviceByIp.get(entry.parsed.networkIp) : undefined;
        pushUnique({
          parsed: entry.parsed,
          source: 'device',
          role: 'management',
          label: targetDev
            ? `Rota ${iface || 'GRE'} → ${targetDev.name}`
            : `Rota ${iface || 'GRE'} (${row.name})`,
          companyId: targetDev?.companyId ?? companyId,
          companyName: targetDev?.companyName ?? companyName,
          deviceId: targetDev?.id ?? Number(row.id),
          deviceName: targetDev?.name ?? String(row.name),
          greInterface: iface,
          notes: `Rota via túnel GRE ${iface || row.name}${entry.via ? ` (via ${entry.via})` : ''}`,
        });
      }
    }
  }

  // 2. Live VPS GRE tunnels & routes from /etc/network/interfaces* + live kernel `ip route`
  try {
    const vpsData = await listVpsGreTunnels();
    for (const tun of vpsData.tunnels) {
      const iface = tun.interfaceName.trim().toLowerCase();
      knownGreIfaces.add(iface);
      const linkedDev = deviceByIface.get(iface) || null;

      if (tun.address && tun.address.includes('/')) {
        try {
          const parsed = parseCidr(tun.address);
          pushUnique({
            parsed,
            source: linkedDev ? 'device' : 'vps',
            role: 'gre',
            label: linkedDev
              ? `GRE ${iface} — ${linkedDev.name}`
              : `VPS GRE ${tun.interfaceName}${tun.remoteIp ? ` (${tun.remoteIp})` : ''}`,
            companyId: linkedDev?.companyId ?? null,
            companyName: linkedDev?.companyName ?? null,
            deviceId: linkedDev?.id ?? null,
            deviceName: linkedDev?.name ?? null,
            greInterface: iface,
            notes: `Detectado automaticamente em ${tun.sourceFile} (${tun.isUp ? 'UP' : 'DOWN'})`,
          });
        } catch {
          // skip
        }
      }

      for (const routeLine of tun.routes || []) {
        const entry = parseRouteEntry(routeLine);
        if (!entry) continue;
        const targetDev =
          entry.parsed.prefixLen === 32 ? deviceByIp.get(entry.parsed.networkIp) : undefined;
        pushUnique({
          parsed: entry.parsed,
          source: linkedDev || targetDev ? 'device' : 'vps',
          role: 'management',
          label: targetDev
            ? `Rota ${iface} → ${targetDev.name}`
            : linkedDev
              ? `Rota ${iface} (${linkedDev.name})`
              : `Rota VPS GRE ${tun.interfaceName}`,
          companyId: targetDev?.companyId ?? linkedDev?.companyId ?? null,
          companyName: targetDev?.companyName ?? linkedDev?.companyName ?? null,
          deviceId: targetDev?.id ?? linkedDev?.id ?? null,
          deviceName: targetDev?.name ?? linkedDev?.name ?? null,
          greInterface: iface,
          notes: `Rota em ${tun.sourceFile} via ${tun.interfaceName}${entry.via ? ` (via ${entry.via})` : ''}`,
        });
      }
    }

    // 3. Active Linux kernel static routes pointing to any known GRE interface
    const kernelRoutesByIface = await getKernelGreRoutes(knownGreIfaces);
    for (const [iface, routeLines] of kernelRoutesByIface.entries()) {
      const linkedDev = deviceByIface.get(iface) || null;
      for (const routeLine of routeLines) {
        const entry = parseRouteEntry(routeLine);
        if (!entry) continue;
        const targetDev =
          entry.parsed.prefixLen === 32 ? deviceByIp.get(entry.parsed.networkIp) : undefined;
        pushUnique({
          parsed: entry.parsed,
          source: linkedDev || targetDev ? 'device' : 'vps',
          role: 'management',
          label: targetDev
            ? `Rota ${iface} → ${targetDev.name}`
            : linkedDev
              ? `Rota ${iface} (${linkedDev.name})`
              : `Rota ativa GRE ${iface}`,
          companyId: targetDev?.companyId ?? linkedDev?.companyId ?? null,
          companyName: targetDev?.companyName ?? linkedDev?.companyName ?? null,
          deviceId: targetDev?.id ?? linkedDev?.id ?? null,
          deviceName: targetDev?.name ?? linkedDev?.name ?? null,
          greInterface: iface,
          notes: `Rota ativa no kernel da VPS via ${iface}${entry.via ? ` (via ${entry.via})` : ''}`,
        });
      }
    }
  } catch {
    // non-Linux dev machine or unreadable interfaces
  }

  return uses;
}

function buildEffectiveAllocationsForPrefix(
  prefixRow: Record<string, unknown>,
  manualRows: Array<Record<string, unknown>>,
  externalUses: DiscoveredExternalUse[]
): EffectiveAllocation[] {
  const prefixId = Number(prefixRow.id);
  const pStart = Number(prefixRow.network_int);
  const pEnd = Number(prefixRow.broadcast_int);

  const list: EffectiveAllocation[] = [];

  for (const row of manualRows) {
    const netInt = Number(row.network_int);
    const bcastInt = Number(row.broadcast_int);
    const pLen = Number(row.prefix_len);
    const { vpsTunnelIp, remoteTunnelIp } = buildPairIps(netInt, pLen);
    list.push({
      id: Number(row.id),
      prefixId,
      cidr: String(row.cidr),
      networkInt: netInt,
      broadcastInt: bcastInt,
      prefixLen: pLen,
      status: (String(row.status || 'active') as IpamStatus),
      source: 'ipam',
      label: String(row.label || ''),
      companyId: row.company_id ? Number(row.company_id) : null,
      companyName: row.company_name ? String(row.company_name) : null,
      deviceId: row.device_id ? Number(row.device_id) : null,
      deviceName: row.device_name ? String(row.device_name) : null,
      greInterface: row.gre_interface ? String(row.gre_interface) : null,
      vpsTunnelIp,
      remoteTunnelIp,
      notes: String(row.notes || ''),
      createdAt: row.created_at ? String(row.created_at) : undefined,
    });
  }

  // Merge external Device/VPS uses that fall inside this prefix and aren't already covered by an explicit IPAM allocation
  for (const ext of externalUses) {
    if (ext.parsed.networkInt < pStart || ext.parsed.broadcastInt > pEnd) {
      continue;
    }
    const alreadyDocumented = list.some(
      (a) =>
        a.networkInt === ext.parsed.networkInt &&
        a.broadcastInt === ext.parsed.broadcastInt
    );
    if (alreadyDocumented) continue;

    list.push({
      id: null,
      prefixId,
      cidr: ext.parsed.cidr,
      networkInt: ext.parsed.networkInt,
      broadcastInt: ext.parsed.broadcastInt,
      prefixLen: ext.parsed.prefixLen,
      status: 'active',
      source: ext.source,
      label: ext.label,
      companyId: ext.companyId,
      companyName: ext.companyName,
      deviceId: ext.deviceId,
      deviceName: ext.deviceName,
      greInterface: ext.greInterface,
      vpsTunnelIp: ext.parsed.vpsTunnelIp,
      remoteTunnelIp: ext.parsed.remoteTunnelIp,
      notes: ext.notes,
    });
  }

  list.sort((a, b) => a.networkInt - b.networkInt || a.prefixLen - b.prefixLen);
  return list;
}

function computePrefixStatsAndGaps(
  pStart: number,
  pEnd: number,
  targetMask: number,
  allocations: EffectiveAllocation[]
): {
  totalIps: number;
  usedIps: number;
  availableIps: number;
  utilizationPercent: number;
  gaps: FreeGap[];
  nextAvailable: IpamPrefixSummary['nextAvailable'];
} {
  const totalIps = pEnd - pStart + 1;
  const activeRanges = allocations
    .filter((a) => a.status !== 'deprecated')
    .map((a) => ({
      start: Math.max(pStart, a.networkInt),
      end: Math.min(pEnd, a.broadcastInt),
    }));

  const merged = mergeRanges(activeRanges);
  let usedIps = 0;
  for (const r of merged) {
    usedIps += r.end - r.start + 1;
  }
  const availableIps = Math.max(0, totalIps - usedIps);
  const utilizationPercent =
    totalIps > 0 ? Math.min(100, Math.round((usedIps / totalIps) * 1000) / 10) : 0;

  const blockSize = Math.pow(2, 32 - targetMask);
  const rawGaps: Array<{ start: number; end: number }> = [];
  let cursor = pStart;
  for (const r of merged) {
    if (r.start > cursor) {
      rawGaps.push({ start: cursor, end: r.start - 1 });
    }
    cursor = Math.max(cursor, r.end + 1);
  }
  if (cursor <= pEnd) {
    rawGaps.push({ start: cursor, end: pEnd });
  }

  let totalAvailableBlocks = 0;
  let firstAvailableBlockStart: number | null = null;

  const gaps: FreeGap[] = rawGaps.map((g) => {
    const { count, firstStart } = countAlignedBlocksInGap(g.start, g.end, blockSize);
    totalAvailableBlocks += count;
    if (firstAvailableBlockStart === null && firstStart !== null) {
      firstAvailableBlockStart = firstStart;
    }
    const pair = firstStart !== null ? buildPairIps(firstStart, targetMask) : null;
    return {
      startInt: g.start,
      endInt: g.end,
      startIp: intToIp(g.start),
      endIp: intToIp(g.end),
      size: g.end - g.start + 1,
      availableBlocks: count,
      firstBlockCidr: firstStart !== null ? `${intToIp(firstStart)}/${targetMask}` : null,
      firstVpsTunnelIp: pair?.vpsTunnelIp ?? null,
      firstRemoteTunnelIp: pair?.remoteTunnelIp ?? null,
    };
  });

  let nextAvailable: IpamPrefixSummary['nextAvailable'] = null;
  if (firstAvailableBlockStart !== null) {
    const pair = buildPairIps(firstAvailableBlockStart, targetMask);
    nextAvailable = {
      mask: targetMask,
      subnetCidr: `${intToIp(firstAvailableBlockStart)}/${targetMask}`,
      vpsTunnelIp: pair.vpsTunnelIp,
      remoteTunnelIp: pair.remoteTunnelIp,
      availableBlocks: totalAvailableBlocks,
    };
  }

  return {
    totalIps,
    usedIps,
    availableIps,
    utilizationPercent,
    gaps,
    nextAvailable,
  };
}

export async function listIpamPrefixes(filters?: {
  role?: string;
  search?: string;
}): Promise<IpamPrefixSummary[]> {
  let query = db('ipam_prefixes')
    .leftJoin('companies', 'ipam_prefixes.company_id', 'companies.id')
    .select('ipam_prefixes.*', 'companies.name as company_name')
    .orderBy('ipam_prefixes.network_int', 'asc');

  if (filters?.role && filters.role !== 'all') {
    query = query.where('ipam_prefixes.role', filters.role);
  }
  if (filters?.search?.trim()) {
    const q = `%${filters.search.trim()}%`;
    query = query.where(function () {
      this.where('ipam_prefixes.cidr', 'like', q)
        .orWhere('ipam_prefixes.name', 'like', q)
        .orWhere('ipam_prefixes.description', 'like', q)
        .orWhere('ipam_prefixes.vlan', 'like', q)
        .orWhere('companies.name', 'like', q);
    });
  }

  const prefixRows = await query;
  if (prefixRows.length === 0) return [];

  const prefixIds = prefixRows.map((p) => Number(p.id));
  const manualAllocs = await db('ipam_allocations')
    .leftJoin('companies', 'ipam_allocations.company_id', 'companies.id')
    .leftJoin('devices', 'ipam_allocations.device_id', 'devices.id')
    .whereIn('ipam_allocations.prefix_id', prefixIds)
    .select(
      'ipam_allocations.*',
      'companies.name as company_name',
      'devices.name as device_name'
    );

  const allocsByPrefix = new Map<number, Array<Record<string, unknown>>>();
  for (const a of manualAllocs) {
    const pid = Number(a.prefix_id);
    const arr = allocsByPrefix.get(pid) || [];
    arr.push(a);
    allocsByPrefix.set(pid, arr);
  }

  const externalUses = await gatherExternalUses();

  return prefixRows.map((p) => {
    const pid = Number(p.id);
    const pStart = Number(p.network_int);
    const pEnd = Number(p.broadcast_int);
    const pLen = Number(p.prefix_len);
    const defaultMask = Math.max(pLen, Number(p.default_subnet_mask || 30));

    const effective = buildEffectiveAllocationsForPrefix(
      p,
      allocsByPrefix.get(pid) || [],
      externalUses
    );
    const stats = computePrefixStatsAndGaps(pStart, pEnd, defaultMask, effective);

    return {
      id: pid,
      cidr: String(p.cidr),
      networkIp: intToIp(pStart),
      broadcastIp: intToIp(pEnd),
      networkInt: pStart,
      broadcastInt: pEnd,
      prefixLen: pLen,
      name: String(p.name),
      role: String(p.role || 'gre') as IpamRole,
      defaultSubnetMask: defaultMask,
      companyId: p.company_id ? Number(p.company_id) : null,
      companyName: p.company_name ? String(p.company_name) : null,
      vlan: String(p.vlan || ''),
      description: String(p.description || ''),
      totalIps: stats.totalIps,
      usedIps: stats.usedIps,
      availableIps: stats.availableIps,
      utilizationPercent: stats.utilizationPercent,
      allocationCount: effective.length,
      nextAvailable: stats.nextAvailable,
      createdAt: p.created_at ? String(p.created_at) : undefined,
    };
  });
}

export async function getIpamPrefixDetail(
  prefixId: number,
  requestedMask?: number
): Promise<{
  prefix: IpamPrefixSummary;
  allocations: EffectiveAllocation[];
  gaps: FreeGap[];
  gridMask: number;
  gridBlocks: IpamBlockCell[];
  gridTruncated: boolean;
} | null> {
  const p = await db('ipam_prefixes')
    .leftJoin('companies', 'ipam_prefixes.company_id', 'companies.id')
    .where('ipam_prefixes.id', prefixId)
    .select('ipam_prefixes.*', 'companies.name as company_name')
    .first();

  if (!p) return null;

  const manualAllocs = await db('ipam_allocations')
    .leftJoin('companies', 'ipam_allocations.company_id', 'companies.id')
    .leftJoin('devices', 'ipam_allocations.device_id', 'devices.id')
    .where('ipam_allocations.prefix_id', prefixId)
    .select(
      'ipam_allocations.*',
      'companies.name as company_name',
      'devices.name as device_name'
    );

  const externalUses = await gatherExternalUses();
  const effective = buildEffectiveAllocationsForPrefix(p, manualAllocs, externalUses);

  const pStart = Number(p.network_int);
  const pEnd = Number(p.broadcast_int);
  const pLen = Number(p.prefix_len);
  const defaultMask = Math.max(pLen, Number(p.default_subnet_mask || 30));
  const targetMask = requestedMask
    ? Math.min(32, Math.max(pLen, requestedMask))
    : defaultMask;

  const stats = computePrefixStatsAndGaps(pStart, pEnd, targetMask, effective);

  // Build NetBox-style visual grid (cap at 256 cells so /16 networks stay fast)
  const blockSize = Math.pow(2, 32 - targetMask);
  const totalBlocks = Math.floor((pEnd - pStart + 1) / blockSize);
  const maxCells = 256;
  const gridTruncated = totalBlocks > maxCells;
  const cellsToRender = Math.min(totalBlocks, maxCells);

  const gridBlocks: IpamBlockCell[] = [];
  for (let i = 0; i < cellsToRender; i++) {
    const bStart = pStart + i * blockSize;
    const bEnd = bStart + blockSize - 1;
    const overlapping = effective.find((a) =>
      rangesOverlap(bStart, bEnd, a.networkInt, a.broadcastInt)
    );
    const pair = buildPairIps(bStart, targetMask);
    gridBlocks.push({
      cidr: `${intToIp(bStart)}/${targetMask}`,
      networkInt: bStart,
      broadcastInt: bEnd,
      vpsTunnelIp: pair.vpsTunnelIp,
      remoteTunnelIp: pair.remoteTunnelIp,
      state: overlapping ? overlapping.status : 'free',
      allocation: overlapping || null,
    });
  }

  const prefix: IpamPrefixSummary = {
    id: Number(p.id),
    cidr: String(p.cidr),
    networkIp: intToIp(pStart),
    broadcastIp: intToIp(pEnd),
    networkInt: pStart,
    broadcastInt: pEnd,
    prefixLen: pLen,
    name: String(p.name),
    role: String(p.role || 'gre') as IpamRole,
    defaultSubnetMask: defaultMask,
    companyId: p.company_id ? Number(p.company_id) : null,
    companyName: p.company_name ? String(p.company_name) : null,
    vlan: String(p.vlan || ''),
    description: String(p.description || ''),
    totalIps: stats.totalIps,
    usedIps: stats.usedIps,
    availableIps: stats.availableIps,
    utilizationPercent: stats.utilizationPercent,
    allocationCount: effective.length,
    nextAvailable: stats.nextAvailable,
    createdAt: p.created_at ? String(p.created_at) : undefined,
  };

  return {
    prefix,
    allocations: effective,
    gaps: stats.gaps,
    gridMask: targetMask,
    gridBlocks,
    gridTruncated,
  };
}

/**
 * Returns next available GRE /30 or /31 subnets across registered IPAM prefixes
 * (prioritizing prefixes with role='gre', then 'p2p', then others).
 */
export async function getAvailableGreSuggestions(opts?: {
  mask?: 30 | 31;
  prefixId?: number;
}): Promise<GreSubnetSuggestion[]> {
  let query = db('ipam_prefixes').orderBy('network_int', 'asc');
  if (opts?.prefixId) {
    query = query.where({ id: opts.prefixId });
  }
  const prefixes = await query;
  if (prefixes.length === 0) return [];

  // Prioritize role='gre' first, then 'p2p', then others
  const roleOrder: Record<string, number> = {
    gre: 0,
    p2p: 1,
    management: 2,
    loopback: 3,
    clients: 4,
    other: 5,
  };
  prefixes.sort(
    (a, b) =>
      (roleOrder[String(a.role)] ?? 9) - (roleOrder[String(b.role)] ?? 9) ||
      Number(a.network_int) - Number(b.network_int)
  );

  const manualAllocs = await db('ipam_allocations')
    .leftJoin('companies', 'ipam_allocations.company_id', 'companies.id')
    .leftJoin('devices', 'ipam_allocations.device_id', 'devices.id')
    .select(
      'ipam_allocations.*',
      'companies.name as company_name',
      'devices.name as device_name'
    );

  const allocsByPrefix = new Map<number, Array<Record<string, unknown>>>();
  for (const a of manualAllocs) {
    const pid = Number(a.prefix_id);
    const arr = allocsByPrefix.get(pid) || [];
    arr.push(a);
    allocsByPrefix.set(pid, arr);
  }

  const externalUses = await gatherExternalUses();
  const suggestions: GreSubnetSuggestion[] = [];

  for (const p of prefixes) {
    const pid = Number(p.id);
    const pStart = Number(p.network_int);
    const pEnd = Number(p.broadcast_int);
    const pLen = Number(p.prefix_len);
    const mask = opts?.mask ?? (Number(p.default_subnet_mask) === 31 ? 31 : 30);

    if (pLen > mask) continue;

    const effective = buildEffectiveAllocationsForPrefix(
      p,
      allocsByPrefix.get(pid) || [],
      externalUses
    );
    const stats = computePrefixStatsAndGaps(pStart, pEnd, mask, effective);

    if (stats.nextAvailable) {
      suggestions.push({
        prefixId: pid,
        prefixCidr: String(p.cidr),
        prefixName: String(p.name),
        role: String(p.role || 'gre') as IpamRole,
        mask,
        subnetCidr: stats.nextAvailable.subnetCidr,
        vpsTunnelIp: stats.nextAvailable.vpsTunnelIp,
        remoteTunnelIp: stats.nextAvailable.remoteTunnelIp,
        availableBlocks: stats.nextAvailable.availableBlocks,
        utilizationPercent: stats.utilizationPercent,
      });
    }
  }

  return suggestions;
}

async function upsertAutoAllocation(params: {
  parsed: ParsedCidr;
  role: IpamRole;
  label: string;
  companyId?: number | null;
  companyName?: string | null;
  deviceId?: number | null;
  greInterface?: string | null;
  notes?: string;
  sourceHint?: string;
}): Promise<{ createdPrefix: boolean; createdAlloc: boolean }> {
  const ensured = await ensurePrefixForCidr(params.parsed, {
    role: params.role,
    companyId: params.companyId ?? null,
    companyName: params.companyName ?? null,
    sourceHint: params.sourceHint,
  });
  if (!ensured) {
    return { createdPrefix: false, createdAlloc: false };
  }

  const prefixId = Number(ensured.prefix.id);
  const existing = await db('ipam_allocations')
    .where({
      prefix_id: prefixId,
      network_int: params.parsed.networkInt,
      broadcast_int: params.parsed.broadcastInt,
    })
    .first();

  if (existing) {
    await db('ipam_allocations')
      .where({ id: existing.id })
      .update({
        status: 'active',
        label: params.label,
        company_id: params.companyId ?? existing.company_id ?? null,
        device_id: params.deviceId ?? existing.device_id ?? null,
        gre_interface: params.greInterface || existing.gre_interface || null,
        notes: params.notes || existing.notes || null,
        updated_at: db.fn.now(),
      });
    return { createdPrefix: ensured.created, createdAlloc: false };
  }

  await db('ipam_allocations').insert({
    prefix_id: prefixId,
    cidr: params.parsed.cidr,
    network_int: params.parsed.networkInt,
    broadcast_int: params.parsed.broadcastInt,
    prefix_len: params.parsed.prefixLen,
    status: 'active',
    label: params.label,
    company_id: params.companyId ?? null,
    device_id: params.deviceId ?? null,
    gre_interface: params.greInterface || null,
    notes: params.notes || null,
    created_at: db.fn.now(),
    updated_at: db.fn.now(),
  });
  return { createdPrefix: ensured.created, createdAlloc: true };
}

/**
 * Automatically records or updates IPAM prefixes (at least /24) and allocations whenever
 * a Device GRE tunnel (and its routes) or standalone VPS GRE tunnel is created/updated.
 */
export async function syncGreAllocationInIpam(params: {
  tunnelCidr?: string;
  routes?: string;
  label: string;
  companyId?: number | null;
  companyName?: string | null;
  deviceId?: number | null;
  greInterface?: string | null;
  notes?: string;
}): Promise<void> {
  try {
    // Remove previous auto-linked allocations for this device so removed routes don't stay stale
    if (params.deviceId) {
      await db('ipam_allocations').where({ device_id: params.deviceId }).delete();
    }

    let resolvedCompanyName = params.companyName || null;
    if (!resolvedCompanyName && params.companyId) {
      const comp = await db('companies')
        .where({ id: params.companyId })
        .select('name')
        .first();
      if (comp?.name) resolvedCompanyName = String(comp.name);
    }

    const iface = params.greInterface ? params.greInterface.trim().toLowerCase() : null;

    // 1. Document GRE tunnel subnet (auto-creates at least /24 if missing)
    const rawTunnel = (params.tunnelCidr || '').trim();
    if (rawTunnel && rawTunnel.includes('/')) {
      const parsedTunnel = parseCidr(rawTunnel);
      await upsertAutoAllocation({
        parsed: parsedTunnel,
        role: 'gre',
        label: params.label,
        companyId: params.companyId ?? null,
        companyName: resolvedCompanyName,
        deviceId: params.deviceId ?? null,
        greInterface: iface,
        notes: params.notes || '',
        sourceHint: iface ? `túnel GRE ${iface}` : params.label,
      });
    }

    // 2. Document every route attached to this GRE tunnel (auto-creates at least /24 per network)
    const rawRoutes = (params.routes || '').trim();
    if (rawRoutes) {
      const companyDevices = params.companyId
        ? await db('devices')
            .where({ company_id: params.companyId })
            .select('id', 'name', 'ip_address')
        : [];
      const devByIp = new Map<string, { id: number; name: string }>();
      for (const d of companyDevices) {
        if (d.ip_address) {
          devByIp.set(String(d.ip_address).trim(), {
            id: Number(d.id),
            name: String(d.name),
          });
        }
      }

      for (const line of rawRoutes.split(/\r?\n/)) {
        const entry = parseRouteEntry(line);
        if (!entry) continue;
        const matchedDev =
          entry.parsed.prefixLen === 32 ? devByIp.get(entry.parsed.networkIp) : undefined;
        await upsertAutoAllocation({
          parsed: entry.parsed,
          role: 'management',
          label: matchedDev
            ? `Rota ${iface || 'GRE'} → ${matchedDev.name}`
            : `Rota ${iface || 'GRE'} (${params.label})`,
          companyId: params.companyId ?? null,
          companyName: resolvedCompanyName,
          deviceId: params.deviceId ?? null,
          greInterface: iface,
          notes: `Rota via túnel GRE ${iface || params.label}${entry.via ? ` (via ${entry.via})` : ''}`,
          sourceHint: `rota GRE ${entry.parsed.cidr}${iface ? ` via ${iface}` : ''}`,
        });
      }
    }
  } catch (err) {
    console.error('[IPAM Sync]', err);
  }
}

export async function releaseGreAllocationByInterface(greInterface: string): Promise<void> {
  try {
    const clean = greInterface.trim().toLowerCase();
    if (!clean) return;
    await db('ipam_allocations').where({ gre_interface: clean }).delete();
  } catch (err) {
    console.error('[IPAM Release]', err);
  }
}

export async function releaseGreAllocationByDevice(deviceId: number): Promise<void> {
  try {
    await db('ipam_allocations').where({ device_id: deviceId }).delete();
  } catch (err) {
    console.error('[IPAM Release Device]', err);
  }
}

/**
 * Discovers all GRE tunnels & GRE routes (from devices, /etc/network/interfaces* and live kernel routes),
 * auto-creates at least the enclosing /24 prefix whenever missing, and documents every allocation in IPAM.
 */
export async function importDiscoveredUsesToIpam(): Promise<{
  createdPrefixes: number;
  imported: number;
  skipped: number;
}> {
  const externalUses = await gatherExternalUses();
  let createdPrefixes = 0;
  let imported = 0;
  let skipped = 0;

  for (const ext of externalUses) {
    try {
      const ensured = await ensurePrefixForCidr(ext.parsed, {
        role: ext.role,
        companyId: ext.companyId,
        companyName: ext.companyName,
        sourceHint: ext.greInterface
          ? `${ext.role === 'gre' ? 'túnel' : 'rota'} GRE ${ext.greInterface}`
          : ext.label,
      });
      if (!ensured) {
        skipped++;
        continue;
      }
      if (ensured.created) {
        createdPrefixes++;
      }

      const prefixId = Number(ensured.prefix.id);
      const exists = await db('ipam_allocations')
        .where({
          prefix_id: prefixId,
          network_int: ext.parsed.networkInt,
          broadcast_int: ext.parsed.broadcastInt,
        })
        .first();

      if (exists) {
        skipped++;
        continue;
      }

      await db('ipam_allocations').insert({
        prefix_id: prefixId,
        cidr: ext.parsed.cidr,
        network_int: ext.parsed.networkInt,
        broadcast_int: ext.parsed.broadcastInt,
        prefix_len: ext.parsed.prefixLen,
        status: 'active',
        label: ext.label,
        company_id: ext.companyId,
        device_id: ext.deviceId,
        gre_interface: ext.greInterface,
        notes: ext.notes,
        created_at: db.fn.now(),
        updated_at: db.fn.now(),
      });
      imported++;
    } catch {
      skipped++;
    }
  }

  return { createdPrefixes, imported, skipped };
}
