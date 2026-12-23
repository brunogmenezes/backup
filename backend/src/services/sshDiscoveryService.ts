import { Client } from 'ssh2';

export interface SshDiscoveryParams {
  host: string;
  port: number;
  username: string;
  password: string;
}

export interface SshDiscoveryResult {
  connected: boolean;
  identity: string;
  brand: string;
  model: string;
  firmwareVersion: string;
  routerOsVersion: 'v6' | 'v7';
  architecture: string;
  serialNumber: string;
  uptime: string;
  snmpCommunity: string;
  winboxPort: number | null;
  rawSummary: string;
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').replace(/\r/g, '');
}

function extractKeyValue(block: string, key: string): string {
  const regex = new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'im');
  const match = block.match(regex);
  return match ? match[1].trim() : '';
}

function execSshCommand(
  conn: Client,
  command: string,
  timeoutMs = 7000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      reject(new Error('Tempo esgotado aguardando resposta do comando SSH.'));
    }, timeoutMs);

    conn.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }

      stream.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });

      stream.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      stream.on('close', () => {
        clearTimeout(timer);
        resolve({ stdout: stripAnsi(stdout), stderr: stripAnsi(stderr) });
      });
    });
  });
}

export function parseMikrotikDiscoveryOutput(output: string): SshDiscoveryResult | null {
  if (!output.includes('===ID===') && !output.includes('===RES===')) {
    return null;
  }

  const getSection = (start: string, end?: string): string => {
    const startIdx = output.indexOf(start);
    if (startIdx === -1) return '';
    const afterStart = output.slice(startIdx + start.length);
    if (!end) return afterStart.trim();
    const endIdx = afterStart.indexOf(end);
    return (endIdx === -1 ? afterStart : afterStart.slice(0, endIdx)).trim();
  };

  const idSection = getSection('===ID===', '===RES===');
  const resSection = getSection('===RES===', '===RB===');
  const rbSection = getSection('===RB===', '===SNMP===');
  const snmpSection = getSection('===SNMP===', '===WINBOX===');
  const winboxSection = getSection('===WINBOX===');

  const identity = extractKeyValue(idSection, 'name');
  const version = extractKeyValue(resSection, 'version');
  const boardName = extractKeyValue(resSection, 'board-name');
  const platform = extractKeyValue(resSection, 'platform');
  const architecture = extractKeyValue(resSection, 'architecture-name');
  const uptime = extractKeyValue(resSection, 'uptime');
  const rbModel = extractKeyValue(rbSection, 'model');
  const serialNumber = extractKeyValue(rbSection, 'serial-number');

  // Verify this really is a MikroTik response
  if (!identity && !version && !boardName && !platform) {
    return null;
  }

  const brand =
    platform && platform.toLowerCase().includes('mikrotik')
      ? 'MikroTik'
      : platform || 'MikroTik';
  const model = rbModel || boardName || '';
  const routerOsVersion: 'v6' | 'v7' = version.trim().startsWith('6.') ? 'v6' : 'v7';

  // Parse SNMP communities from terse output
  let snmpCommunity = '';
  const communityMatches = [...snmpSection.matchAll(/name=([^\s]+)/g)].map((m) =>
    m[1].replace(/^"|"$/g, '')
  );
  if (communityMatches.length > 0) {
    snmpCommunity =
      communityMatches.find((c) => c.toLowerCase() !== 'public') || communityMatches[0];
  }

  // Parse Winbox port
  let winboxPort: number | null = null;
  const portMatch = winboxSection.match(/port=(\d+)/);
  if (portMatch) {
    winboxPort = Number(portMatch[1]);
  }

  return {
    connected: true,
    identity,
    brand,
    model,
    firmwareVersion: version,
    routerOsVersion,
    architecture,
    serialNumber,
    uptime,
    snmpCommunity,
    winboxPort,
    rawSummary: `${brand} ${model || 'RouterOS'} ${version}`.trim(),
  };
}

export async function discoverDeviceViaSsh(
  params: SshDiscoveryParams
): Promise<SshDiscoveryResult> {
  const host = params.host.trim();
  const port = Number(params.port) || 22;
  const username = params.username.trim();
  const password = params.password;

  if (!host) throw new Error('Informe o endereço IP/host do dispositivo.');
  if (!username) throw new Error('Informe o usuário SSH.');
  if (!password) throw new Error('Informe a senha SSH.');

  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;

    const finish = (err?: Error, result?: SshDiscoveryResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(globalTimer);
      try {
        conn.end();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (result) resolve(result);
    };

    const globalTimer = setTimeout(() => {
      finish(
        new Error(
          `Tempo esgotado ao conectar via SSH em ${host}:${port}. Verifique IP, porta, rota/VPN GRE e firewall.`
        )
      );
    }, 12000);

    conn.on('ready', async () => {
      try {
        const mikrotikCmd =
          ':put "===ID==="; :do {/system identity print} on-error={}; ' +
          ':put "===RES==="; :do {/system resource print} on-error={}; ' +
          ':put "===RB==="; :do {/system routerboard print} on-error={}; ' +
          ':put "===SNMP==="; :do {/snmp community print terse} on-error={}; ' +
          ':put "===WINBOX==="; :do {/ip service print terse where name=winbox} on-error={}';

        const { stdout } = await execSshCommand(conn, mikrotikCmd, 8000);
        const parsed = parseMikrotikDiscoveryOutput(stdout);
        if (parsed) {
          finish(undefined, parsed);
          return;
        }

        // Fallback for non-MikroTik devices (Ubiquiti, Linux, etc.)
        let fallbackIdentity = '';
        let fallbackVersion = '';
        let fallbackBrand = 'Outro';
        let fallbackModel = '';
        try {
          const { stdout: fb } = await execSshCommand(
            conn,
            'hostname 2>/dev/null; uname -sr 2>/dev/null',
            4000
          );
          const lines = fb
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          fallbackIdentity = lines[0] || '';
          fallbackVersion = lines[1] || '';
          const lower = fb.toLowerCase();
          if (lower.includes('ubnt') || lower.includes('ubiquiti') || lower.includes('edgeos')) {
            fallbackBrand = 'Ubiquiti';
          } else if (lower.includes('huawei')) {
            fallbackBrand = 'Huawei';
          } else if (lower.includes('cisco')) {
            fallbackBrand = 'Cisco';
          }
          fallbackModel = fallbackVersion;
        } catch {
          // SSH auth still succeeded
        }

        finish(undefined, {
          connected: true,
          identity: fallbackIdentity,
          brand: fallbackBrand,
          model: fallbackModel,
          firmwareVersion: fallbackVersion,
          routerOsVersion: 'v7',
          architecture: '',
          serialNumber: '',
          uptime: '',
          snmpCommunity: '',
          winboxPort: null,
          rawSummary: fallbackVersion || 'Conexão SSH validada com sucesso',
        });
      } catch (err) {
        finish(err as Error);
      }
    });

    conn.on('error', (err: Error & { code?: string; level?: string }) => {
      if (err.level === 'client-authentication') {
        finish(new Error('Falha de autenticação SSH: usuário ou senha incorretos.'));
      } else if (err.code === 'ECONNREFUSED') {
        finish(new Error(`Conexão SSH recusada em ${host}:${port}. Verifique se o serviço SSH está ativo nesta porta.`));
      } else if (err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH') {
        finish(new Error(`Host ${host} inacessível a partir da VPS. Verifique a rota/túnel GRE.`));
      } else if (err.code === 'ETIMEDOUT') {
        finish(new Error(`Timeout ao conectar em ${host}:${port}.`));
      } else {
        finish(new Error(`Erro SSH (${host}:${port}): ${err.message}`));
      }
    });

    conn.connect({
      host,
      port,
      username,
      password,
      readyTimeout: 8000,
      tryKeyboard: true,
      // Support both modern RouterOS v7 and legacy RouterOS v6 SSH algorithms
      algorithms: {
        kex: [
          'curve25519-sha256',
          'curve25519-sha256@libssh.org',
          'ecdh-sha2-nistp256',
          'ecdh-sha2-nistp384',
          'ecdh-sha2-nistp521',
          'diffie-hellman-group-exchange-sha256',
          'diffie-hellman-group14-sha256',
          'diffie-hellman-group14-sha1',
          'diffie-hellman-group1-sha1',
        ],
        serverHostKey: [
          'ssh-ed25519',
          'ecdsa-sha2-nistp256',
          'rsa-sha2-512',
          'rsa-sha2-256',
          'ssh-rsa',
          'ssh-dss',
        ],
        cipher: [
          'aes128-gcm@openssh.com',
          'aes256-gcm@openssh.com',
          'aes128-ctr',
          'aes192-ctr',
          'aes256-ctr',
          'aes128-cbc',
          'aes256-cbc',
        ],
        hmac: [
          'hmac-sha2-256',
          'hmac-sha2-512',
          'hmac-sha1',
        ],
      },
    });
  });
}
