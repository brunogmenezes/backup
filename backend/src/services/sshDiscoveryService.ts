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

function looksLikeInteractiveNetworkCli(output: string): boolean {
  return (
    /Change now\?\s*\[Y\/N\]/i.test(output) ||
    /Info:\s*The max number of VTY users/i.test(output) ||
    /Huawei Versatile Routing Platform/i.test(output) ||
    /<[A-Za-z0-9_.-]{2,64}>\s*$/m.test(output)
  );
}

function execSshCommand(
  conn: Client,
  command: string,
  timeoutMs = 4500
): Promise<{ stdout: string; stderr: string; needsInteractiveShell?: boolean }> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let finished = false;

    const done = (
      err?: Error,
      result?: { stdout: string; stderr: string; needsInteractiveShell?: boolean }
    ) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (err) reject(err);
      else if (result) resolve(result);
    };

    const timer = setTimeout(() => {
      done(undefined, {
        stdout: stripAnsi(stdout),
        stderr: stripAnsi(stderr),
        needsInteractiveShell: true,
      });
    }, timeoutMs);

    conn.exec(command, (err, stream) => {
      if (err) {
        done(undefined, {
          stdout: '',
          stderr: err.message,
          needsInteractiveShell: true,
        });
        return;
      }

      stream.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
        const clean = stripAnsi(stdout);
        // Huawei VRP and similar network CLIs open a banner/prompt on exec and never exit
        if (looksLikeInteractiveNetworkCli(clean) && !clean.includes('===ID===')) {
          try {
            stream.close();
          } catch {
            // ignore
          }
          done(undefined, {
            stdout: clean,
            stderr: stripAnsi(stderr),
            needsInteractiveShell: true,
          });
        }
      });

      stream.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      stream.on('close', () => {
        done(undefined, {
          stdout: stripAnsi(stdout),
          stderr: stripAnsi(stderr),
        });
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

  if (!identity && !version && !boardName && !platform) {
    return null;
  }

  const brand =
    platform && platform.toLowerCase().includes('mikrotik')
      ? 'MikroTik'
      : platform || 'MikroTik';
  const model = rbModel || boardName || '';
  const routerOsVersion: 'v6' | 'v7' = version.trim().startsWith('6.') ? 'v6' : 'v7';

  let snmpCommunity = '';
  const communityMatches = [...snmpSection.matchAll(/name=([^\s]+)/g)].map((m) =>
    m[1].replace(/^"|"$/g, '')
  );
  if (communityMatches.length > 0) {
    snmpCommunity =
      communityMatches.find((c) => c.toLowerCase() !== 'public') || communityMatches[0];
  }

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

export function parseHuaweiDiscoveryOutput(output: string): SshDiscoveryResult | null {
  const clean = stripAnsi(output);

  // Extract Huawei prompt identity: <NE40-JATOTELECOM>
  const promptMatches = [...clean.matchAll(/<([A-Za-z0-9_.-]{2,64})>/g)];
  const identity = promptMatches.length > 0 ? promptMatches[promptMatches.length - 1][1] : '';

  const isHuawei =
    /huawei/i.test(clean) ||
    /VRP\s*\(R\)/i.test(clean) ||
    /Info:\s*The max number of VTY users/i.test(clean) ||
    Boolean(identity);

  if (!isHuawei) return null;

  // Example VRP v8: VRP (R) software, Version 8.180 (NE40E V800R010C10SPC500)
  // Example VRP v5: VRP (R) software, Version 5.170 (S5735 V200R019C00SPC500)
  let firmwareVersion = '';
  let modelFromVersion = '';
  const vrpMatch = clean.match(/Version\s+([0-9.]+)\s*\(([^)]+)\)/i);
  if (vrpMatch) {
    const verNum = vrpMatch[1].trim();
    const inner = vrpMatch[2].trim(); // e.g. "NE40E V800R010C10SPC500"
    const innerParts = inner.split(/\s+/);
    if (innerParts.length >= 2) {
      modelFromVersion = innerParts[0];
      firmwareVersion = `VRP ${verNum} (${innerParts.slice(1).join(' ')})`;
    } else {
      firmwareVersion = `VRP ${verNum} (${inner})`;
    }
  } else {
    const simpleVer = clean.match(/Version\s+([^\r\n]+)/i);
    if (simpleVer) firmwareVersion = simpleVer[1].trim();
  }

  // Example: HUAWEI NE40E-X8A uptime is 125 days, 14 hours, 22 minutes
  // or: Quidway S5700-28C-HI Routing Switch uptime is ...
  let model = '';
  let uptime = '';
  const uptimeMatch = clean.match(
    /(?:HUAWEI|Quidway|NetEngine)\s+([A-Za-z0-9_.-]+(?:-[A-Za-z0-9_.-]+)*)\s+[^\n]*?uptime is\s+([^\r\n]+)/i
  );
  if (uptimeMatch) {
    model = uptimeMatch[1].trim();
    uptime = uptimeMatch[2].trim();
  } else {
    const genericUptime = clean.match(/uptime is\s+([^\r\n]+)/i);
    if (genericUptime) uptime = genericUptime[1].trim();
  }

  if (!model) {
    model = modelFromVersion;
  }

  return {
    connected: true,
    identity,
    brand: 'Huawei',
    model,
    firmwareVersion,
    routerOsVersion: 'v7',
    architecture: '',
    serialNumber: '',
    uptime,
    snmpCommunity: '',
    winboxPort: null,
    rawSummary: `Huawei ${model || identity} ${firmwareVersion}`.trim(),
  };
}

function discoverViaInteractiveShell(
  conn: Client,
  timeoutMs = 9000
): Promise<SshDiscoveryResult> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let answeredPasswordPrompt = false;
    let sentDisplayVersion = false;
    let finished = false;
    let settleTimer: NodeJS.Timeout | null = null;

    const finish = (err?: Error, result?: SshDiscoveryResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(globalTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (err) reject(err);
      else if (result) resolve(result);
    };

    const globalTimer = setTimeout(() => {
      const huawei = parseHuaweiDiscoveryOutput(buffer);
      if (huawei) {
        finish(undefined, huawei);
        return;
      }
      finish(
        new Error('Tempo esgotado aguardando resposta do terminal interativo SSH.')
      );
    }, timeoutMs);

    conn.shell({ term: 'vt100', cols: 160, rows: 40 }, (err, stream) => {
      if (err) {
        finish(new Error(`Falha ao abrir shell SSH: ${err.message}`));
        return;
      }

      const closeAndResolve = () => {
        try {
          stream.write('quit\n');
          stream.end();
        } catch {
          // ignore
        }
        const huawei = parseHuaweiDiscoveryOutput(buffer);
        if (huawei) {
          finish(undefined, huawei);
          return;
        }
        finish(undefined, {
          connected: true,
          identity: '',
          brand: 'Outro',
          model: '',
          firmwareVersion: '',
          routerOsVersion: 'v7',
          architecture: '',
          serialNumber: '',
          uptime: '',
          snmpCommunity: '',
          winboxPort: null,
          rawSummary: 'Conexão SSH validada via terminal interativo',
        });
      };

      stream.on('data', (chunk: Buffer) => {
        buffer += stripAnsi(chunk.toString('utf8'));

        // Handle Huawei VRP initial password change prompt: "Change now? [Y/N]:"
        if (!answeredPasswordPrompt && /Change now\?\s*\[Y\/N\]\s*:?/i.test(buffer)) {
          answeredPasswordPrompt = true;
          stream.write('n\n');
          return;
        }

        // Handle paging prompt just in case
        if (/----\s*More\s*----/i.test(buffer.slice(-40))) {
          stream.write(' ');
          return;
        }

        const hasHuaweiPrompt = /<[A-Za-z0-9_.-]{2,64}>\s*$/m.test(buffer.slice(-120));

        if (hasHuaweiPrompt && !sentDisplayVersion) {
          sentDisplayVersion = true;
          stream.write('screen-length 0 temporary\n');
          setTimeout(() => {
            try {
              stream.write('display version\n');
            } catch {
              // ignore
            }
          }, 250);
          return;
        }

        if (sentDisplayVersion && /Version\s+[0-9.]+/i.test(buffer) && hasHuaweiPrompt) {
          // Wait briefly for any trailing lines then close cleanly
          if (settleTimer) clearTimeout(settleTimer);
          settleTimer = setTimeout(closeAndResolve, 250);
        }
      });

      stream.on('close', () => {
        if (!finished) {
          const huawei = parseHuaweiDiscoveryOutput(buffer);
          if (huawei) finish(undefined, huawei);
        }
      });
    });
  });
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
    }, 18000);

    // Essential for Huawei VRP, Cisco, Juniper and devices using keyboard-interactive auth
    conn.on(
      'keyboard-interactive',
      (_name, _instructions, _lang, prompts, finishAuth) => {
        finishAuth(prompts.map(() => password));
      }
    );

    conn.on('ready', async () => {
      try {
        const mikrotikCmd =
          ':put "===ID==="; :do {/system identity print} on-error={}; ' +
          ':put "===RES==="; :do {/system resource print} on-error={}; ' +
          ':put "===RB==="; :do {/system routerboard print} on-error={}; ' +
          ':put "===SNMP==="; :do {/snmp community print terse} on-error={}; ' +
          ':put "===WINBOX==="; :do {/ip service print terse where name=winbox} on-error={}';

        const execResult = await execSshCommand(conn, mikrotikCmd, 4000);
        const parsedMikrotik = parseMikrotikDiscoveryOutput(execResult.stdout);
        if (parsedMikrotik) {
          finish(undefined, parsedMikrotik);
          return;
        }

        // If exec failed, timed out, or returned a Huawei/network CLI prompt -> use interactive shell!
        if (execResult.needsInteractiveShell || looksLikeInteractiveNetworkCli(execResult.stdout)) {
          const shellResult = await discoverViaInteractiveShell(conn, 9000);
          finish(undefined, shellResult);
          return;
        }

        // Fallback for Linux / Ubiquiti devices that support exec
        let fallbackIdentity = '';
        let fallbackVersion = '';
        let fallbackBrand = 'Outro';
        let fallbackModel = '';
        try {
          const fbRes = await execSshCommand(
            conn,
            'hostname 2>/dev/null; uname -sr 2>/dev/null',
            3500
          );
          if (fbRes.needsInteractiveShell) {
            const shellResult = await discoverViaInteractiveShell(conn, 8000);
            finish(undefined, shellResult);
            return;
          }
          const lines = fbRes.stdout
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          fallbackIdentity = lines[0] || '';
          fallbackVersion = lines[1] || '';
          const lower = fbRes.stdout.toLowerCase();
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
          'ecdsa-sha2-nistp384',
          'ecdsa-sha2-nistp521',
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
