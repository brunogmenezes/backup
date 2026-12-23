export interface MikrotikPreConfigOptions {
  companyName: string;
  companySlug: string;
  deviceName: string;
  deviceIp: string;
  deviceUsername: string;
  devicePassword: string;
  brand: string;
  model: string;
  routerOsVersion: 'v6' | 'v7';
  snmpCommunity: string;
  hasGreVpn: boolean;
  greRemoteIp: string; // IP público do cliente/MikroTik (remote visto pela VPS)
  greVpsIp: string; // IP público da VPS (ex: 45.224.128.87)
  greVpsTunnelIp: string; // IP do túnel na VPS (ex: 172.16.196.1/30)
  greTunnelIp: string; // IP do túnel no MikroTik (ex: 172.16.196.2/30)
  greInterfaceName: string;
  greRoutes?: string;
  winboxPort: number;
  sshPort: number;
  ftpHost: string;
  ftpPort: number;
  ftpUser: string;
  ftpPassword: string;
  // Toggles
  includeIdentityAndClock: boolean;
  includeDns: boolean;
  includeSnmp: boolean;
  includeScheduledBackup: boolean;
  includeGreVpn: boolean;
  includeSecurityHardening: boolean;
  includeAdminUser: boolean;
  // Customization
  timezone: string;
  ntpPrimary: string;
  ntpSecondary: string;
  dnsServers: string;
  wanInterface: string;
  backupScheduleTime: string;
  backupInterval: string;
  backupEncrypt: boolean;
  backupEncryptionPassword: string;
}

function sanitizeFileToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

function escapeMikrotikString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');
}

export function generateMikrotikPreConfig(opts: MikrotikPreConfigOptions): {
  script: string;
  fileName: string;
} {
  const isV7 = opts.routerOsVersion === 'v7';
  const identity = sanitizeFileToken(`${opts.companySlug}-${opts.deviceName}`) || 'MikroTik';
  const safeDeviceToken = sanitizeFileToken(opts.deviceName) || 'router';
  const safeIpToken = opts.deviceIp.replace(/[^a-zA-Z0-9]/g, '-');
  const filePrefix = `${safeDeviceToken}_${safeIpToken}`;
  const lines: string[] = [];

  lines.push('# ============================================================================');
  lines.push(`# PRE-CONFIG MIKROTIK (${isV7 ? 'RouterOS v7' : 'RouterOS v6'}) — NetSolutions Consultoria`);
  lines.push(`# Empresa: ${opts.companyName}`);
  lines.push(`# Dispositivo: ${opts.deviceName} (${opts.brand} ${opts.model || 'RouterBoard'})`);
  lines.push(`# IP de Gestão: ${opts.deviceIp}`);
  lines.push(`# Gerado em: ${new Date().toISOString()}`);
  lines.push('# ============================================================================');
  lines.push('');

  // 1. Identidade, Relógio e NTP
  if (opts.includeIdentityAndClock) {
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('# 1. IDENTIDADE, FUSO HORÁRIO E NTP');
    lines.push('# ----------------------------------------------------------------------------');
    lines.push(`/system identity set name="${escapeMikrotikString(identity)}"`);
    lines.push(`/system clock set time-zone-name="${escapeMikrotikString(opts.timezone || 'America/Sao_Paulo')}"`);
    if (isV7) {
      lines.push('/system ntp client set enabled=yes');
      lines.push('/system ntp client servers remove [find]');
      lines.push(`/system ntp client servers add address="${escapeMikrotikString(opts.ntpPrimary || 'a.st1.ntp.br')}"`);
      if (opts.ntpSecondary) {
        lines.push(`/system ntp client servers add address="${escapeMikrotikString(opts.ntpSecondary)}"`);
      }
    } else {
      lines.push(
        `/system ntp client set enabled=yes primary-ntp=200.160.7.186 secondary-ntp=201.49.148.135`
      );
      lines.push('# Dica v6: os IPs acima correspondem a a.st1.ntp.br e b.st1.ntp.br');
    }
    lines.push('');
  }

  // 2. DNS
  if (opts.includeDns) {
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('# 2. CONFIGURAÇÃO DE DNS');
    lines.push('# ----------------------------------------------------------------------------');
    lines.push(
      `/ip dns set servers=${opts.dnsServers || '1.1.1.1,8.8.8.8'} allow-remote-requests=yes cache-size=4096KiB`
    );
    lines.push('');
  }

  // 3. SNMP
  if (opts.includeSnmp) {
    const community = opts.snmpCommunity || 'consultoria-ro';
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('# 3. MONITORAMENTO SNMP');
    lines.push('# ----------------------------------------------------------------------------');
    lines.push(
      `/snmp community add name="${escapeMikrotikString(community)}" addresses=0.0.0.0/0 read-access=yes write-access=no`
    );
    lines.push(
      `/snmp set enabled=yes contact="Consultoria TI" location="${escapeMikrotikString(opts.companyName)}" trap-community="${escapeMikrotikString(community)}" trap-version=2`
    );
    lines.push('');
  }

  // 4. Túnel VPN GRE (Lado MikroTik apontando para a VPS)
  if (opts.includeGreVpn) {
    const greName = opts.greInterfaceName || `gre-${sanitizeFileToken(opts.companySlug)}`;
    const vpsPublicIp = opts.greVpsIp || '45.224.128.87';
    const mikrotikPublicIp = opts.greRemoteIp || '';
    const tunnelIp = opts.greTunnelIp || '172.16.196.2/30';
    const localAddrPart = mikrotikPublicIp ? ` local-address=${mikrotikPublicIp}` : '';
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('# 4. TÚNEL VPN GRE (CONEXÃO COM A VPS)');
    lines.push('# ----------------------------------------------------------------------------');
    lines.push(`/interface gre remove [find name="${escapeMikrotikString(greName)}"]`);
    lines.push(
      `/interface gre add name="${escapeMikrotikString(greName)}" remote-address=${vpsPublicIp}${localAddrPart} keepalive=10s,10 allow-fast-path=no comment="VPN GRE VPS - ${escapeMikrotikString(opts.companyName)}"`
    );
    lines.push(
      `/ip address add address=${tunnelIp} interface="${escapeMikrotikString(greName)}" comment="IP Túnel GRE VPS"`
    );
    lines.push(
      `/ip firewall filter add chain=input protocol=gre src-address=${vpsPublicIp} action=accept place-before=0 comment="Permitir GRE NetSolutions VPS"`
    );
    lines.push('');
  }

  // 5. Usuário Administrativo
  if (opts.includeAdminUser && opts.deviceUsername) {
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('# 5. USUÁRIO ADMINISTRATIVO DE GESTÃO');
    lines.push('# ----------------------------------------------------------------------------');
    lines.push(
      `:if ([:len [/user find name="${escapeMikrotikString(opts.deviceUsername)}"]] = 0) do={`
    );
    lines.push(
      `    /user add name="${escapeMikrotikString(opts.deviceUsername)}" password="${escapeMikrotikString(opts.devicePassword || 'TROQUE_ESTA_SENHA')}" group=full comment="Gestão Consultoria"`
    );
    lines.push('} else={');
    lines.push(
      `    /user set [find name="${escapeMikrotikString(opts.deviceUsername)}"] password="${escapeMikrotikString(opts.devicePassword || 'TROQUE_ESTA_SENHA')}" group=full`
    );
    lines.push('}');
    lines.push('');
  }

  // 6. Segurança e Hardening Inicial
  if (opts.includeSecurityHardening) {
    const wan = opts.wanInterface || 'ether1';
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('# 6. SEGURANÇA E HARDENING INICIAL');
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('/ip service set telnet disabled=yes');
    lines.push('/ip service set ftp disabled=yes');
    lines.push('/ip service set www disabled=yes');
    lines.push('/ip service set api disabled=yes');
    lines.push('/ip service set api-ssl disabled=yes');
    lines.push(`/ip service set winbox port=${opts.winboxPort || 8291} disabled=no`);
    lines.push(`/ip service set ssh port=${opts.sshPort || 22} disabled=no`);
    lines.push('/tool bandwidth-server set enabled=no');
    lines.push('/ip proxy set enabled=no');
    lines.push('/ip socks set enabled=no');
    lines.push('/ip upnp set enabled=no');
    lines.push('/ip cloud set ddns-enabled=yes');
    lines.push(
      `/ip firewall filter add chain=input in-interface="${escapeMikrotikString(wan)}" protocol=udp dst-port=53 action=drop comment="Bloqueia DNS externo UDP"`
    );
    lines.push(
      `/ip firewall filter add chain=input in-interface="${escapeMikrotikString(wan)}" protocol=tcp dst-port=53 action=drop comment="Bloqueia DNS externo TCP"`
    );
    lines.push('');
  }

  // 7. Backup Agendado via Pure-FTPd
  if (opts.includeScheduledBackup) {
    const ftpHost = opts.ftpHost || 'ftp.seudominio.com.br';
    const ftpPort = opts.ftpPort || 21;
    const ftpUser = opts.ftpUser || `bkp_${opts.companySlug}`;
    const ftpPass = opts.ftpPassword || 'SENHA_FTP_AQUI';
    const exportCmd = isV7
      ? '/export show-sensitive file=$rscFile'
      : '/export file=$rscFile';
    const backupCmd = opts.backupEncrypt
      ? `/system backup save name=$bkpFile password="${escapeMikrotikString(opts.backupEncryptionPassword || 'Backup@123')}"`
      : '/system backup save name=$bkpFile dont-encrypt=yes';

    lines.push('# ----------------------------------------------------------------------------');
    lines.push('# 7. BACKUP AGENDADO AUTOMÁTICO VIA FTP (PURE-FTPD)');
    lines.push('# ----------------------------------------------------------------------------');
    lines.push('/system script remove [find name="netsolutions-backup"]');
    lines.push('/system script add name="netsolutions-backup" policy=ftp,read,write,policy,test,sensitive source={');
    lines.push(`    :local ftpHost "${escapeMikrotikString(ftpHost)}"`);
    lines.push(`    :local ftpPort "${ftpPort}"`);
    lines.push(`    :local ftpUser "${escapeMikrotikString(ftpUser)}"`);
    lines.push(`    :local ftpPass "${escapeMikrotikString(ftpPass)}"`);
    lines.push(`    :local prefix "${escapeMikrotikString(filePrefix)}"`);
    lines.push('    :local rawDate [/system clock get date]');
    lines.push('    :local cleanDate ""');
    lines.push('    :for i from=0 to=([:len $rawDate] - 1) do={');
    lines.push('        :local ch [:pick $rawDate $i ($i + 1)]');
    lines.push('        :if ($ch = "/") do={ :set ch "-" }');
    lines.push('        :set cleanDate ($cleanDate . $ch)');
    lines.push('    }');
    lines.push('    :local bkpFile ($prefix . "_" . $cleanDate)');
    lines.push('    :local rscFile ($prefix . "_" . $cleanDate)');
    lines.push('');
    lines.push('    :log info "NetSolutions: Iniciando geracao de backup local..."');
    lines.push(`    ${backupCmd}`);
    lines.push(`    ${exportCmd}`);
    lines.push('    :delay 4s');
    lines.push('');
    lines.push('    :log info "NetSolutions: Enviando .backup para o Pure-FTPd..."');
    lines.push('    :do {');
    lines.push('        /tool fetch address=$ftpHost port=$ftpPort user=$ftpUser password=$ftpPass mode=ftp upload=yes src-path=($bkpFile . ".backup") dst-path=($bkpFile . ".backup")');
    lines.push('    } on-error={');
    lines.push('        :log error "NetSolutions: Falha ao enviar .backup via FTP!"');
    lines.push('    }');
    lines.push('    :delay 2s');
    lines.push('');
    lines.push('    :log info "NetSolutions: Enviando .rsc para o Pure-FTPd..."');
    lines.push('    :do {');
    lines.push('        /tool fetch address=$ftpHost port=$ftpPort user=$ftpUser password=$ftpPass mode=ftp upload=yes src-path=($rscFile . ".rsc") dst-path=($rscFile . ".rsc")');
    lines.push('    } on-error={');
    lines.push('        :log error "NetSolutions: Falha ao enviar .rsc via FTP!"');
    lines.push('    }');
    lines.push('    :delay 2s');
    lines.push('');
    lines.push('    # Remove arquivos locais para preservar a memoria flash');
    lines.push('    /file remove [find name=($bkpFile . ".backup")]');
    lines.push('    /file remove [find name=($rscFile . ".rsc")]');
    lines.push('    :log info "NetSolutions: Processo de backup finalizado!"');
    lines.push('}');
    lines.push('');
    lines.push('/system scheduler remove [find name="netsolutions-backup-schedule"]');
    lines.push(
      `/system scheduler add name="netsolutions-backup-schedule" start-time=${opts.backupScheduleTime || '03:00:00'} interval=${opts.backupInterval || '1d'} on-event="/system script run netsolutions-backup" policy=ftp,read,write,policy,test,sensitive comment="Backup Automático NetSolutions"`
    );
    lines.push('');
    lines.push('# Para testar o backup imediatamente no terminal do MikroTik, execute:');
    lines.push('# /system script run netsolutions-backup');
  }

  lines.push('');
  lines.push(':log info "NetSolutions: Pre-configuracao aplicada com sucesso!"');

  return {
    script: lines.join('\n'),
    fileName: `preconfig-${filePrefix}.rsc`,
  };
}
