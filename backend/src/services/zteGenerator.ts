export interface ZtePreConfigOptions {
  companyName: string;
  companySlug: string;
  deviceName: string;
  deviceIp: string;
  model: string;
  snmpCommunity: string;
  ftpHost: string;
  ftpPort: number;
  ftpUser: string;
  ftpPassword: string;
  includeAutoWrite: boolean;
  includeScheduledBackup: boolean;
  includeSnmp: boolean;
  backupScheduleTime: string; // e.g. 03:00:00
}

export function sanitizeZteFolderName(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'olt-zte'
  );
}

export function generateZtePreConfig(opts: ZtePreConfigOptions): {
  script: string;
  fileName: string;
  ftpSubdir: string;
} {
  const safeDeviceToken = sanitizeZteFolderName(opts.deviceName);
  const safeIpToken = opts.deviceIp.replace(/[^a-zA-Z0-9]/g, '-');
  const ftpHost = opts.ftpHost || '45.224.128.87';
  const ftpUser = opts.ftpUser || opts.companySlug;
  const ftpPass = opts.ftpPassword || 'SENHA_FTP_AQUI';
  const scheduleTime = opts.backupScheduleTime || '03:00:00';

  const lines: string[] = [];
  lines.push('# ============================================================================');
  lines.push('# PRE-CONFIG OLT ZTE ZXAN (C300 / C320) — NetSolutions Consultoria');
  lines.push(`# Empresa: ${opts.companyName}`);
  lines.push(`# Dispositivo: ${opts.deviceName} (${opts.model || 'ZTE ZXAN'})`);
  lines.push(`# IP de Gestao: ${opts.deviceIp}`);
  lines.push(`# Gerado em: ${new Date().toISOString()}`);
  lines.push('# ============================================================================');
  lines.push('');

  const needsConfigMode =
    opts.includeAutoWrite || opts.includeScheduledBackup || opts.includeSnmp;

  if (needsConfigMode) {
    lines.push('configure terminal');
    lines.push('');
  }

  if (opts.includeAutoWrite) {
    lines.push('# 1. AUTO-WRITE DIARIO (SALVA RUNNING-CONFIG EM STARTRUN.DAT)');
    lines.push('auto-write enable');
    lines.push('auto-write 02:30:00 everyday');
    lines.push('');
  }

  if (opts.includeSnmp) {
    const community = opts.snmpCommunity || 'consultoria-ro';
    lines.push('# 2. MONITORAMENTO SNMP (LEITURA)');
    lines.push(`snmp-server community ${community} view AllView ro`);
    lines.push('');
  }

  if (opts.includeScheduledBackup) {
    lines.push('# 3. BACKUP AUTOMATICO VIA FTP PARA O PURE-FTPD');
    lines.push(
      `file-server auto-backup cfg server-index 1 ftp ipaddress ${ftpHost} path ${safeDeviceToken} user ${ftpUser} password ${ftpPass}`
    );
    lines.push('auto-backup condition cfg-changed hold-off-time 1 max-hold-off-time 2');
    lines.push(`# (Alternativa periodica diaria em firmwares V2.x: auto-backup period cfg ${scheduleTime} interval 24)`);
    lines.push('');
  }

  if (needsConfigMode) {
    lines.push('end');
    lines.push('write');
    lines.push('');
  }

  if (opts.includeScheduledBackup) {
    lines.push('# Para enviar um backup manual imediato no modo privilegiado (#), execute:');
    lines.push(
      `# upload cfg startrun.dat destfilename ${safeDeviceToken}_${safeIpToken}_startrun.dat ftp ipaddress ${ftpHost} path ${safeDeviceToken} user ${ftpUser} password ${ftpPass}`
    );
  }

  return {
    script: lines.join('\n'),
    fileName: `preconfig-zte-${safeDeviceToken}_${safeIpToken}.txt`,
    ftpSubdir: safeDeviceToken,
  };
}
