import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mysql, { Pool, RowDataPacket } from 'mysql2/promise';
import { env } from '../config/env';
import { db } from '../db/connection';

let pureFtpPool: Pool | null = null;

function sanitizeIdentifier(name: string): string {
  if (!/^[a-zA-Z0-9_]+$/.test(name)) {
    throw new Error(`Identificador SQL inválido na configuração Pure-FTPd: ${name}`);
  }
  return `\`${name}\``;
}

function hashPureFtpPassword(plainPassword: string): string {
  switch (env.pureFtp.crypt) {
    case 'sha256':
      return crypto.createHash('sha256').update(plainPassword).digest('hex');
    case 'cleartext':
      return plainPassword;
    case 'md5':
    default:
      return crypto.createHash('md5').update(plainPassword).digest('hex');
  }
}

function getPool(): Pool {
  if (!pureFtpPool) {
    pureFtpPool = mysql.createPool({
      host: env.pureFtp.dbHost,
      port: env.pureFtp.dbPort,
      user: env.pureFtp.dbUser,
      password: env.pureFtp.dbPassword,
      database: env.pureFtp.dbName,
      waitForConnections: true,
      connectionLimit: 5,
      connectTimeout: 5000,
    });
  }
  return pureFtpPool;
}

export interface PureFtpUserRecord {
  username: string;
  status: string;
  uid: string;
  gid: string;
  directory: string;
  comment?: string;
  cleartextPassword?: string;
  source: 'mysql' | 'local';
}

export function getPureFtpConfigSummary() {
  return {
    enabled: env.pureFtp.enabled,
    mode: env.pureFtp.enabled ? 'mysql' : 'local',
    serverHost: env.pureFtp.serverHost,
    serverPort: env.pureFtp.serverPort,
    table: env.pureFtp.table,
    crypt: env.pureFtp.crypt,
    baseDir: env.pureFtp.baseDir,
    backupStoragePath: env.backup.storagePath,
  };
}

function tryChownPureFtpDir(dirPath: string): void {
  if (!env.pureFtp.enabled) return;
  try {
    const uid = Number(env.pureFtp.defaultUid);
    const gid = Number(env.pureFtp.defaultGid);
    if (!Number.isNaN(uid) && !Number.isNaN(gid)) {
      fs.chownSync(dirPath, uid, gid);
    }
  } catch {
    // ignore if running without root/chown capability
  }
}

export function ensureLocalBackupDir(folderName: string): string {
  const safeSlug = folderName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fullPath = path.resolve(env.backup.storagePath, safeSlug);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
  }
  tryChownPureFtpDir(fullPath);
  return fullPath;
}

export async function testPureFtpConnection(): Promise<{
  ok: boolean;
  mode: 'mysql' | 'local';
  message: string;
  userCount?: number;
}> {
  if (!env.pureFtp.enabled) {
    const countRow = await db('ftp_accounts_local')
      .count<{ count: number | string }>('id as count')
      .first();
    return {
      ok: true,
      mode: 'local',
      message:
        'Modo local ativo (PUREFTP_ENABLED=false). Contas FTP são simuladas localmente e sincronizáveis ao ativar o MySQL na VPS.',
      userCount: Number(countRow?.count ?? 0),
    };
  }

  try {
    const pool = getPool();
    const table = sanitizeIdentifier(env.pureFtp.table);
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM ${table}`
    );
    return {
      ok: true,
      mode: 'mysql',
      message: `Conectado ao Pure-FTPd MySQL (${env.pureFtp.dbHost}/${env.pureFtp.dbName}.${env.pureFtp.table}).`,
      userCount: Number(rows[0]?.total ?? 0),
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'mysql',
      message: `Falha ao conectar no MySQL do Pure-FTPd: ${(err as Error).message}`,
    };
  }
}

export async function listPureFtpUsers(): Promise<PureFtpUserRecord[]> {
  if (!env.pureFtp.enabled) {
    const rows = await db('ftp_accounts_local').orderBy('username', 'asc');
    return rows.map((r) => ({
      username: r.username,
      status: String(r.status),
      uid: String(r.uid),
      gid: String(r.gid),
      directory: r.directory,
      source: 'local',
    }));
  }

  const pool = getPool();
  const table = sanitizeIdentifier(env.pureFtp.table);
  const cUser = sanitizeIdentifier(env.pureFtp.colUser);
  const cStatus = sanitizeIdentifier(env.pureFtp.colStatus);
  const cUid = sanitizeIdentifier(env.pureFtp.colUid);
  const cGid = sanitizeIdentifier(env.pureFtp.colGid);
  const cDir = sanitizeIdentifier(env.pureFtp.colDir);
  const cComment = sanitizeIdentifier(env.pureFtp.colComment);
  const cPass = sanitizeIdentifier(env.pureFtp.colPassword);
  const includePass = env.pureFtp.crypt === 'cleartext';

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${cUser} AS username, ${cStatus} AS status, ${cUid} AS uid, ${cGid} AS gid, ${cDir} AS directory, ${cComment} AS comment${includePass ? `, ${cPass} AS password` : ''} FROM ${table} ORDER BY ${cUser} ASC`
  );

  return rows.map((r) => ({
    username: String(r.username),
    status: String(r.status),
    uid: String(r.uid),
    gid: String(r.gid),
    directory: String(r.directory),
    comment: r.comment ? String(r.comment) : '',
    ...(includePass && r.password ? { cleartextPassword: String(r.password) } : {}),
    source: 'mysql',
  }));
}

export async function upsertPureFtpUser(params: {
  username: string;
  password?: string;
  directory: string;
  status?: '1' | '0';
  comment?: string;
  slugForLocalDir?: string;
}): Promise<{ syncedToMysql: boolean; directory: string }> {
  const username = params.username.trim();
  if (username.length > 16) {
    throw new Error(
      'Usuário FTP deve ter no máximo 16 caracteres (limite da coluna User em pureftpd.ftpd).'
    );
  }
  const status = params.status ?? '1';
  const directory = params.directory.trim().slice(0, 128);
  const comment = (params.comment || '').trim().slice(0, 250);

  // Always ensure local backup folder exists when possible
  if (params.slugForLocalDir) {
    try {
      ensureLocalBackupDir(params.slugForLocalDir);
    } catch {
      // ignore if read-only
    }
  }

  // Always keep local mirror up to date
  const existingLocal = await db('ftp_accounts_local').where({ username }).first();
  if (existingLocal) {
    const updateData: Record<string, unknown> = {
      directory,
      status,
      updated_at: db.fn.now(),
    };
    if (params.password) {
      updateData.password_hash = hashPureFtpPassword(params.password);
    }
    await db('ftp_accounts_local').where({ username }).update(updateData);
  } else {
    await db('ftp_accounts_local').insert({
      username,
      password_hash: hashPureFtpPassword(params.password || ''),
      directory,
      status,
      uid: Number(env.pureFtp.defaultUid) || 2001,
      gid: Number(env.pureFtp.defaultGid) || 2001,
      updated_at: db.fn.now(),
    });
  }

  if (!env.pureFtp.enabled) {
    return { syncedToMysql: false, directory };
  }

  const pool = getPool();
  const table = sanitizeIdentifier(env.pureFtp.table);
  const cUser = sanitizeIdentifier(env.pureFtp.colUser);
  const cPass = sanitizeIdentifier(env.pureFtp.colPassword);
  const cStatus = sanitizeIdentifier(env.pureFtp.colStatus);
  const cUid = sanitizeIdentifier(env.pureFtp.colUid);
  const cGid = sanitizeIdentifier(env.pureFtp.colGid);
  const cDir = sanitizeIdentifier(env.pureFtp.colDir);
  const cComment = sanitizeIdentifier(env.pureFtp.colComment);

  const [existing] = await pool.query<RowDataPacket[]>(
    `SELECT ${cUser} AS username FROM ${table} WHERE ${cUser} = ? LIMIT 1`,
    [username]
  );

  if (existing.length > 0) {
    if (params.password) {
      await pool.query(
        `UPDATE ${table} SET ${cPass} = ?, ${cStatus} = ?, ${cDir} = ?, ${cComment} = ? WHERE ${cUser} = ?`,
        [hashPureFtpPassword(params.password), status, directory, comment, username]
      );
    } else {
      await pool.query(
        `UPDATE ${table} SET ${cStatus} = ?, ${cDir} = ?, ${cComment} = ? WHERE ${cUser} = ?`,
        [status, directory, comment, username]
      );
    }
  } else {
    if (!params.password) {
      throw new Error('Senha FTP é obrigatória ao criar um novo usuário Pure-FTPd.');
    }
    await pool.query(
      `INSERT INTO ${table} (${cUser}, ${cStatus}, ${cPass}, ${cUid}, ${cGid}, ${cDir}, ${cComment}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        username,
        status,
        hashPureFtpPassword(params.password),
        env.pureFtp.defaultUid,
        env.pureFtp.defaultGid,
        directory,
        comment,
      ]
    );
  }

  // Always ensure the FTP target directory exists and is owned by Pure-FTPd UID/GID (e.g. 2001:2001)
  try {
    if (!fs.existsSync(directory)) {
      fs.mkdirSync(directory, { recursive: true });
    }
    tryChownPureFtpDir(directory);
  } catch {
    // On VPS, pure-ftpd -j (CreateHomeDir) also creates home dir automatically on first login
  }

  return { syncedToMysql: true, directory };
}

export async function togglePureFtpUserStatus(
  username: string,
  status: '1' | '0'
): Promise<void> {
  await db('ftp_accounts_local')
    .where({ username })
    .update({ status, updated_at: db.fn.now() });

  if (!env.pureFtp.enabled) return;

  const pool = getPool();
  const table = sanitizeIdentifier(env.pureFtp.table);
  const cUser = sanitizeIdentifier(env.pureFtp.colUser);
  const cStatus = sanitizeIdentifier(env.pureFtp.colStatus);
  await pool.query(`UPDATE ${table} SET ${cStatus} = ? WHERE ${cUser} = ?`, [
    status,
    username,
  ]);
}

export async function deletePureFtpUser(username: string): Promise<void> {
  await db('ftp_accounts_local').where({ username }).del();

  if (!env.pureFtp.enabled) return;

  const pool = getPool();
  const table = sanitizeIdentifier(env.pureFtp.table);
  const cUser = sanitizeIdentifier(env.pureFtp.colUser);
  await pool.query(`DELETE FROM ${table} WHERE ${cUser} = ?`, [username]);
}
