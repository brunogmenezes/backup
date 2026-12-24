import fs from 'fs';
import net from 'net';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Client, ConnectConfig } from 'ssh2';
import { db } from '../db/connection';
import { env } from '../config/env';
import { decryptSecret } from '../utils/crypto';
import { resolveCompanyBackupDir, scanBackups } from './backupScannerService';
import { sanitizeZteFolderName } from './zteGenerator';

const execFileAsync = promisify(execFile);

/**
 * Asks the Linux kernel (`ip route get <host>`) which exact local source IP
 * on the VPS reaches <host> (e.g. `172.16.205.4` via `virtualnet03` for `172.16.70.6`).
 */
export async function resolveVpsSourceIpForHost(host: string): Promise<string | null> {
  const clean = host.trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return null;
  try {
    const { stdout } = await execFileAsync('ip', ['route', 'get', clean], {
      env: { ...process.env, PATH: '/usr/local/sbin:/usr/sbin:/sbin:/usr/bin:/bin' },
      timeout: 2500,
    });
    const m = stdout.match(/\bsrc\s+(\d{1,3}(?:\.\d{1,3}){3})\b/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export interface ForceBackupResult {
  success: boolean;
  vendor: 'mikrotik' | 'huawei' | 'zte';
  protocol: 'ssh' | 'telnet';
  targetHost: string;
  message: string;
  output: string;
  backupDetected: boolean;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
}

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').replace(/\r/g, '').replace(/\x00/g, '');
}

function isPrivateIp(ip: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip.trim());
}

function buildSshConfig(params: {
  host: string;
  port: number;
  username: string;
  password: string;
}): ConnectConfig {
  return {
    host: params.host,
    port: params.port,
    username: params.username,
    password: params.password,
    readyTimeout: 10000,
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
      hmac: ['hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1'],
    },
  };
}

function formatSshError(err: Error & { code?: string; level?: string }, host: string, port: number): Error {
  if (err.level === 'client-authentication') {
    return new Error('Falha de autenticação SSH: usuário ou senha incorretos.');
  }
  if (err.code === 'ECONNREFUSED') {
    return new Error(`Conexão SSH recusada em ${host}:${port}.`);
  }
  if (err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH') {
    return new Error(`Host ${host} inacessível a partir da VPS.`);
  }
  if (err.code === 'ETIMEDOUT') {
    return new Error(`Tempo esgotado ao conectar em ${host}:${port}.`);
  }
  return new Error(`Erro SSH (${host}:${port}): ${err.message}`);
}

function execOnce(conn: Client, command: string, timeoutMs = 30000): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => {
      reject(new Error('Tempo esgotado aguardando conclusão do backup no equipamento.'));
    }, timeoutMs);

    conn.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }
      stream.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      stream.on('close', () => {
        clearTimeout(timer);
        resolve(stripAnsi(out).trim());
      });
    });
  });
}

function runMikrotikForceBackup(params: {
  host: string;
  port: number;
  username: string;
  password: string;
}): Promise<{ success: boolean; message: string; output: string }> {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;

    const finish = (err?: Error, res?: { success: boolean; message: string; output: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const timer = setTimeout(() => {
      finish(new Error(`Tempo esgotado ao forçar backup no MikroTik (${params.host}:${params.port}).`));
    }, 40000);

    conn.on('keyboard-interactive', (_n, _i, _l, prompts, done) => {
      done(prompts.map(() => params.password));
    });

    conn.on('ready', async () => {
      try {
        const countOut = await execOnce(
          conn,
          '/system script print count-only where name="netsolutions-backup"',
          8000
        );
        if (countOut.trim() === '0') {
          finish(
            new Error(
              'Script "netsolutions-backup" não encontrado no MikroTik. Aplique a Pré-Config primeiro.'
            )
          );
          return;
        }

        const runOut = await execOnce(conn, '/system script run netsolutions-backup', 32000);
        const lower = runOut.toLowerCase();
        const failed =
          lower.includes('status: failed') ||
          lower.includes('failure:') ||
          lower.includes('no such item');

        finish(undefined, {
          success: !failed,
          message: failed
            ? 'O script netsolutions-backup executou, mas o MikroTik reportou falha no envio FTP.'
            : 'Backup forçado executado com sucesso no MikroTik!',
          output: runOut || 'Script netsolutions-backup executado.',
        });
      } catch (err) {
        finish(err as Error);
      }
    });

    conn.on('error', (err: Error & { code?: string; level?: string }) => {
      finish(formatSshError(err, params.host, params.port));
    });

    conn.connect(buildSshConfig(params));
  });
}

function runHuaweiForceBackup(params: {
  host: string;
  port: number;
  username: string;
  password: string;
}): Promise<{ success: boolean; message: string; output: string }> {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;

    const finish = (err?: Error, res?: { success: boolean; message: string; output: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const timer = setTimeout(() => {
      finish(new Error(`Tempo esgotado ao forçar backup no Huawei VRP (${params.host}:${params.port}).`));
    }, 30000);

    conn.on('keyboard-interactive', (_n, _i, _l, prompts, done) => {
      done(prompts.map(() => params.password));
    });

    conn.on('ready', () => {
      conn.shell({ term: 'vt100', cols: 160, rows: 40 }, (err, stream) => {
        if (err) {
          finish(new Error(`Falha ao abrir shell Huawei VRP: ${err.message}`));
          return;
        }

        let buffer = '';
        let answeredPwd = false;
        let started = false;

        const runSave = async () => {
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
          stream.write('screen-length 0 temporary\n');
          await sleep(300);

          const beforeSave = buffer.length;
          stream.write('save\n');
          await sleep(1000);

          if (/\[Y\/N\]\s*:?\s*$/i.test(buffer.slice(-100))) {
            stream.write('y\n');
          }

          // Wait up to 8s for <HOSTNAME> prompt after save completes
          for (let i = 0; i < 16; i++) {
            await sleep(500);
            const delta = buffer.slice(beforeSave);
            if (/\[Y\/N\]\s*:?\s*$/i.test(delta.slice(-80))) {
              stream.write('y\n');
              continue;
            }
            if (i >= 2 && /<[A-Za-z0-9_.-]{2,64}>\s*$/m.test(delta.slice(-120))) {
              break;
            }
          }

          try {
            stream.write('quit\n');
            stream.end();
          } catch {
            // ignore
          }

          const hasError = /Error:\s+/i.test(buffer);
          finish(undefined, {
            success: !hasError,
            message: hasError
              ? 'Erro ao executar save no Huawei VRP. Confira a saída.'
              : 'Comando save executado no Huawei VRP! O envio automático para o Pure-FTPd foi acionado (pode levar até 1 min se delay=1).',
            output: buffer.trim(),
          });
        };

        stream.on('data', (chunk: Buffer) => {
          buffer += stripAnsi(chunk.toString('utf8'));
          if (!answeredPwd && !started && /Change now\?\s*\[Y\/N\]\s*:?/i.test(buffer)) {
            answeredPwd = true;
            stream.write('n\n');
            return;
          }
          if (!started && /<[A-Za-z0-9_.-]{2,64}>\s*$/m.test(buffer.slice(-160))) {
            started = true;
            runSave().catch((e) => finish(e as Error));
          }
        });
      });
    });

    conn.on('error', (err: Error & { code?: string; level?: string }) => {
      finish(formatSshError(err, params.host, params.port));
    });

    conn.connect(buildSshConfig(params));
  });
}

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
        if (cmd === DO) replyBytes.push(IAC, opt === 3 ? WILL : WONT, opt);
        else if (cmd === WILL) replyBytes.push(IAC, opt === 3 || opt === 1 ? DO : DONT, opt);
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
      // ignore
    }
  }
  return stripAnsi(Buffer.from(outBytes).toString('utf8'));
}

function runZteForceBackupTelnet(params: {
  host: string;
  port: number;
  username: string;
  password: string;
  enablePassword: string;
  ftpHost: string;
  ftpUser: string;
  ftpPassword: string;
  ftpSubdir: string;
  destFileName: string;
}): Promise<{ success: boolean; message: string; output: string }> {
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
      | 'running' = 'connecting';

    const finish = (err?: Error, res?: { success: boolean; message: string; output: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const timer = setTimeout(() => {
      finish(new Error(`Tempo esgotado ao forçar backup na OLT ZTE (${params.host}:${params.port}).`));
    }, 85000);

    const hasPrivPrompt = (text: string) => /(?:^|\n)[A-Za-z0-9_.-]{2,64}#\s*$/.test(text.slice(-180));
    const hasExecPrompt = (text: string) => /(?:^|\n)[A-Za-z0-9_.-]{2,64}>\s*$/.test(text.slice(-180));

    const executeBackup = async () => {
      stage = 'running';
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const writeLine = (cmd: string) => {
        if (!socket.destroyed) socket.write(`${cmd}\r\n`);
      };

      const waitPrompt = async (fromIdx: number, maxMs: number) => {
        const steps = Math.ceil(maxMs / 500);
        for (let i = 0; i < steps; i++) {
          await sleep(500);
          const delta = buffer.slice(fromIdx);
          if (i >= 1 && hasPrivPrompt(delta)) return delta;
        }
        return buffer.slice(fromIdx);
      };

      writeLine('terminal length 0');
      await sleep(300);

      // 1. Write current config to startrun.dat (TITAN C6xx can take 15-25s; exits early as soon as # returns)
      const writeStart = buffer.length;
      writeLine('write');
      await waitPrompt(writeStart, 35000);

      // 2. Primary ZTE C300/C320/C6xx upload syntax
      const cmd1 = `file upload cfg-startup startrun.dat ftp ipaddress ${params.ftpHost} path ${params.ftpSubdir} user ${params.ftpUser} password ${params.ftpPassword}`;
      const up1Start = buffer.length;
      writeLine(cmd1);
      let upOut = await waitPrompt(up1Start, 25000);

      // 3. Fallback syntax A (upload cfg startrun.dat ...)
      if (/(%Error\s+20202|Invalid input|Unrecognized)/i.test(upOut)) {
        const cmd2 = `upload cfg startrun.dat destfilename ${params.destFileName} ftp ipaddress ${params.ftpHost} path ${params.ftpSubdir} user ${params.ftpUser} password ${params.ftpPassword}`;
        const up2Start = buffer.length;
        writeLine(cmd2);
        upOut = await waitPrompt(up2Start, 14000);
      }

      // 4. Fallback syntax B (file-server manual-backup + manual-backup cfg)
      if (/(%Error\s+20202|Invalid input|Unrecognized)/i.test(upOut)) {
        const up3Start = buffer.length;
        writeLine('configure terminal');
        await sleep(350);
        writeLine(
          `file-server manual-backup cfg server-index 1 ftp ipaddress ${params.ftpHost} path ${params.ftpSubdir} user ${params.ftpUser} password ${params.ftpPassword}`
        );
        await sleep(500);
        writeLine('end');
        await sleep(350);
        writeLine('manual-backup cfg');
        upOut = await waitPrompt(up3Start, 14000);
      }

      try {
        writeLine('exit');
      } catch {
        // ignore
      }

      const failed = /(%Error|fail|failed|error|cannot|unable|timeout)/i.test(upOut);
      finish(undefined, {
        success: !failed,
        message: failed
          ? `A OLT ZTE reportou erro ao enviar o backup para ${params.ftpHost}. Veja a saída do terminal.`
          : `Comando de backup enviado na OLT ZTE apontando para ${params.ftpHost}.`,
        output: buffer.trim(),
      });
    };

    socket.on('data', (chunk: Buffer) => {
      const text = processTelnetChunk(socket, chunk);
      if (!text) return;
      buffer += text;
      const recent = buffer.slice(-260);

      if (
        (stage === 'sent_pass' || stage === 'sent_user') &&
        /(Login incorrect|Authentication failed|Bad password|%Error\s+20208)/i.test(recent)
      ) {
        finish(new Error('Falha de autenticação Telnet: usuário ou senha incorretos.'));
        return;
      }

      if (stage === 'connecting' && /(Username|Login)\s*:\s*$/i.test(recent)) {
        stage = 'sent_user';
        socket.write(`${params.username}\r\n`);
        return;
      }

      if (stage === 'sent_user' && /Password\s*:\s*$/i.test(recent)) {
        stage = 'sent_pass';
        socket.write(`${params.password}\r\n`);
        return;
      }

      if (stage === 'sent_enable' && /Password\s*:\s*$/i.test(recent)) {
        stage = 'sent_enable_pass';
        socket.write(`${params.enablePassword || params.password}\r\n`);
        return;
      }

      if (
        stage === 'sent_enable_pass' &&
        /(Bad password|%Error\s+20208|Access denied)/i.test(recent)
      ) {
        finish(new Error('Senha Enable incorreta na OLT ZTE.'));
        return;
      }

      if (stage === 'sent_pass' || stage === 'sent_enable' || stage === 'sent_enable_pass') {
        if (hasPrivPrompt(recent)) {
          executeBackup().catch((e) => finish(e as Error));
        } else if (hasExecPrompt(recent) && stage === 'sent_pass') {
          stage = 'sent_enable';
          socket.write('enable\r\n');
        }
      }
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      finish(new Error(`Erro Telnet (${params.host}:${params.port}): ${err.message}`));
    });

    socket.connect(params.port, params.host);
  });
}

function runZteForceBackupSsh(params: {
  host: string;
  port: number;
  username: string;
  password: string;
  enablePassword: string;
  ftpHost: string;
  ftpUser: string;
  ftpPassword: string;
  ftpSubdir: string;
  destFileName: string;
}): Promise<{ success: boolean; message: string; output: string }> {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;

    const finish = (err?: Error, res?: { success: boolean; message: string; output: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const timer = setTimeout(() => {
      finish(new Error(`Tempo esgotado ao forçar backup na OLT ZTE via SSH (${params.host}:${params.port}).`));
    }, 85000);

    conn.on('keyboard-interactive', (_n, _i, _l, prompts, done) => {
      done(prompts.map(() => params.password));
    });

    conn.on('ready', () => {
      conn.shell({ term: 'vt100', cols: 160, rows: 40 }, (err, stream) => {
        if (err) {
          finish(new Error(`Falha ao abrir shell SSH ZTE: ${err.message}`));
          return;
        }

        let buffer = '';
        let started = false;
        let sentEnable = false;

        const hasPrivPrompt = (text: string) =>
          /(?:^|\n)[A-Za-z0-9_.-]{2,64}#\s*$/.test(text.slice(-180));
        const hasExecPrompt = (text: string) =>
          /(?:^|\n)[A-Za-z0-9_.-]{2,64}>\s*$/.test(text.slice(-180));

        const executeBackup = async () => {
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
          const waitPrompt = async (fromIdx: number, maxMs: number) => {
            const steps = Math.ceil(maxMs / 500);
            for (let i = 0; i < steps; i++) {
              await sleep(500);
              const delta = buffer.slice(fromIdx);
              if (i >= 1 && hasPrivPrompt(delta)) return delta;
            }
            return buffer.slice(fromIdx);
          };

          stream.write('terminal length 0\n');
          await sleep(300);

          // On ZTE TITAN (C600/C610/C620/C650), `write` can take 40-60s+ and block SSH,
          // and FTP upload uses `copy ftp root: /datadisk0/DATA0/startrun.dat //HOST/path/file@user:pass`
          const isTitan = /TITAN\s+series|C600|C610|C620|C650|C680/i.test(buffer);
          let upOut = '';

          if (isTitan) {
            const titanCmd = `copy ftp root: /datadisk0/DATA0/startrun.dat //${params.ftpHost}/${params.ftpSubdir}/${params.destFileName}@${params.ftpUser}:${params.ftpPassword}`;
            const upStart = buffer.length;
            stream.write(`${titanCmd}\n`);
            upOut = await waitPrompt(upStart, 25000);
          } else {
            const writeStart = buffer.length;
            stream.write('write\n');
            await waitPrompt(writeStart, 20000);

            const cmd1 = `file upload cfg-startup startrun.dat ftp ipaddress ${params.ftpHost} path ${params.ftpSubdir} user ${params.ftpUser} password ${params.ftpPassword}`;
            const up1Start = buffer.length;
            stream.write(`${cmd1}\n`);
            upOut = await waitPrompt(up1Start, 20000);

            if (/(%Error\s+20202|%Error\s+140303|Invalid input|Unrecognized)/i.test(upOut)) {
              const cmd2 = `upload cfg startrun.dat destfilename ${params.destFileName} ftp ipaddress ${params.ftpHost} path ${params.ftpSubdir} user ${params.ftpUser} password ${params.ftpPassword}`;
              const up2Start = buffer.length;
              stream.write(`${cmd2}\n`);
              upOut = await waitPrompt(up2Start, 14000);
            }

            if (/(%Error\s+20202|%Error\s+140303|Invalid input|Unrecognized)/i.test(upOut)) {
              const up3Start = buffer.length;
              stream.write('configure terminal\n');
              await sleep(350);
              stream.write(
                `file-server manual-backup cfg server-index 1 ftp ipaddress ${params.ftpHost} path ${params.ftpSubdir} user ${params.ftpUser} password ${params.ftpPassword}\n`
              );
              await sleep(500);
              stream.write('end\n');
              await sleep(350);
              stream.write('manual-backup cfg\n');
              upOut = await waitPrompt(up3Start, 14000);
            }
          }

          try {
            stream.write('exit\n');
            stream.end();
          } catch {
            // ignore
          }

          const failed = /(%Error|fail|failed|error|cannot|unable|timeout)/i.test(upOut);
          finish(undefined, {
            success: !failed,
            message: failed
              ? `A OLT ZTE reportou erro ao enviar o backup para ${params.ftpHost}. Veja a saída do terminal.`
              : `Comando de backup enviado na OLT ZTE via SSH apontando para ${params.ftpHost}.`,
            output: buffer.trim(),
          });
        };

        stream.on('data', (chunk: Buffer) => {
          buffer += stripAnsi(chunk.toString('utf8'));
          const tail = buffer.slice(-200);

          if (sentEnable && !started && /Password\s*:\s*$/i.test(tail)) {
            stream.write(`${params.enablePassword || params.password}\n`);
            return;
          }

          if (!started && hasPrivPrompt(tail)) {
            started = true;
            executeBackup().catch((e) => finish(e as Error));
            return;
          }

          if (!started && !sentEnable && hasExecPrompt(tail)) {
            sentEnable = true;
            stream.write('enable\n');
          }
        });
      });
    });

    conn.on('error', (err: Error & { code?: string; level?: string }) => {
      finish(formatSshError(err, params.host, params.port));
    });

    conn.connect(
      buildSshConfig({
        host: params.host,
        port: params.port,
        username: params.username,
        password: params.password,
      })
    );
  });
}

export async function forceDeviceBackup(deviceId: number): Promise<ForceBackupResult | null> {
  const device = await db('devices').where({ id: deviceId }).first();
  if (!device) return null;

  const company = await db('companies').where({ id: device.company_id }).first();
  if (!company) return null;

  const brandLower = String(device.brand || '').toLowerCase();
  const vendor: 'mikrotik' | 'huawei' | 'zte' = brandLower.includes('huawei')
    ? 'huawei'
    : brandLower.includes('zte')
      ? 'zte'
      : 'mikrotik';

  const protocol: 'ssh' | 'telnet' = device.access_protocol === 'telnet' ? 'telnet' : 'ssh';
  const password = decryptSecret(device.password_enc);
  const enablePassword = decryptSecret(device.enable_password_enc);
  const port = Number(device.ssh_port || (protocol === 'telnet' ? 23 : 22));
  const primaryHost = String(device.ip_address || '').trim();
  const greTunnelHost =
    Boolean(device.has_gre_vpn) && device.gre_tunnel_ip
      ? String(device.gre_tunnel_ip).split('/')[0].trim()
      : '';

  // Resolve exact FTP host on VPS:
  // 1) Device's own GRE VPS IP
  // 2) Linux kernel routing table (`ip route get <deviceIp>` -> exact `src` tunnel IP, e.g. 172.16.205.4!)
  // 3) Company GRE device fallback
  // 4) VPS public IP
  let ftpHost = env.pureFtp.serverHost;
  if (Boolean(device.has_gre_vpn) && device.gre_vps_tunnel_ip) {
    ftpHost = String(device.gre_vps_tunnel_ip).split('/')[0].trim();
  } else {
    const kernelSrc = await resolveVpsSourceIpForHost(primaryHost);
    if (kernelSrc) {
      ftpHost = kernelSrc;
    } else if (isPrivateIp(primaryHost)) {
      const companyGreDevice = await db('devices')
        .where({ company_id: company.id, has_gre_vpn: true })
        .whereNotNull('gre_vps_tunnel_ip')
        .andWhere('gre_vps_tunnel_ip', '!=', '')
        .first();
      if (companyGreDevice?.gre_vps_tunnel_ip) {
        ftpHost = String(companyGreDevice.gre_vps_tunnel_ip).split('/')[0].trim();
      }
    }
  }

  const ftpUser =
    device.ftp_username_override || company.ftp_username || `bkp_${company.slug}`;
  const ftpPassword =
    decryptSecret(device.ftp_password_override_enc) ||
    decryptSecret(company.ftp_password_enc) ||
    '';

  const zteSubdir = sanitizeZteFolderName(device.name);
  if (vendor === 'zte') {
    try {
      const baseDir = resolveCompanyBackupDir(company);
      const subDir = path.join(baseDir, zteSubdir);
      if (!fs.existsSync(subDir)) {
        fs.mkdirSync(subDir, { recursive: true });
      }
      try {
        fs.chownSync(
          subDir,
          Number(env.pureFtp.defaultUid) || 2001,
          Number(env.pureFtp.defaultGid) || 2001
        );
      } catch {
        // ignore on non-root dev
      }
    } catch {
      // ignore
    }
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  const safeIp = primaryHost.replace(/[^a-zA-Z0-9]/g, '-');
  const destFileName = `${zteSubdir}_${safeIp}_${dateStamp}_startrun.dat`;

  const executeOnHost = (targetHost: string) => {
    if (vendor === 'zte') {
      const zteArgs = {
        host: targetHost,
        port,
        username: String(device.username),
        password,
        enablePassword,
        ftpHost,
        ftpUser,
        ftpPassword,
        ftpSubdir: zteSubdir,
        destFileName,
      };
      return protocol === 'telnet'
        ? runZteForceBackupTelnet(zteArgs)
        : runZteForceBackupSsh(zteArgs);
    }
    if (vendor === 'huawei') {
      return runHuaweiForceBackup({
        host: targetHost,
        port,
        username: String(device.username),
        password,
      });
    }
    return runMikrotikForceBackup({
      host: targetHost,
      port,
      username: String(device.username),
      password,
    });
  };

  let usedHost = primaryHost;
  let execResult: { success: boolean; message: string; output: string };
  try {
    execResult = await executeOnHost(primaryHost);
  } catch (primaryErr) {
    const msg = (primaryErr as Error).message || '';
    const isNetErr =
      msg.includes('Tempo esgotado') ||
      msg.includes('inacessível') ||
      msg.includes('Timeout');
    if (isNetErr && greTunnelHost && greTunnelHost !== primaryHost) {
      usedHost = greTunnelHost;
      execResult = await executeOnHost(greTunnelHost);
    } else {
      throw primaryErr;
    }
  }

  // Brief pause then scan Pure-FTPd folder so the UI immediately sees the newly uploaded backup!
  await new Promise((r) => setTimeout(r, 1500));
  await scanBackups(company.id);

  const refreshed = await db('devices').where({ id: deviceId }).first();
  const backupDetected = Boolean(refreshed?.last_backup_at);

  return {
    success: execResult.success && (backupDetected || vendor === 'huawei'),
    vendor,
    protocol,
    targetHost: usedHost,
    message: backupDetected
      ? `Backup concluído e arquivo detectado no Pure-FTPd (${refreshed.last_backup_file})!`
      : execResult.success
        ? `${execResult.message} Aguardando arquivo chegar na pasta FTP (verifique a saída do terminal abaixo).`
        : execResult.message,
    output: execResult.output,
    backupDetected,
    lastBackupAt: refreshed?.last_backup_at || null,
    lastBackupFile: refreshed?.last_backup_file || null,
  };
}
