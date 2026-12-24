import { Client, ConnectConfig } from 'ssh2';

export interface SshDeployParams {
  host: string;
  port: number;
  username: string;
  password: string;
  enablePassword?: string;
  vendor: 'mikrotik' | 'huawei' | 'zte' | 'vsol';
  script: string;
}

export interface SshDeployResult {
  success: boolean;
  vendor: 'mikrotik' | 'huawei' | 'zte' | 'vsol';
  targetHost: string;
  message: string;
  output: string;
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').replace(/\r/g, '');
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

function formatError(err: Error & { code?: string; level?: string }, host: string, port: number): Error {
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

function execOnce(conn: Client, command: string, timeoutMs = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => {
      reject(new Error('Tempo esgotado aguardando execução do comando no equipamento.'));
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

function uploadViaSftp(conn: Client, remoteName: string, content: string): Promise<void> {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) {
        reject(err);
        return;
      }
      const writeStream = sftp.createWriteStream(remoteName);
      writeStream.on('error', (wErr: Error) => {
        try {
          sftp.end();
        } catch {
          // ignore
        }
        reject(wErr);
      });
      writeStream.on('close', () => {
        try {
          sftp.end();
        } catch {
          // ignore
        }
        resolve();
      });
      writeStream.end(Buffer.from(content, 'utf8'));
    });
  });
}

async function deployToMikrotik(conn: Client, params: SshDeployParams): Promise<SshDeployResult> {
  const tempFile = `netsolutions-preconfig-${Date.now()}.rsc`;

  // 1. Upload .rsc script cleanly via SFTP (handles multiline { ... } blocks reliably on ROS v6 & v7)
  await uploadViaSftp(conn, tempFile, params.script);

  let importOutput = '';
  try {
    // 2. Execute /import on the MikroTik
    importOutput = await execOnce(conn, `/import file-name=${tempFile}`, 20000);
  } finally {
    // 3. Always remove temporary .rsc file so credentials are not left in RouterOS /file
    try {
      await execOnce(conn, `/file remove [find name="${tempFile}"]`, 5000);
    } catch {
      // ignore cleanup errors if SSH port changed during hardening
    }
  }

  const lower = importOutput.toLowerCase();
  const hasError =
    lower.includes('syntax error') ||
    lower.includes('expected end of command') ||
    lower.includes('bad command name') ||
    lower.includes('failure:') ||
    lower.includes('interrupted');

  return {
    success: !hasError,
    vendor: 'mikrotik',
    targetHost: params.host,
    message: hasError
      ? 'Script enviado, mas o MikroTik reportou um aviso/erro durante o /import. Confira a saída abaixo.'
      : 'Pré-configuração enviada e aplicada com sucesso no MikroTik!',
    output: importOutput || 'Script importado com sucesso.',
  };
}

function parseHuaweiCommands(script: string): string[] {
  return script
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

function deployToHuawei(conn: Client, params: SshDeployParams): Promise<SshDeployResult> {
  const commands = parseHuaweiCommands(params.script);
  if (commands.length === 0) {
    return Promise.reject(new Error('Nenhum comando válido encontrado no script Huawei.'));
  }

  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;
    let answeredInitialPwd = false;
    let startedCommands = false;

    const finish = (err?: Error, res?: SshDeployResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(globalTimer);
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const globalTimer = setTimeout(() => {
      finish(
        new Error(
          'Tempo esgotado durante a aplicação dos comandos no Huawei VRP.'
        )
      );
    }, 30000);

    conn.shell({ term: 'vt100', cols: 160, rows: 40 }, (err, stream) => {
      if (err) {
        finish(new Error(`Falha ao abrir shell Huawei VRP: ${err.message}`));
        return;
      }

      const sendCommandsSequentially = async () => {
        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        stream.write('screen-length 0 temporary\n');
        await sleep(350);

        for (const cmd of commands) {
          stream.write(`${cmd}\n`);
          // `commit` and `save` take slightly longer on NE40/NE8000
          const isSlowCmd = /^(commit|save)$/i.test(cmd);
          await sleep(isSlowCmd ? 1200 : 350);

          // Handle `save` confirmation prompt: "Are you sure to continue?[Y/N]:"
          if (/\[Y\/N\]\s*:?\s*$/i.test(buffer.slice(-80))) {
            stream.write('y\n');
            // Wait up to 6s for NE40/NE8000 to finish writing configuration to flash
            for (let attempt = 0; attempt < 12; attempt++) {
              await sleep(500);
              if (/<[A-Za-z0-9_.-]{2,64}>\s*$/m.test(buffer.slice(-120))) {
                break;
              }
            }
          }
        }

        await sleep(400);
        try {
          stream.write('quit\n');
          stream.end();
        } catch {
          // ignore
        }

        const hasError = /Error:\s+/i.test(buffer);
        finish(undefined, {
          success: !hasError,
          vendor: 'huawei',
          targetHost: params.host,
          message: hasError
            ? 'Comandos enviados ao Huawei VRP, mas houve erro em alguma linha. Confira a saída abaixo.'
            : 'Pré-configuração enviada e aplicada com sucesso no Huawei VRP!',
          output: buffer.trim(),
        });
      };

      stream.on('data', (chunk: Buffer) => {
        const text = stripAnsi(chunk.toString('utf8'));
        buffer += text;

        // Handle initial default password warning prompt
        if (!answeredInitialPwd && !startedCommands && /Change now\?\s*\[Y\/N\]\s*:?/i.test(buffer)) {
          answeredInitialPwd = true;
          stream.write('n\n');
          return;
        }

        // Wait until first <HOSTNAME> prompt before sending commands
        if (!startedCommands && /<[A-Za-z0-9_.-]{2,64}>\s*$/m.test(buffer.slice(-160))) {
          startedCommands = true;
          sendCommandsSequentially().catch((e) => finish(e as Error));
        }
      });

      stream.on('close', () => {
        if (!settled && startedCommands) {
          const hasError = /Error:\s+/i.test(buffer);
          finish(undefined, {
            success: !hasError,
            vendor: 'huawei',
            targetHost: params.host,
            message: hasError
              ? 'Sessão encerrada com erro em alguma linha. Confira a saída.'
              : 'Pré-configuração enviada e aplicada no Huawei VRP!',
            output: buffer.trim(),
          });
        }
      });
    });
  });
}

function deployToZteSsh(conn: Client, params: SshDeployParams): Promise<SshDeployResult> {
  const commands = params.script
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('!'));

  if (commands.length === 0) {
    return Promise.reject(new Error('Nenhum comando válido encontrado no script ZTE.'));
  }

  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;
    let startedCommands = false;
    let sentEnable = false;

    const finish = (err?: Error, res?: SshDeployResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(globalTimer);
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const globalTimer = setTimeout(() => {
      finish(new Error('Tempo esgotado durante a aplicação dos comandos na OLT ZTE via SSH.'));
    }, 65000);

    conn.shell({ term: 'vt100', cols: 160, rows: 40 }, (err, stream) => {
      if (err) {
        finish(new Error(`Falha ao abrir shell SSH ZTE: ${err.message}`));
        return;
      }

      const runCommands = async () => {
        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        stream.write('terminal length 0\n');
        await sleep(300);

        for (const cmd of commands) {
          const beforeLen = buffer.length;
          stream.write(`${cmd}\n`);
          const isSlow = /^(write|save|upload|commit)/i.test(cmd);
          if (isSlow) {
            for (let attempt = 0; attempt < 70; attempt++) {
              await sleep(500);
              const delta = buffer.slice(beforeLen);
              if (/\[Y\/N\]\s*:?\s*$/i.test(delta.slice(-80))) {
                stream.write('y\n');
                continue;
              }
              if (attempt >= 2 && /(?:^|\n)[A-Za-z0-9_.-]{2,64}#\s*$/.test(delta.slice(-160))) {
                break;
              }
            }
          } else {
            await sleep(450);
          }
        }

        await sleep(350);
        try {
          stream.write('exit\n');
          stream.end();
        } catch {
          // ignore
        }

        const hasError = /(%Error|% There is no matched command|Invalid input|Unrecognized command|Error:\s+)/i.test(
          buffer
        );
        const label = params.vendor === 'vsol' ? 'OLT VSOL' : 'OLT ZTE';
        finish(undefined, {
          success: !hasError,
          vendor: params.vendor,
          targetHost: params.host,
          message: hasError
            ? `Comandos enviados à ${label} via SSH, mas houve erro em alguma linha. Confira a saída.`
            : `Pré-configuração enviada e aplicada com sucesso na ${label} via SSH!`,
          output: buffer.trim(),
        });
      };

      stream.on('data', (chunk: Buffer) => {
        buffer += stripAnsi(chunk.toString('utf8'));
        const tail = buffer.slice(-200);

        if (sentEnable && !startedCommands && /Password\s*:\s*$/i.test(tail)) {
          stream.write(`${params.enablePassword || params.password}\n`);
          return;
        }

        if (!startedCommands && /(?:^|\n)[A-Za-z0-9_.-]{2,64}#\s*$/.test(tail)) {
          startedCommands = true;
          runCommands().catch((e) => finish(e as Error));
          return;
        }

        if (!startedCommands && !sentEnable && /(?:^|\n)[A-Za-z0-9_.-]{2,64}>\s*$/.test(tail)) {
          sentEnable = true;
          stream.write('enable\n');
        }
      });

      stream.on('close', () => {
        if (!settled && startedCommands) {
          const hasError = /(%Error|% There is no matched command|Invalid input|Unrecognized command|Error:\s+)/i.test(
            buffer
          );
          const label = params.vendor === 'vsol' ? 'OLT VSOL' : 'OLT ZTE';
          finish(undefined, {
            success: !hasError,
            vendor: params.vendor,
            targetHost: params.host,
            message: hasError
              ? 'Sessão encerrada com erro em alguma linha.'
              : `Pré-configuração aplicada na ${label} via SSH!`,
            output: buffer.trim(),
          });
        }
      });
    });
  });
}

export async function deployPreConfigViaSsh(
  params: SshDeployParams
): Promise<SshDeployResult> {
  const host = params.host.trim();
  const port = Number(params.port) || 22;
  const username = params.username.trim();
  const password = params.password;

  if (!host) throw new Error('Endereço IP do dispositivo não informado.');
  if (!username || !password) {
    throw new Error('Usuário ou senha SSH do dispositivo não cadastrados.');
  }
  if (!params.script || !params.script.trim()) {
    throw new Error('Script vazio — nada para enviar.');
  }

  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;

    const finish = (err?: Error, res?: SshDeployResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(globalTimer);
      try {
        conn.end();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (res) resolve(res);
    };

    const globalTimer = setTimeout(() => {
      finish(
        new Error(`Tempo esgotado ao aplicar pré-configuração em ${host}:${port}.`)
      );
    }, 35000);

    conn.on(
      'keyboard-interactive',
      (_name, _instructions, _lang, prompts, finishAuth) => {
        finishAuth(prompts.map(() => password));
      }
    );

    conn.on('ready', async () => {
      try {
        const res =
          params.vendor === 'huawei'
            ? await deployToHuawei(conn, params)
            : params.vendor === 'zte' || params.vendor === 'vsol'
              ? await deployToZteSsh(conn, params)
              : await deployToMikrotik(conn, params);
        finish(undefined, res);
      } catch (err) {
        finish(err as Error);
      }
    });

    conn.on('error', (err: Error & { code?: string; level?: string }) => {
      finish(formatError(err, host, port));
    });

    conn.connect(buildSshConfig({ host, port, username, password }));
  });
}
