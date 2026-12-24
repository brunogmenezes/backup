import net from 'net';
import { SshDiscoveryResult } from './sshDiscoveryService';
import { SshDeployResult } from './sshDeployService';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;

function stripAnsiAndControl(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').replace(/\r/g, '').replace(/\x00/g, '');
}

/**
 * Parses raw Telnet bytes, negotiates basic RFC 854 IAC options (refusing echo/linemode traps),
 * and returns clean printable UTF-8 text.
 */
function processTelnetChunk(socket: net.Socket, chunk: Buffer): string {
  const outBytes: number[] = [];
  const replyBytes: number[] = [];

  let i = 0;
  while (i < chunk.length) {
    const b = chunk[i];
    if (b === IAC) {
      if (i + 1 >= chunk.length) break;
      const cmd = chunk[i + 1];
      if (cmd === IAC) {
        outBytes.push(IAC);
        i += 2;
        continue;
      }
      if (cmd === SB) {
        // Skip subnegotiation until IAC SE
        let j = i + 2;
        while (j < chunk.length - 1) {
          if (chunk[j] === IAC && chunk[j + 1] === SE) {
            j += 2;
            break;
          }
          j++;
        }
        i = j;
        continue;
      }
      if (cmd === DO || cmd === DONT || cmd === WILL || cmd === WONT) {
        if (i + 2 >= chunk.length) break;
        const opt = chunk[i + 2];
        // Politely refuse all options except Suppress Go Ahead (3)
        if (cmd === DO) {
          replyBytes.push(IAC, opt === 3 ? WILL : WONT, opt);
        } else if (cmd === WILL) {
          replyBytes.push(IAC, opt === 3 || opt === 1 ? DO : DONT, opt);
        }
        i += 3;
        continue;
      }
      i += 2;
      continue;
    }

    outBytes.push(b);
    i++;
  }

  if (replyBytes.length > 0 && !socket.destroyed) {
    try {
      socket.write(Buffer.from(replyBytes));
    } catch {
      // ignore write errors on closing socket
    }
  }

  return stripAnsiAndControl(Buffer.from(outBytes).toString('utf8'));
}

export interface TelnetSessionParams {
  host: string;
  port: number;
  username: string;
  password: string;
  enablePassword?: string;
}

function stripVsolAlarmLines(text: string): string {
  // VSOL OLTs print async syslog/alarm lines like:
  // "2022/04/01 20:24:23   ONU BIP8 ERR                 PON 0/3 ONU 16 sn ..."
  // "  value 255"
  return text
    .replace(/^\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}\s+[^\r\n]*$/gm, '')
    .replace(/^\s*value\s+\d+\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
}

function extractPromptHostname(text: string): { hostname: string; mode: 'exec' | 'priv' | 'huawei' } | null {
  const cleaned = stripVsolAlarmLines(text);
  const tail = cleaned.slice(-260);
  // Huawei VRP: <HOSTNAME>
  const hw = tail.match(/<([A-Za-z0-9_.-]{2,64})>\s*$/m);
  if (hw) return { hostname: hw[1], mode: 'huawei' };

  // ZTE / VSOL / Cisco / Datacom privileged prompt: OLT-ZTE-OCN# or gpon-olt(config)#
  const priv = tail.match(/(?:^|\n)([A-Za-z0-9_.-]{2,64})(?:\([^)]*\))?#\s*$/);
  if (priv) return { hostname: priv[1], mode: 'priv' };

  // ZTE / VSOL / Cisco user exec prompt: OLT-ZTE-OCN> or gpon-olt>
  const exec = tail.match(/(?:^|\n)([A-Za-z0-9_.-]{2,64})>\s*$/);
  if (exec) return { hostname: exec[1], mode: 'exec' };

  return null;
}

export function parseZteDiscoveryOutput(
  banner: string,
  hostname: string,
  cmdOutput: string
): SshDiscoveryResult {
  const full = stripVsolAlarmLines(`${banner}\n${cmdOutput}`);

  let brand = 'ZTE';
  let model = '';
  let firmwareVersion = '';
  let serialNumber = '';
  let uptime = '';
  let snmpCommunity = '';
  let identity = hostname || '';

  // Detect VSOL GPON/EPON OLT ("Hello, this is gpon olt platform" / "Olt Device Model: V1600G1-B")
  const isVsol =
    /Hello,\s*this is (?:gpon|epon) olt platform/i.test(full) ||
    /Olt Device Model\s*:/i.test(full) ||
    /\bV1600[A-Z0-9-]*\b/i.test(full);

  // Detect brand & model from ZTE ZXAN banner: "Welcome to ZXAN product C300 of ZTE Corporation"
  const zteBanner = full.match(/Welcome to\s+(ZXAN)\s+product\s+([A-Za-z0-9_-]+)/i);
  if (isVsol) {
    brand = 'VSOL';
    const vsolModel = full.match(/Olt Device Model\s*:\s*([^\r\n]+)/i);
    const vsolSw = full.match(/Software Version\s*:\s*([^\r\n]+)/i);
    const vsolHw = full.match(/Hardware Version\s*:\s*([^\r\n]+)/i);
    const vsolSn = full.match(/Olt Serial Number\s*:\s*([^\r\n]+)/i);
    if (vsolModel) model = vsolModel[1].trim();
    if (vsolSw) {
      firmwareVersion = vsolHw
        ? `${vsolSw[1].trim()} (HW ${vsolHw[1].trim()})`
        : vsolSw[1].trim();
    }
    if (vsolSn) serialNumber = vsolSn[1].trim();
  } else if (zteBanner) {
    brand = 'ZTE';
    model = `${zteBanner[1].toUpperCase()} ${zteBanner[2].toUpperCase()}`;
  } else if (/ZTE|ZXAN|ZXA10/i.test(full)) {
    brand = 'ZTE';
    const modM = full.match(/\b(C300|C320|C600|C610|C620|C650|C680|ZXA10[- ]?[A-Z0-9]+)\b/i);
    if (modM) model = `ZXAN ${modM[1].toUpperCase()}`;
  } else if (/Huawei|VRP/i.test(full)) {
    brand = 'Huawei';
    const hwMod = full.match(/Huawei\s+(NE[0-9A-Z-]+|S[0-9A-Z-]+|MA[0-9A-Z-]+)/i);
    if (hwMod) model = hwMod[1];
  } else if (/Cisco/i.test(full)) {
    brand = 'Cisco';
  } else if (/FiberHome|AN5516/i.test(full)) {
    brand = 'Outro';
    const fhMod = full.match(/\b(AN\d+[A-Z0-9-]*)\b/i);
    if (fhMod) model = `FiberHome ${fhMod[1]}`;
  } else if (/Datacom|DmOS/i.test(full)) {
    brand = 'Outro';
    const dmMod = full.match(/\b(DM\d+[A-Z0-9-]*)\b/i);
    if (dmMod) model = `Datacom ${dmMod[1]}`;
  } else {
    brand = 'Outro';
  }

  // Hostname from show system-group / show running-config
  const sysNameMatch = full.match(/System\s+Name\s*:\s*([^\r\n]+)/i);
  if (sysNameMatch && sysNameMatch[1].trim()) {
    identity = sysNameMatch[1].trim();
  }
  const hostnameMatch = full.match(/^hostname\s+([^\r\n]+)/im);
  if (!identity && hostnameMatch) {
    identity = hostnameMatch[1].trim();
  }

  // ZTE / generic firmware version if not already extracted
  if (!firmwareVersion) {
    const verRunning =
      full.match(/(?:SCXM|SCXN|SCXL|SMXA|MPU|MVR|Main|Software)[^\r\n]*?\b(V\d+\.\d+(?:\.\d+)?[A-Za-z0-9_-]*)/i) ||
      full.match(/^\s*version\s+(V?[0-9]+\.[0-9]+[^\s\r\n]*)/im) ||
      full.match(/Software\s+Version\s*[:=]?\s*([^\r\n]+)/i) ||
      full.match(/VRP\s+\(R\)\s+software,\s+Version\s+([^\r\n]+)/i);
    if (verRunning && verRunning[1]) {
      firmwareVersion = verRunning[1].trim().slice(0, 75);
    }
  }

  // Uptime
  const uptimeMatch = full.match(/(?:System\s+)?Uptime\s*(?:is|:)\s*([^\r\n]+)/i);
  if (uptimeMatch) {
    uptime = uptimeMatch[1].trim().slice(0, 80);
  }

  // SNMP community if present in output
  const snmpMatch = full.match(/snmp-server\s+community\s+([^\s]+)/i);
  if (snmpMatch) {
    snmpCommunity = snmpMatch[1].trim();
  }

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
    snmpCommunity,
    winboxPort: null,
    rawSummary: [brand, model, firmwareVersion].filter(Boolean).join(' • ') || 'Acesso Telnet validado',
  };
}

/**
 * Connects via raw Telnet, authenticates (and optionally elevates via `enable`),
 * runs read-only discovery commands, and extracts identity, brand, model & version.
 */
export function discoverDeviceViaTelnet(
  params: TelnetSessionParams
): Promise<SshDiscoveryResult> {
  const host = params.host.trim();
  const port = Number(params.port) || 23;
  const username = params.username.trim();
  const password = params.password;
  const enablePassword = (params.enablePassword || '').trim();

  if (!host) return Promise.reject(new Error('Endereço IP não informado.'));
  if (!username || !password) {
    return Promise.reject(new Error('Usuário e senha Telnet são obrigatórios.'));
  }

  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    let buffer = '';
    let banner = '';
    let stage:
      | 'connecting'
      | 'sent_user'
      | 'sent_pass'
      | 'sent_enable'
      | 'sent_enable_pass'
      | 'running_cmds' = 'connecting';
    let hostname = '';

    const finish = (err?: Error, res?: SshDiscoveryResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(globalTimer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const globalTimer = setTimeout(() => {
      if (stage === 'running_cmds' && hostname) {
        finish(undefined, parseZteDiscoveryOutput(banner, hostname, buffer));
        return;
      }
      finish(
        new Error(
          `Tempo esgotado aguardando resposta Telnet em ${host}:${port}. Verifique IP, porta e firewall.`
        )
      );
    }, 15000);

    const runDiscoveryCommands = async (detectedHost: string, isHuawei: boolean) => {
      stage = 'running_cmds';
      hostname = detectedHost;
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const cmdStartIdx = buffer.length;

      const writeLine = (cmd: string) => {
        if (!socket.destroyed) socket.write(`${cmd}\r\n`);
      };

      if (isHuawei) {
        writeLine('screen-length 0 temporary');
        await sleep(300);
        writeLine('display version');
        await sleep(900);
      } else if (/Hello,\s*this is (?:gpon|epon) olt platform/i.test(banner)) {
        // VSOL GPON/EPON OLT: `show version` lives inside `configure terminal`!
        writeLine('configure terminal');
        await sleep(400);
        writeLine('show version');
        await sleep(900);
        writeLine('end');
        await sleep(200);
      } else {
        // ZTE ZXAN / Cisco / generic CLI
        writeLine('terminal length 0');
        await sleep(300);
        writeLine('show version-running');
        await sleep(800);
        writeLine('show system-group');
        await sleep(700);
        // Handle pagination "--More--" just in case terminal length 0 wasn't supported
        if (/--More--/i.test(buffer.slice(-40))) {
          socket.write('q');
          await sleep(200);
        }
        // Fallback for devices that don't have show version-running (e.g. Cisco / ZTE older)
        const soFar = buffer.slice(cmdStartIdx);
        if (/Invalid|Error|Unknown|no matched command/i.test(soFar) && !/V\d+\.\d+/i.test(soFar)) {
          writeLine('show version');
          await sleep(800);
        }
      }

      const cmdOutput = buffer.slice(cmdStartIdx);
      try {
        writeLine('exit');
      } catch {
        // ignore
      }

      finish(undefined, parseZteDiscoveryOutput(banner, detectedHost, cmdOutput));
    };

    socket.on('data', (chunk: Buffer) => {
      const text = processTelnetChunk(socket, chunk);
      if (!text) return;
      buffer += text;

      const recent = stripVsolAlarmLines(buffer.slice(-420));

      // Login failure detection
      if (
        (stage === 'sent_pass' || stage === 'sent_user') &&
        /(Login incorrect|Authentication failed|Invalid username|Bad password|Bad UserName|Login Failed|%Error\s+20208)/i.test(
          recent
        )
      ) {
        finish(new Error('Falha de autenticação Telnet: usuário ou senha incorretos.'));
        return;
      }

      // Username prompt (tolerates async VSOL alarm lines arriving right after "Login:")
      if (stage === 'connecting' && /(Username|Login)\s*:\s*$/im.test(recent)) {
        banner = buffer;
        stage = 'sent_user';
        socket.write(`${username}\r\n`);
        return;
      }

      // Password prompt (for login or enable)
      if (stage === 'sent_user' && /Password\s*:\s*$/im.test(recent)) {
        stage = 'sent_pass';
        socket.write(`${password}\r\n`);
        return;
      }

      if (stage === 'sent_enable' && /Password\s*:\s*$/im.test(recent)) {
        stage = 'sent_enable_pass';
        socket.write(`${enablePassword || password}\r\n`);
        return;
      }

      // If enable password failed, proceed anyway in user-exec mode (still works for show version / banner!)
      if (
        stage === 'sent_enable_pass' &&
        /(Bad password|%Error\s+20208|Access denied)/i.test(recent)
      ) {
        // Wait for prompt or send Ctrl-C to return to `>`
        socket.write('\x03\r\n');
        runDiscoveryCommands(hostname, false).catch((e) => finish(e as Error));
        return;
      }

      // Prompt detection after login or enable
      if (stage === 'sent_pass' || stage === 'sent_enable' || stage === 'sent_enable_pass') {
        const prompt = extractPromptHostname(recent);
        if (prompt) {
          hostname = prompt.hostname;
          if (prompt.mode === 'exec' && stage === 'sent_pass') {
            stage = 'sent_enable';
            socket.write('enable\r\n');
            return;
          }
          runDiscoveryCommands(prompt.hostname, prompt.mode === 'huawei').catch((e) =>
            finish(e as Error)
          );
        }
      }
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ECONNREFUSED') {
        finish(new Error(`Conexão Telnet recusada em ${host}:${port}.`));
      } else if (err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH') {
        finish(new Error(`Host ${host} inacessível a partir da VPS.`));
      } else if (err.code === 'ETIMEDOUT') {
        finish(new Error(`Tempo esgotado ao conectar via Telnet em ${host}:${port}.`));
      } else {
        finish(new Error(`Erro Telnet (${host}:${port}): ${err.message}`));
      }
    });

    socket.on('close', () => {
      if (!settled) {
        if (stage === 'running_cmds' && hostname) {
          finish(undefined, parseZteDiscoveryOutput(banner, hostname, buffer));
        } else {
          finish(new Error(`Conexão Telnet encerrada pelo equipamento (${host}:${port}).`));
        }
      }
    });

    socket.connect(port, host);
  });
}

/**
 * Sends CLI pre-config commands over Telnet (e.g. ZTE ZXAN C300/C320).
 */
export function deployPreConfigViaTelnet(
  params: TelnetSessionParams & {
    vendor: 'mikrotik' | 'huawei' | 'zte' | 'vsol';
    script: string;
  }
): Promise<SshDeployResult> {
  const host = params.host.trim();
  const port = Number(params.port) || 23;
  const username = params.username.trim();
  const password = params.password;
  const enablePassword = (params.enablePassword || '').trim();

  const commands = params.script
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('!'));

  if (commands.length === 0) {
    return Promise.reject(new Error('Nenhum comando válido encontrado no script.'));
  }

  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    let buffer = '';
    let stage:
      | 'connecting'
      | 'sent_user'
      | 'sent_pass'
      | 'sent_enable'
      | 'sent_enable_pass'
      | 'deploying' = 'connecting';

    const finish = (err?: Error, res?: SshDeployResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(globalTimer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const globalTimer = setTimeout(() => {
      finish(new Error(`Tempo esgotado aplicando pré-config via Telnet em ${host}:${port}.`));
    }, 35000);

    const runCommands = async () => {
      stage = 'deploying';
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const writeLine = (cmd: string) => {
        if (!socket.destroyed) socket.write(`${cmd}\r\n`);
      };

      writeLine('terminal length 0');
      await sleep(300);

      for (const cmd of commands) {
        const beforeLen = buffer.length;
        writeLine(cmd);
        const isSlow = /^(write|save|upload|commit)/i.test(cmd);
        if (isSlow) {
          // Wait up to 8s for ZTE/Huawei flash write to finish and prompt to return
          for (let attempt = 0; attempt < 16; attempt++) {
            await sleep(500);
            const delta = buffer.slice(beforeLen);
            if (/\[Y\/N\]\s*:?\s*$/i.test(delta.slice(-80))) {
              writeLine('y');
              continue;
            }
            if (attempt >= 2 && extractPromptHostname(delta)) {
              break;
            }
          }
        } else {
          await sleep(450);
          if (/\[Y\/N\]\s*:?\s*$/i.test(buffer.slice(-80))) {
            writeLine('y');
            await sleep(1800);
          }
        }
      }

      await sleep(400);
      try {
        writeLine('exit');
      } catch {
        // ignore
      }

      const hasError = /(%Error|% There is no matched command|Invalid input|Unrecognized command|Error:\s+)/i.test(
        stripVsolAlarmLines(buffer)
      );
      finish(undefined, {
        success: !hasError,
        vendor: params.vendor,
        targetHost: host,
        message: hasError
          ? 'Comandos enviados via Telnet, mas o equipamento reportou erro em alguma linha. Confira a saída.'
          : 'Pré-configuração enviada e aplicada com sucesso via Telnet!',
        output: buffer.trim(),
      });
    };

    socket.on('data', (chunk: Buffer) => {
      const text = processTelnetChunk(socket, chunk);
      if (!text) return;
      buffer += text;

      const recent = stripVsolAlarmLines(buffer.slice(-420));

      if (
        (stage === 'sent_pass' || stage === 'sent_user') &&
        /(Login incorrect|Authentication failed|Bad password|Bad UserName|Login Failed|%Error\s+20208)/i.test(
          recent
        )
      ) {
        finish(new Error('Falha de autenticação Telnet: usuário ou senha incorretos.'));
        return;
      }

      if (stage === 'connecting' && /(Username|Login)\s*:\s*$/im.test(recent)) {
        stage = 'sent_user';
        socket.write(`${username}\r\n`);
        return;
      }

      if (stage === 'sent_user' && /Password\s*:\s*$/im.test(recent)) {
        stage = 'sent_pass';
        socket.write(`${password}\r\n`);
        return;
      }

      if (stage === 'sent_enable' && /Password\s*:\s*$/im.test(recent)) {
        stage = 'sent_enable_pass';
        socket.write(`${enablePassword || password}\r\n`);
        return;
      }

      if (
        stage === 'sent_enable_pass' &&
        /(Bad password|%Error\s+20208|Access denied)/i.test(recent)
      ) {
        finish(
          new Error(
            'Senha Enable incorreta na OLT/equipamento. Cadastre a Senha Enable correta ou use um usuário com privilege 15.'
          )
        );
        return;
      }

      if (stage === 'sent_pass' || stage === 'sent_enable' || stage === 'sent_enable_pass') {
        const prompt = extractPromptHostname(recent);
        if (prompt) {
          if (prompt.mode === 'exec' && stage === 'sent_pass') {
            stage = 'sent_enable';
            socket.write('enable\r\n');
            return;
          }
          runCommands().catch((e) => finish(e as Error));
        }
      }
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      finish(new Error(`Erro Telnet (${host}:${port}): ${err.message}`));
    });

    socket.connect(port, host);
  });
}
