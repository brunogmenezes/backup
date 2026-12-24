export interface VsolPreConfigInput {
  companyName: string;
  companySlug: string;
  deviceName: string;
  deviceIp: string;
  model?: string;
  snmpCommunity?: string;
  includeSilenceAlarms?: boolean;
  includeLocalAutoBackup?: boolean;
  includeHostname?: boolean;
  includeSnmp?: boolean;
}

export interface VsolPreConfigOutput {
  script: string;
  fileName: string;
}

function safeVsolHostname(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32);
}

/**
 * Generates CLI pre-configuration for VSOL GPON/EPON OLTs (e.g. V1600G1-B, V1600D, V1600G).
 * Note: VSOL firmware does not support scheduled FTP upload of startup/running-config directly
 * (`auto-backup` only syncs running->startup locally), so NetSolutions automatically pulls
 * `show running-config` via Telnet/SSH every 24h and on demand via "Forçar Backup".
 */
export function generateVsolPreConfig(input: VsolPreConfigInput): VsolPreConfigOutput {
  const lines: string[] = [];
  const safeHost = safeVsolHostname(input.deviceName || 'OLT-VSOL');
  const fileName = `${safeHost.toLowerCase()}-vsol-preconfig.txt`;

  lines.push('# ============================================================================');
  lines.push('# PRE-CONFIG OLT VSOL (GPON / EPON) — NetSolutions Consultoria');
  lines.push(`# Empresa: ${input.companyName}`);
  lines.push(`# Dispositivo: ${input.deviceName}${input.model ? ` (${input.model})` : ''}`);
  lines.push(`# IP de Gestão: ${input.deviceIp}`);
  lines.push(`# Gerado em: ${new Date().toISOString()}`);
  lines.push('#');
  lines.push('# NOTA: O backup remoto desta OLT VSOL é coletado automaticamente pelo');
  lines.push('# NetSolutions via Pull ("show running-config" -> arquivo .conf no Pure-FTPd)');
  lines.push('# a cada 24h e também sob demanda pelo botão "Forçar Backup".');
  lines.push('# ============================================================================');
  lines.push('');

  lines.push('configure terminal');

  if (input.includeHostname && safeHost) {
    lines.push('');
    lines.push('# 1. HOSTNAME DA OLT');
    lines.push(`hostname ${safeHost}`);
  }

  if (input.includeSilenceAlarms !== false) {
    lines.push('');
    lines.push('# 2. SILENCIAR ALARMES ASSÍNCRONOS NO TERMINAL (ONU BIP8 ERR, ETC.)');
    lines.push('alarm all print disable');
  }

  if (input.includeLocalAutoBackup !== false) {
    lines.push('');
    lines.push('# 3. AUTO-BACKUP LOCAL (RUNNING-CONFIG -> STARTUP-CONFIG)');
    lines.push('auto-backup running-config startup-config enable');
  }

  if (input.includeSnmp && input.snmpCommunity) {
    lines.push('');
    lines.push('# 4. SNMP LEITURA (MONITORAMENTO)');
    lines.push(`snmp-server community ${input.snmpCommunity} ro`);
  }

  lines.push('');
  lines.push('# 5. SAIR E SALVAR CONFIGURAÇÃO NA FLASH');
  lines.push('end');
  lines.push('write');

  return {
    script: lines.join('\n'),
    fileName,
  };
}
