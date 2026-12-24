import { Client, ConnectConfig } from 'ssh2';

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

function stripVsolAlarmLines(text: string): string {
  return text
    .replace(/^\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}\s+[^\r\n]*$/gm, '')
    .replace(/^\s*value\s+\d+\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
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

function buildConnectConfig(
  host: string,
  port: number,
  username: string,
  password: string,
  onRemoteIdent?: (ident: string) => void
): ConnectConfig {
  return {
    host,
    port,
    username,
    password,
    readyTimeout: 8000,
    tryKeyboard: true,
    debug: onRemoteIdent
      ? (line: string) => {
          const m = line.match(/Remote ident:\s*'([^']+)'/i);
          if (m) onRemoteIdent(m[1]);
        }
      : undefined,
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
      hmac: ['hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1'],
    },
  };
}

function formatSshError(
  err: Error & { code?: string; level?: string },
  host: string,
  port: number
): Error {
  if (err.level === 'client-authentication') {
    return new Error('Falha de autenticação SSH: usuário ou senha incorretos.');
  }
  if (err.code === 'ECONNREFUSED') {
    return new Error(
      `Conexão SSH recusada em ${host}:${port}. Verifique se o serviço SSH está ativo nesta porta.`
    );
  }
  if (err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH') {
    return new Error(
      `Host ${host} inacessível a partir da VPS. Verifique a rota/túnel GRE.`
    );
  }
  if (err.code === 'ETIMEDOUT') {
    return new Error(`Timeout ao conectar em ${host}:${port}.`);
  }
  return new Error(`Erro SSH (${host}:${port}): ${err.message}`);
}

function execSshCommand(
  conn: Client,
  command: string,
  timeoutMs = 4500
): Promise<{ stdout: string; stderr: string; needsInteractiveShell?: boolean }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let finished = false;

    const done = (result: {
      stdout: string;
      stderr: string;
      needsInteractiveShell?: boolean;
    }) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      done({
        stdout: stripAnsi(stdout),
        stderr: stripAnsi(stderr),
        needsInteractiveShell: true,
      });
    }, timeoutMs);

    conn.exec(command, (err, stream) => {
      if (err) {
        done({
          stdout: '',
          stderr: err.message,
          needsInteractiveShell: true,
        });
        return;
      }

      stream.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
        const clean = stripAnsi(stdout);
        if (looksLikeInteractiveNetworkCli(clean) && !clean.includes('===ID===')) {
          try {
            stream.close();
          } catch {
            // ignore
          }
          done({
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
        done({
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

  const promptMatches = [...clean.matchAll(/<([A-Za-z0-9_.-]{2,64})>/g)];
  const identity = promptMatches.length > 0 ? promptMatches[promptMatches.length - 1][1] : '';

  const isHuawei =
    /huawei/i.test(clean) ||
    /VRP\s*\(R\)/i.test(clean) ||
    /Info:\s*The max number of VTY users/i.test(clean) ||
    Boolean(identity);

  if (!isHuawei) return null;

  let firmwareVersion = '';
  let modelFromVersion = '';
  const vrpMatch = clean.match(/Version\s+([0-9.]+)\s*\(([^)]+)\)/i);
  if (vrpMatch) {
    const verNum = vrpMatch[1].trim();
    const inner = vrpMatch[2].trim();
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

function parseZteOrGenericInteractiveOutput(output: string): SshDiscoveryResult | null {
  const clean = stripVsolAlarmLines(stripAnsi(output));
  const promptMatches = [
    ...clean.matchAll(/(?:^|\n)([A-Za-z0-9_.-]{2,64})(?:\([^)]*\))?[#>]\s*$/gm),
  ];
  const promptHost =
    promptMatches.length > 0 ? promptMatches[promptMatches.length - 1][1] : '';

  const isVsol =
    /Hello,\s*this is (?:gpon|epon) olt platform/i.test(clean) ||
    /Olt Device Model\s*:/i.test(clean) ||
    /\bV1600[A-Z0-9-]*\b/i.test(clean);
  const isZte = !isVsol && /ZTE|ZXAN|TITAN\s+series\s+OLT|ZXA10/i.test(clean);
  const isCisco = !isVsol && !isZte && /Cisco\s+IOS|Cisco\s+Systems/i.test(clean);

  if (!isVsol && !isZte && !isCisco && !promptHost) return null;

  let brand = isVsol ? 'VSOL' : isZte ? 'ZTE' : isCisco ? 'Cisco' : 'Outro';
  let model = '';
  let firmwareVersion = '';
  let serialNumber = '';
  let uptime = '';
  let identity = promptHost;

  const sysNameMatch = clean.match(/System\s+Name\s*:\s*([^\r\n]+)/i);
  if (sysNameMatch && sysNameMatch[1].trim()) {
    identity = sysNameMatch[1].trim();
  }

  if (isVsol) {
    brand = 'VSOL';
    const vsolModel = clean.match(/Olt Device Model\s*:\s*([^\r\n]+)/i);
    const vsolSw = clean.match(/Software Version\s*:\s*([^\r\n]+)/i);
    const vsolHw = clean.match(/Hardware Version\s*:\s*([^\r\n]+)/i);
    const vsolSn = clean.match(/Olt Serial Number\s*:\s*([^\r\n]+)/i);
    if (vsolModel) model = vsolModel[1].trim();
    if (vsolSw) {
      firmwareVersion = vsolHw
        ? `${vsolSw[1].trim()} (HW ${vsolHw[1].trim()})`
        : vsolSw[1].trim();
    }
    if (vsolSn) serialNumber = vsolSn[1].trim();
  } else if (isZte) {
    brand = 'ZTE';
    const titanSeries = /TITAN\s+series/i.test(clean);
    const zxanProd = clean.match(/Welcome to\s+ZXAN\s+product\s+([A-Za-z0-9_-]+)/i);
    const modelCode = clean.match(/\b(C600|C610|C620|C650|C680|C300|C320|ZXA10[- ]?[A-Z0-9]+)\b/i);
    if (zxanProd) {
      model = `ZXAN ${zxanProd[1].toUpperCase()}`;
    } else if (modelCode) {
      model = `${titanSeries ? 'TITAN' : 'ZXAN'} ${modelCode[1].toUpperCase()}`;
    } else if (titanSeries) {
      model = 'TITAN OLT';
    }

    const verMatch =
      clean.match(/(?:SCXM|SCXN|SCXL|SMXA|SFUH|SFU|MPU|MVR|Main|Software|SFUL)[^\r\n]*?\b(V\d+\.\d+(?:\.\d+)?[A-Za-z0-9_-]*)/i) ||
      clean.match(/^\s*version\s+(V?[0-9]+\.[0-9]+[^\s\r\n]*)/im) ||
      clean.match(/\b(V\d+\.\d+\.\d+[A-Za-z0-9_-]*)\b/);
    if (verMatch && verMatch[1]) {
      firmwareVersion = verMatch[1].trim().slice(0, 75);
    }
  } else if (isCisco) {
    const ciscoVer = clean.match(/Version\s+([0-9A-Za-z.()_-]+)/i);
    if (ciscoVer) firmwareVersion = ciscoVer[1].trim();
  }

  const uptimeMatch = clean.match(/(?:System\s+)?Uptime\s*(?:is|:)\s*([^\r\n]+)/i);
  if (uptimeMatch) uptime = uptimeMatch[1].trim().slice(0, 80);

  return {
    connected: true,
    identity: identity || 'OLT',
    brand,
    model,
    firmwareVersion,
    routerOsVersion: 'v7',
    architecture: '',
    serialNumber,
    uptime,
    snmpCommunity: '',
    winboxPort: null,
    rawSummary: [brand, model, firmwareVersion].filter(Boolean).join(' • ') || 'Acesso SSH validado',
  };
}

function discoverViaInteractiveShell(
  conn: Client,
  timeoutMs = 11000
): Promise<SshDiscoveryResult> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let answeredPasswordPrompt = false;
    let sentVendorCmds: 'none' | 'huawei' | 'cli' = 'none';
    let finished = false;
    let settleTimer: NodeJS.Timeout | null = null;

    const parseAny = (): SshDiscoveryResult | null => {
      if (
        /Hello,\s*this is (?:gpon|epon) olt platform|Olt Device Model|ZTE|ZXAN|TITAN\s+series\s+OLT|ZXA10/i.test(
          buffer
        )
      ) {
        return parseZteOrGenericInteractiveOutput(buffer);
      }
      return (
        parseHuaweiDiscoveryOutput(buffer) ||
        parseZteOrGenericInteractiveOutput(buffer)
      );
    };

    const finish = (err?: Error, result?: SshDiscoveryResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(globalTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (err) reject(err);
      else if (result) resolve(result);
    };

    const globalTimer = setTimeout(() => {
      const parsed = parseAny();
      if (parsed) {
        finish(undefined, parsed);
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
          stream.write(sentVendorCmds === 'huawei' ? 'quit\n' : 'exit\n');
          stream.end();
        } catch {
          // ignore
        }
        const parsed = parseAny();
        if (parsed) {
          finish(undefined, parsed);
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
        const tail = stripVsolAlarmLines(buffer.slice(-360));

        // Huawei VRP initial password change prompt: "Change now? [Y/N]:"
        if (!answeredPasswordPrompt && /Change now\?\s*\[Y\/N\]\s*:?/i.test(buffer)) {
          answeredPasswordPrompt = true;
          stream.write('n\n');
          return;
        }

        // Handle paging prompt if present
        if (/(----\s*More\s*----|--More--)/i.test(buffer.slice(-40))) {
          stream.write('q');
          return;
        }

        const hasHuaweiPrompt = /<[A-Za-z0-9_.-]{2,64}>\s*$/m.test(tail);
        const hasCliPrompt = /(?:^|\n)[A-Za-z0-9_.-]{2,64}(?:\([^)]*\))?[#>]\s*$/.test(tail);

        if (hasHuaweiPrompt && sentVendorCmds === 'none') {
          sentVendorCmds = 'huawei';
          stream.write('screen-length 0 temporary\n');
          setTimeout(() => {
            try {
              stream.write('display version\n');
            } catch {
              // ignore
            }
          }, 300);
          return;
        }

        if (hasCliPrompt && sentVendorCmds === 'none') {
          sentVendorCmds = 'cli';
          const isVsolBanner = /Hello,\s*this is (?:gpon|epon) olt platform/i.test(buffer);
          if (isVsolBanner) {
            stream.write('configure terminal\n');
            setTimeout(() => {
              try {
                stream.write('show version\n');
              } catch {
                // ignore
              }
            }, 400);
            setTimeout(() => {
              try {
                stream.write('end\n');
              } catch {
                // ignore
              }
            }, 1300);
            settleTimer = setTimeout(closeAndResolve, 2100);
          } else {
            stream.write('terminal length 0\n');
            setTimeout(() => {
              try {
                stream.write('show version-running\n');
              } catch {
                // ignore
              }
            }, 300);
            setTimeout(() => {
              try {
                stream.write('show system-group\n');
              } catch {
                // ignore
              }
            }, 1100);
            settleTimer = setTimeout(closeAndResolve, 2600);
          }
          return;
        }

        if (sentVendorCmds === 'huawei' && /Version\s+[0-9.]+/i.test(buffer) && hasHuaweiPrompt) {
          if (settleTimer) clearTimeout(settleTimer);
          settleTimer = setTimeout(closeAndResolve, 250);
        }
      });

      stream.on('close', () => {
        if (!finished) {
          const parsed = parseAny();
          if (parsed) finish(undefined, parsed);
        }
      });
    });
  });
}

function connectAndDiscover(
  params: SshDiscoveryParams,
  forceInteractiveShell: boolean
): Promise<SshDiscoveryResult> {
  const host = params.host.trim();
  const port = Number(params.port) || 22;
  const username = params.username.trim();
  const password = params.password;

  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;
    let remoteIdent = '';
    let gotReady = false;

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
    }, 15000);

    conn.on(
      'keyboard-interactive',
      (_name, _instructions, _lang, prompts, finishAuth) => {
        finishAuth(prompts.map(() => password));
      }
    );

    conn.on('ready', async () => {
      gotReady = true;
      try {
        const isMikrotikBanner = /ROSSSH|MikroTik/i.test(remoteIdent);
        const isInteractiveVendorBanner =
          /HUAWEI|VRP|Cisco|Comware|H3C|Juniper|Datacom|ZTE|ZXAN|TITAN/i.test(
            remoteIdent
          );

        // If Huawei/Cisco/VRP banner detected (or explicitly retrying in shell mode), open shell DIRECTLY without sending exec!
        if (forceInteractiveShell || (!isMikrotikBanner && isInteractiveVendorBanner)) {
          const shellResult = await discoverViaInteractiveShell(conn, 10000);
          finish(undefined, shellResult);
          return;
        }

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

        if (execResult.needsInteractiveShell || looksLikeInteractiveNetworkCli(execResult.stdout)) {
          const shellResult = await discoverViaInteractiveShell(conn, 9000);
          finish(undefined, shellResult);
          return;
        }

        // Fallback for Linux / Ubiquiti devices that support exec
        const fbRes = await execSshCommand(
          conn,
          'hostname 2>/dev/null; uname -sr 2>/dev/null',
          3500
        );
        const lines = fbRes.stdout
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const fallbackIdentity = lines[0] || '';
        const fallbackVersion = lines[1] || '';
        const lower = fbRes.stdout.toLowerCase();
        let fallbackBrand = 'Outro';
        if (lower.includes('ubnt') || lower.includes('ubiquiti') || lower.includes('edgeos')) {
          fallbackBrand = 'Ubiquiti';
        } else if (lower.includes('huawei')) {
          fallbackBrand = 'Huawei';
        } else if (lower.includes('cisco')) {
          fallbackBrand = 'Cisco';
        }

        finish(undefined, {
          connected: true,
          identity: fallbackIdentity,
          brand: fallbackBrand,
          model: fallbackVersion,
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
      // Tag post-auth disconnect so caller can retry cleanly in direct interactive shell mode
      if (gotReady && !forceInteractiveShell) {
        const retryErr = new Error('RETRY_WITH_SHELL');
        finish(retryErr);
        return;
      }
      finish(formatSshError(err, host, port));
    });

    conn.on('close', () => {
      if (!settled && gotReady && !forceInteractiveShell) {
        finish(new Error('RETRY_WITH_SHELL'));
      }
    });

    conn.connect(
      buildConnectConfig(host, port, username, password, (ident) => {
        remoteIdent = ident;
      })
    );
  });
}

export async function discoverDeviceViaSsh(
  params: SshDiscoveryParams
): Promise<SshDiscoveryResult> {
  if (!params.host?.trim()) throw new Error('Informe o endereço IP/host do dispositivo.');
  if (!params.username?.trim()) throw new Error('Informe o usuário SSH.');
  if (!params.password) throw new Error('Informe a senha SSH.');

  try {
    return await connectAndDiscover(params, false);
  } catch (err) {
    // If server authenticated cleanly but closed the connection upon receiving `exec` (typical on Huawei VRP/Cisco),
    // immediately reconnect opening `shell()` directly!
    if ((err as Error).message === 'RETRY_WITH_SHELL') {
      return await connectAndDiscover(params, true);
    }
    throw err;
  }
}
