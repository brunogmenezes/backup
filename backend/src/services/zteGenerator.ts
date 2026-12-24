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
  const isTitan = /titan|c600|c610|c620|c650|c680/i.test(
    `${opts.model || ''} ${opts.deviceName || ''}`
  );

  const lines: string[] = [];
  lines.push('# ============================================================================');
  lines.push(
    `# PRE-CONFIG OLT ZTE ${isTitan ? 'TITAN (C600 / C610 / C620)' : 'ZXAN (C300 / C320)'} — NetSolutions Consultoria`
  );
  lines.push(`# Empresa: ${opts.companyName}`);
  lines.push(`# Dispositivo: ${opts.deviceName} (${opts.model || (isTitan ? 'ZTE TITAN' : 'ZTE ZXAN')})`);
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
    if (isTitan) {
      lines.push('auto-write enable');
      lines.push('auto-write everyday 02:30:00');
    } else {
      lines.push('auto-write enable');
      lines.push('auto-write 02:30:00 everyday');
    }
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
    if (isTitan) {
      lines.push(
        `startrun backup-to server ${ftpHost} transport-type ftp username ${ftpUser} password ${ftpPass} path ${safeDeviceToken}`
      );
    } else {
      lines.push(
        `file-server auto-backup cfg server-index 1 ftp ipaddress ${ftpHost} path ${safeDeviceToken} user ${ftpUser} password ${ftpPass}`
      );
      lines.push('auto-backup condition cfg-changed hold-off-time 1 max-hold-off-time 2');
      lines.push(
        `# (Alternativa periodica diaria em firmwares V2.x: auto-backup period cfg ${scheduleTime} interval 24)`
      );
    }
    lines.push('');
  }

  if (needsConfigMode) {
    lines.push('end');
    lines.push('write');
    lines.push('');
  }

  if (opts.includeScheduledBackup) {
    lines.push('# Para enviar um backup manual imediato no modo privilegiado (#), execute:');
    if (isTitan) {
      lines.push(
        `# copy ftp root: /datadisk0/DATA0/startrun.dat //${ftpHost}/${safeDeviceToken}/${safeDeviceToken}_${safeIpToken}_startrun.dat@${ftpUser}:${ftpPass}`
      );
    } else {
      lines.push(
        `# file upload cfg-startup startrun.dat ftp ipaddress ${ftpHost} path ${safeDeviceToken} user ${ftpUser} password ${ftpPass}`
      );
    }
  }

  return {
    script: lines.join('\n'),
    fileName: `preconfig-zte-${safeDeviceToken}_${safeIpToken}.txt`,
    ftpSubdir: safeDeviceToken,
  };
}
