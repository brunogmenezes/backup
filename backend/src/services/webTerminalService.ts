import http from 'http';
import net from 'net';
import { WebSocketServer, WebSocket } from 'ws';
import { Client, ClientChannel, ConnectConfig } from 'ssh2';
import { db } from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { decryptSecret } from '../utils/crypto';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;
const OPT_ECHO = 1;
const OPT_SGA = 3;
const OPT_NAWS = 31;

interface ClientAuthMsg {
  type: 'auth';
  token: string;
  deviceId: number;
  cols?: number;
  rows?: number;
}

interface ClientInputMsg {
  type: 'input';
  data: string;
}

interface ClientResizeMsg {
  type: 'resize';
  cols: number;
  rows: number;
}

interface ClientEnableMsg {
  type: 'enable';
}

type ClientMessage = ClientAuthMsg | ClientInputMsg | ClientResizeMsg | ClientEnableMsg;

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket
    }
  }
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
    readyTimeout: 12000,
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

function buildNawsPacket(cols: number, rows: number): Buffer {
  const c = Math.max(40, Math.min(300, Math.floor(cols || 120)));
  const r = Math.max(12, Math.min(120, Math.floor(rows || 34)));
  const bytes: number[] = [IAC, SB, OPT_NAWS];
  const pushByte = (b: number) => {
    bytes.push(b);
    if (b === IAC) bytes.push(IAC);
  };
  pushByte((c >> 8) & 0xff);
  pushByte(c & 0xff);
  pushByte((r >> 8) & 0xff);
  pushByte(r & 0xff);
  bytes.push(IAC, SE);
  return Buffer.from(bytes);
}

function processTelnetStreamChunk(
  socket: net.Socket,
  chunk: Buffer,
  size: { cols: number; rows: number }
): { text: string; nawsAccepted: boolean } {
  const outBytes: number[] = [];
  const replyBytes: number[] = [];
  let nawsAccepted = false;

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
        if (cmd === DO) {
          if (opt === OPT_NAWS) {
            replyBytes.push(IAC, WILL, OPT_NAWS);
            nawsAccepted = true;
          } else if (opt === OPT_SGA) {
            replyBytes.push(IAC, WILL, OPT_SGA);
          } else {
            replyBytes.push(IAC, WONT, opt);
          }
        } else if (cmd === WILL) {
          if (opt === OPT_SGA || opt === OPT_ECHO) {
            replyBytes.push(IAC, DO, opt);
          } else {
            replyBytes.push(IAC, DONT, opt);
          }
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
      // ignore
    }
  }
  if (nawsAccepted && !socket.destroyed) {
    try {
      socket.write(buildNawsPacket(size.cols, size.rows));
    } catch {
      // ignore
    }
  }

  return { text: Buffer.from(outBytes).toString('utf8'), nawsAccepted };
}

export function attachWebTerminalServer(server: http.Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url || '').split('?')[0];
    if (urlPath !== '/ws/terminal') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  // Periodic WS ping to keep Nginx proxy alive during idle terminal sessions
  const pingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.ping();
        } catch {
          // ignore
        }
      }
    }
  }, 25000);

  wss.on('close', () => clearInterval(pingInterval));

  wss.on('connection', (ws: WebSocket) => {
    let authenticated = false;
    let sshConn: Client | null = null;
    let sshStream: ClientChannel | null = null;
    let telnetSocket: net.Socket | null = null;
    let nawsEnabled = false;
    let savedEnablePassword = '';
    const termSize = { cols: 120, rows: 34 };

    const cleanup = () => {
      if (sshStream) {
        try {
          sshStream.end();
        } catch {
          // ignore
        }
        sshStream = null;
      }
      if (sshConn) {
        try {
          sshConn.end();
        } catch {
          // ignore
        }
        sshConn = null;
      }
      if (telnetSocket) {
        try {
          telnetSocket.destroy();
        } catch {
          // ignore
        }
        telnetSocket = null;
      }
    };

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        safeSend(ws, { type: 'error', message: 'Tempo esgotado aguardando autenticação.' });
        ws.close();
      }
    }, 10000);

    const startSshSession = (params: {
      primaryHost: string;
      fallbackHost: string;
      port: number;
      username: string;
      password: string;
      deviceName: string;
    }) => {
      const connectTo = (host: string, allowFallback: boolean) => {
        safeSend(ws, {
          type: 'status',
          status: 'connecting',
          protocol: 'ssh',
          targetHost: host,
          port: params.port,
          message: `Conectando via SSH em ${host}:${params.port}...`,
        });

        const conn = new Client();
        sshConn = conn;
        let opened = false;

        conn.on('keyboard-interactive', (_n, _i, _l, prompts, finishAuth) => {
          finishAuth(prompts.map(() => params.password));
        });

        conn.on('ready', () => {
          opened = true;
          conn.shell(
            {
              term: 'xterm-256color',
              cols: termSize.cols,
              rows: termSize.rows,
            },
            (err, stream) => {
              if (err) {
                safeSend(ws, {
                  type: 'error',
                  message: `Falha ao abrir shell SSH: ${err.message}`,
                });
                cleanup();
                return;
              }
              sshStream = stream;
              safeSend(ws, {
                type: 'status',
                status: 'connected',
                protocol: 'ssh',
                targetHost: host,
                port: params.port,
                message: `Conectado via SSH em ${params.deviceName} (${host}:${params.port})`,
              });

              stream.on('data', (chunk: Buffer) => {
                safeSend(ws, { type: 'data', data: chunk.toString('utf8') });
              });

              stream.stderr.on('data', (chunk: Buffer) => {
                safeSend(ws, { type: 'data', data: chunk.toString('utf8') });
              });

              stream.on('close', () => {
                safeSend(ws, {
                  type: 'status',
                  status: 'disconnected',
                  protocol: 'ssh',
                  targetHost: host,
                  port: params.port,
                  message: 'Sessão SSH encerrada pelo equipamento.',
                });
                cleanup();
              });
            }
          );
        });

        conn.on('error', (err: Error & { code?: string; level?: string }) => {
          const isNetErr =
            !opened &&
            (err.code === 'ETIMEDOUT' ||
              err.code === 'EHOSTUNREACH' ||
              err.code === 'ENETUNREACH' ||
              /Timed out/i.test(err.message));

          if (allowFallback && isNetErr && params.fallbackHost && params.fallbackHost !== host) {
            try {
              conn.end();
            } catch {
              // ignore
            }
            safeSend(ws, {
              type: 'data',
              data: `\r\n\x1b[33m[NetSolutions] IP principal indisponível, tentando via túnel GRE (${params.fallbackHost})...\x1b[0m\r\n`,
            });
            connectTo(params.fallbackHost, false);
            return;
          }

          let friendly = `Erro SSH (${host}:${params.port}): ${err.message}`;
          if (err.level === 'client-authentication') {
            friendly = 'Falha de autenticação SSH: usuário ou senha incorretos.';
          } else if (err.code === 'ECONNREFUSED') {
            friendly = `Conexão SSH recusada em ${host}:${params.port}.`;
          }
          safeSend(ws, { type: 'error', message: friendly });
          cleanup();
        });

        conn.on('close', () => {
          if (opened && sshConn === conn) {
            safeSend(ws, {
              type: 'status',
              status: 'disconnected',
              protocol: 'ssh',
              targetHost: host,
              port: params.port,
              message: 'Conexão SSH encerrada.',
            });
            sshConn = null;
            sshStream = null;
          }
        });

        conn.connect(
          buildSshConfig({
            host,
            port: params.port,
            username: params.username,
            password: params.password,
          })
        );
      };

      connectTo(params.primaryHost, true);
    };

    const startTelnetSession = (params: {
      primaryHost: string;
      fallbackHost: string;
      port: number;
      username: string;
      password: string;
      enablePassword: string;
      deviceName: string;
    }) => {
      const connectTo = (host: string, allowFallback: boolean) => {
        safeSend(ws, {
          type: 'status',
          status: 'connecting',
          protocol: 'telnet',
          targetHost: host,
          port: params.port,
          message: `Conectando via Telnet em ${host}:${params.port}...`,
        });

        const sock = new net.Socket();
        telnetSocket = sock;
        let connected = false;
        let autoStage: 'init' | 'sent_user' | 'sent_pass' | 'sent_enable' | 'done' = 'init';
        let recentBuf = '';

        sock.setTimeout(12000);

        sock.on('connect', () => {
          connected = true;
          sock.setTimeout(0); // interactive session — no idle socket timeout
          safeSend(ws, {
            type: 'status',
            status: 'connected',
            protocol: 'telnet',
            targetHost: host,
            port: params.port,
            message: `Conectado via Telnet em ${params.deviceName} (${host}:${params.port})`,
          });
        });

        sock.on('timeout', () => {
          if (!connected) {
            sock.destroy(new Error('ETIMEDOUT'));
          }
        });

        sock.on('data', (chunk: Buffer) => {
          const { text, nawsAccepted } = processTelnetStreamChunk(sock, chunk, termSize);
          if (nawsAccepted) nawsEnabled = true;
          if (!text) return;

          safeSend(ws, { type: 'data', data: text });

          // Automatic login assist for Telnet devices (ZTE ZXAN, VSOL, Cisco, etc.)
          if (autoStage !== 'done') {
            recentBuf = (recentBuf + text).slice(-500);
            const cleanRecent = recentBuf
              .replace(/^\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}\s+[^\r\n]*$/gm, '')
              .replace(/^\s*value\s+\d+\s*$/gm, '');

            if (autoStage === 'init' && /(Username|Login)\s*:\s*$/im.test(cleanRecent)) {
              autoStage = 'sent_user';
              sock.write(`${params.username}\r\n`);
              return;
            }
            if (autoStage === 'sent_user' && /Password\s*:\s*$/im.test(cleanRecent)) {
              autoStage = 'sent_pass';
              sock.write(`${params.password}\r\n`);
              return;
            }
            if (autoStage === 'sent_pass') {
              if (/(?:^|\n)[A-Za-z0-9_.-]{2,64}#\s*$/.test(cleanRecent)) {
                autoStage = 'done';
                return;
              }
              if (/(?:^|\n)[A-Za-z0-9_.-]{2,64}>\s*$/.test(cleanRecent)) {
                if (params.enablePassword) {
                  autoStage = 'sent_enable';
                  sock.write('enable\r\n');
                } else {
                  autoStage = 'done';
                }
                return;
              }
              if (/(Bad password|Bad UserName|Login Failed|Login incorrect|Authentication failed|%Error\s+20208)/i.test(cleanRecent)) {
                autoStage = 'done';
                return;
              }
            }
            if (autoStage === 'sent_enable' && /Password\s*:\s*$/im.test(cleanRecent)) {
              autoStage = 'done';
              sock.write(`${params.enablePassword}\r\n`);
            }
          }
        });

        sock.on('error', (err: NodeJS.ErrnoException) => {
          const isNetErr =
            !connected &&
            (err.code === 'ETIMEDOUT' ||
              err.code === 'EHOSTUNREACH' ||
              err.code === 'ENETUNREACH' ||
              err.message === 'ETIMEDOUT');

          if (allowFallback && isNetErr && params.fallbackHost && params.fallbackHost !== host) {
            try {
              sock.destroy();
            } catch {
              // ignore
            }
            safeSend(ws, {
              type: 'data',
              data: `\r\n\x1b[33m[NetSolutions] IP principal indisponível, tentando via túnel GRE (${params.fallbackHost})...\x1b[0m\r\n`,
            });
            connectTo(params.fallbackHost, false);
            return;
          }

          let friendly = `Erro Telnet (${host}:${params.port}): ${err.message}`;
          if (err.code === 'ECONNREFUSED') {
            friendly = `Conexão Telnet recusada em ${host}:${params.port}.`;
          } else if (err.message === 'ETIMEDOUT' || err.code === 'ETIMEDOUT') {
            friendly = `Tempo esgotado ao conectar via Telnet em ${host}:${params.port}.`;
          }
          safeSend(ws, { type: 'error', message: friendly });
          cleanup();
        });

        sock.on('close', () => {
          if (connected && telnetSocket === sock) {
            safeSend(ws, {
              type: 'status',
              status: 'disconnected',
              protocol: 'telnet',
              targetHost: host,
              port: params.port,
              message: 'Sessão Telnet encerrada pelo equipamento.',
            });
            telnetSocket = null;
          }
        });

        sock.connect(params.port, host);
      };

      connectTo(params.primaryHost, true);
    };

    ws.on('message', async (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString('utf8')) as ClientMessage;
      } catch {
        return;
      }

      if (!authenticated) {
        if (msg.type === 'resize' && msg.cols && msg.rows) {
          termSize.cols = Math.max(40, Math.min(300, Math.floor(msg.cols)));
          termSize.rows = Math.max(12, Math.min(120, Math.floor(msg.rows)));
          return;
        }
        if (msg.type !== 'auth' || !msg.token || !msg.deviceId) {
          safeSend(ws, { type: 'error', message: 'Autenticação necessária.' });
          ws.close();
          return;
        }

        try {
          const decoded = verifyToken(msg.token);
          if (decoded.purpose !== 'session') {
            throw new Error('2FA pendente');
          }
        } catch {
          safeSend(ws, { type: 'error', message: 'Sessão expirada ou token inválido.' });
          ws.close();
          return;
        }

        const device = await db('devices').where({ id: Number(msg.deviceId) }).first();
        if (!device) {
          safeSend(ws, { type: 'error', message: 'Dispositivo não encontrado.' });
          ws.close();
          return;
        }

        authenticated = true;
        clearTimeout(authTimer);

        if (msg.cols) termSize.cols = Math.max(40, Math.min(300, Math.floor(msg.cols)));
        if (msg.rows) termSize.rows = Math.max(12, Math.min(120, Math.floor(msg.rows)));

        const protocol = device.access_protocol === 'telnet' ? 'telnet' : 'ssh';
        const port = Number(device.ssh_port || (protocol === 'telnet' ? 23 : 22));
        const primaryHost = String(device.ip_address || '').trim();
        const fallbackHost =
          Boolean(device.has_gre_vpn) && device.gre_tunnel_ip
            ? String(device.gre_tunnel_ip).split('/')[0].trim()
            : '';
        const username = String(device.username || '').trim();
        const password = decryptSecret(device.password_enc);
        savedEnablePassword = decryptSecret(device.enable_password_enc);

        if (protocol === 'telnet') {
          startTelnetSession({
            primaryHost,
            fallbackHost,
            port,
            username,
            password,
            enablePassword: savedEnablePassword,
            deviceName: String(device.name),
          });
        } else {
          startSshSession({
            primaryHost,
            fallbackHost,
            port,
            username,
            password,
            deviceName: String(device.name),
          });
        }
        return;
      }

      if (msg.type === 'input' && typeof msg.data === 'string') {
        if (sshStream) {
          sshStream.write(msg.data);
        } else if (telnetSocket && !telnetSocket.destroyed) {
          // Normalize Enter (\r -> \r\n) and DEL (\x7f -> \x08) for Telnet CLIs
          const normalized = msg.data.replace(/\r(?!\n)/g, '\r\n').replace(/\x7f/g, '\x08');
          telnetSocket.write(normalized);
        }
        return;
      }

      if (msg.type === 'resize' && msg.cols && msg.rows) {
        termSize.cols = Math.max(40, Math.min(300, Math.floor(msg.cols)));
        termSize.rows = Math.max(12, Math.min(120, Math.floor(msg.rows)));
        if (sshStream) {
          try {
            sshStream.setWindow(termSize.rows, termSize.cols, 0, 0);
          } catch {
            // ignore
          }
        } else if (telnetSocket && !telnetSocket.destroyed && nawsEnabled) {
          try {
            telnetSocket.write(buildNawsPacket(termSize.cols, termSize.rows));
          } catch {
            // ignore
          }
        }
        return;
      }

      if (msg.type === 'enable') {
        if (telnetSocket && !telnetSocket.destroyed) {
          telnetSocket.write('enable\r\n');
          if (savedEnablePassword) {
            setTimeout(() => {
              if (telnetSocket && !telnetSocket.destroyed) {
                telnetSocket.write(`${savedEnablePassword}\r\n`);
              }
            }, 350);
          }
        } else if (sshStream) {
          sshStream.write('enable\n');
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      cleanup();
    });

    ws.on('error', () => {
      clearTimeout(authTimer);
      cleanup();
    });
  });
}
