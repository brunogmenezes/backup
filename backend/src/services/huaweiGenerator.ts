export interface HuaweiPreConfigOptions {
  companyName: string;
  companySlug: string;
  deviceName: string;
  deviceIp: string;
  model: string;
  snmpCommunity: string;
  hasGreVpn: boolean;
  greRemoteIp: string; // IP público do Huawei (source)
  greVpsIp: string; // IP público da VPS (destination, ex: 45.224.128.87)
  greTunnelIp: string; // IP do túnel no lado Huawei (ex: 172.16.99.2/30)
  huaweiTunnelName: string; // ex: Tunnel728
  ftpHost: string; // IP do túnel GRE da VPS (ex: 172.16.99.1) ou IP público se sem GRE
  ftpPort: number;
  ftpUser: string;
  ftpPassword: string;
  // Toggles
  includeIdentityAndClock: boolean;
  includeSnmp: boolean;
  includeScheduledBackup: boolean;
  includeGreVpn: boolean;
  // Schedule
  backupInterval: string; // '12h' | '1d' | '7d'
}

function cidrToIpAndMask(cidr: string): { ip: string; mask: string } {
  const clean = cidr.trim();
  const [ipPart, prefixStr] = clean.split('/');
  const ip = ipPart || '172.16.99.2';
  const prefix = Number(prefixStr);
  if (Number.isNaN(prefix) || prefix < 0 || prefix > 32) {
    return { ip, mask: '255.255.255.252' };
  }
  const maskInt = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  const mask = [
    (maskInt >>> 24) & 255,
    (maskInt >>> 16) & 255,
    (maskInt >>> 8) & 255,
    maskInt & 255,
  ].join('.');
  return { ip, mask };
}

function intervalToMinutes(interval: string): number {
  const clean = interval.trim().toLowerCase();
  if (clean === '12h') return 720;
  if (clean === '7d') return 10080;
  if (clean.endsWith('h')) {
    const h = Number(clean.slice(0, -1));
    if (!Number.isNaN(h) && h > 0) return h * 60;
  }
  if (clean.endsWith('d')) {
    const d = Number(clean.slice(0, -1));
    if (!Number.isNaN(d) && d > 0) return d * 1440;
  }
  return 1440;
}

function sanitizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function generateHuaweiPreConfig(opts: HuaweiPreConfigOptions): {
  script: string;
  fileName: string;
} {
  const safeDeviceToken = sanitizeToken(opts.deviceName) || 'huawei';
  const safeIpToken = opts.deviceIp.replace(/[^a-zA-Z0-9]/g, '-');
  const lines: string[] = [];

  lines.push('# ============================================================================');
  lines.push('# PRE-CONFIG HUAWEI VRP — NetSolutions Consultoria');
  lines.push(`# Empresa: ${opts.companyName}`);
  lines.push(`# Dispositivo: ${opts.deviceName} (${opts.model || 'Huawei VRP'})`);
  lines.push(`# IP de Gestao: ${opts.deviceIp}`);
  lines.push(`# Gerado em: ${new Date().toISOString()}`);
  lines.push('# ============================================================================');
  lines.push('');

  const needsSystemView =
    opts.includeIdentityAndClock ||
    opts.includeSnmp ||
    opts.includeGreVpn ||
    opts.includeScheduledBackup;

  if (needsSystemView) {
    lines.push('system-view');
    lines.push('');
  }

  // 1. Identidade, Relogio e NTP
  if (opts.includeIdentityAndClock) {
    lines.push('# 1. IDENTIDADE, FUSO HORARIO E NTP');
    lines.push(`sysname ${sanitizeToken(opts.deviceName) || 'HUAWEI-ROUTER'}`);
    lines.push('ntp-service unicast-server 200.160.7.186');
    lines.push('ntp-service unicast-server 201.49.148.135');
    lines.push('#');
    lines.push('');
  }

  // 2. SNMP
  if (opts.includeSnmp) {
    const community = opts.snmpCommunity || 'consultoria-ro';
    lines.push('# 2. MONITORAMENTO SNMP');
    lines.push('snmp-agent');
    lines.push('snmp-agent sys-info version v2c');
    lines.push(`snmp-agent community read ${community}`);
    lines.push('#');
    lines.push('');
  }

  // 3. Tunel GRE (exatamente no padrao NE40 / NE8000 VRP)
  if (opts.includeGreVpn) {
    const tunnelName = (opts.huaweiTunnelName || 'Tunnel728').trim();
    const { ip, mask } = cidrToIpAndMask(opts.greTunnelIp || '172.16.99.2/30');
    const sourceIp = opts.greRemoteIp || opts.deviceIp;
    const destIp = opts.greVpsIp || '45.224.128.87';

    lines.push('# 3. TUNEL VPN GRE (CONEXAO COM A VPS)');
    lines.push(`interface ${tunnelName}`);
    lines.push(' description BKP');
    lines.push(` ip address ${ip} ${mask}`);
    lines.push(' tunnel-protocol gre');
    lines.push(` source ${sourceIp}`);
    lines.push(` destination ${destIp}`);
    lines.push(' undo shutdown');
    lines.push(' quit');
    lines.push('#');
    lines.push('');
  }

  // 4. Backup agendado automatico para o Pure-FTPd (system-view no VRPv8 NE40/NE8000)
  if (opts.includeScheduledBackup) {
    const ftpHost = opts.ftpHost || '45.224.128.87';
    const ftpPort = opts.ftpPort || 21;
    const ftpUser = opts.ftpUser || opts.companySlug;
    const ftpPass = opts.ftpPassword || 'SENHA_FTP_AQUI';
    const intervalMin = intervalToMinutes(opts.backupInterval || '1d');

    lines.push('# 4. BACKUP AGENDADO AUTOMATICO VIA FTP (PURE-FTPD)');
    lines.push('# Executar em system-view ([~HOSTNAME]) — VRP encripta a senha automaticamente no commit');
    lines.push('#');
    lines.push(`set save-configuration interval ${intervalMin} delay 1`);
    lines.push(
      `set save-configuration backup-to-server server ${ftpHost} transport-type ftp port ${ftpPort} user ${ftpUser} password ${ftpPass}`
    );
    lines.push('#');
    lines.push('');
  }

  if (needsSystemView) {
    lines.push('commit');
    lines.push('return');
    lines.push('save');
  }

  return {
    script: lines.join('\n'),
    fileName: `preconfig-huawei-${safeDeviceToken}_${safeIpToken}.txt`,
  };
}
