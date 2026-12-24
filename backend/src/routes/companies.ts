import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth';
import { decryptSecret, encryptSecret, generateRandomPassword } from '../utils/crypto';
import {
  deletePureFtpUser,
  ensureLocalBackupDir,
  upsertPureFtpUser,
} from '../services/pureFtpService';
import {
  listCompanyBackupFiles,
  resolveSafeBackupFilePath,
  scanBackups,
} from '../services/backupScannerService';
import { checkAllHeartbeats } from '../services/heartbeatService';
import { suggestNextGreInterfaceName } from '../services/vpsGreService';
import { auditAllDevicesViaSsh } from '../services/sshAuditService';
import { getBriefAdvisoriesForDevices } from '../services/mikrotikAdvisoryService';

export const companiesRouter = Router();
companiesRouter.use(requireAuth);

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

const companySchema = z.object({
  name: z.string().min(2, 'Nome da empresa é obrigatório'),
  document: z.string().optional().default(''),
  contactName: z.string().optional().default(''),
  contactEmail: z.string().optional().default(''),
  contactPhone: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  alertWhatsappId: z.string().max(120).optional().default(''),
  createFtpUser: z.boolean().optional().default(true),
  ftpUsername: z
    .string()
    .max(16, 'Usuário FTP deve ter no máximo 16 caracteres')
    .optional()
    .default(''),
  ftpPassword: z.string().optional().default(''),
});

function serializeCompany(row: Record<string, unknown>, deviceCount?: number) {
  return {
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    document: String(row.document || ''),
    contactName: String(row.contact_name || ''),
    contactEmail: String(row.contact_email || ''),
    contactPhone: String(row.contact_phone || ''),
    ftpUsername: String(row.ftp_username || ''),
    ftpPassword: decryptSecret(row.ftp_password_enc as string | null),
    ftpDirectory: String(row.ftp_directory || ''),
    ftpSynced: Boolean(row.ftp_synced),
    alertWhatsappId: String(row.alert_whatsapp_id || ''),
    notes: String(row.notes || ''),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(deviceCount !== undefined ? { deviceCount } : {}),
  };
}

// GET /api/companies
companiesRouter.get('/', async (req: Request, res: Response) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const companies = await db('companies').orderBy('name', 'asc');
  const counts = await db('devices')
    .select('company_id')
    .count('id as total')
    .groupBy('company_id');

  const countMap = new Map<number, number>();
  for (const c of counts) {
    countMap.set(Number(c.company_id), Number(c.total));
  }

  const filtered = companies
    .filter((c) => {
      if (!search) return true;
      return (
        String(c.name).toLowerCase().includes(search) ||
        String(c.document || '').toLowerCase().includes(search) ||
        String(c.ftp_username || '').toLowerCase().includes(search)
      );
    })
    .map((c) => serializeCompany(c, countMap.get(Number(c.id)) ?? 0));

  res.json(filtered);
});

// GET /api/companies/:id
companiesRouter.get('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const company = await db('companies').where({ id }).first();
  if (!company) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const devices = await db('devices')
    .where({ company_id: id })
    .orderBy('name', 'asc');
  const backupFiles = listCompanyBackupFiles(company);
  const nextGreInterfaceName = await suggestNextGreInterfaceName(
    company.ftp_username || company.slug || company.name,
    devices.map((d) => String(d.gre_interface_name || ''))
  );
  const firmwareAdvisories = await getBriefAdvisoriesForDevices(devices);

  res.json({
    company: serializeCompany(company, devices.length),
    nextGreInterfaceName,
    firmwareAdvisories,
    devices: devices.map((d) => ({
      id: Number(d.id),
      companyId: Number(d.company_id),
      name: String(d.name),
      ipAddress: String(d.ip_address),
      username: String(d.username),
      password: decryptSecret(d.password_enc),
      hasGreVpn: Boolean(d.has_gre_vpn),
      greRemoteIp: String(d.gre_remote_ip || ''),
      greVpsIp: String(d.gre_vps_ip || env.vpsGre.publicIp),
      greVpsTunnelIp: String(d.gre_vps_tunnel_ip || ''),
      greTunnelIp: String(d.gre_tunnel_ip || ''),
      greInterfaceName: String(d.gre_interface_name || ''),
      greRoutes: String(d.gre_routes || ''),
      greVpsProvisioned: Boolean(d.gre_vps_provisioned),
      snmpCommunity: String(d.snmp_community || ''),
      brand: String(d.brand || 'MikroTik'),
      model: String(d.model || ''),
      routerOsVersion: String(d.routeros_version || 'v7'),
      firmwareVersion: String(d.firmware_version || ''),
      winboxPort: Number(d.winbox_port || 8291),
      sshPort: Number(d.ssh_port || 22),
      accessProtocol: d.access_protocol === 'telnet' ? 'telnet' : 'ssh',
      enablePassword: decryptSecret(d.enable_password_enc),
      ftpUsernameOverride: String(d.ftp_username_override || ''),
      ftpPasswordOverride: decryptSecret(d.ftp_password_override_enc),
      lastBackupAt: d.last_backup_at || null,
      lastBackupFile: d.last_backup_file || null,
      lastBackupSize: d.last_backup_size ? Number(d.last_backup_size) : null,
      isOnline: d.is_online === null || d.is_online === undefined ? null : Boolean(d.is_online),
      lastPingAt: d.last_ping_at || null,
      lastPingMs:
        d.last_ping_ms === null || d.last_ping_ms === undefined ? null : Number(d.last_ping_ms),
      lastPingTarget: d.last_ping_target || null,
      lastSshCheckAt: d.last_ssh_check_at || null,
      lastSshStatus: d.last_ssh_status || null,
      hasUnseenChanges: Boolean(d.has_unseen_changes),
      notes: String(d.notes || ''),
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    })),
    backupFiles,
    ftpServer: {
      host: env.pureFtp.serverHost,
      port: env.pureFtp.serverPort,
    },
  });
});

// POST /api/companies
companiesRouter.post('/', async (req: Request, res: Response) => {
  const parsed = companySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const data = parsed.data;
  const baseSlug = slugify(data.name) || `empresa_${Date.now()}`;
  let slug = baseSlug;
  let suffix = 1;
  while (await db('companies').where({ slug }).first()) {
    slug = `${baseSlug}_${suffix++}`;
  }

  let ftpUsername = data.ftpUsername.trim();
  let ftpPassword = data.ftpPassword.trim();
  let ftpDirectory = '';
  let ftpSynced = false;

  if (data.createFtpUser || ftpUsername) {
    ftpUsername = (ftpUsername || slug.slice(0, 16)).slice(0, 16);
    ftpPassword = ftpPassword || generateRandomPassword(14);
    ftpDirectory = env.pureFtp.enabled
      ? `${env.pureFtp.baseDir.replace(/\/+$/, '')}/${ftpUsername}`.slice(0, 128)
      : ensureLocalBackupDir(ftpUsername);

    try {
      const result = await upsertPureFtpUser({
        username: ftpUsername,
        password: ftpPassword,
        directory: ftpDirectory,
        status: '1',
        comment: `Empresa: ${data.name.trim()}`,
        slugForLocalDir: ftpUsername,
      });
      ftpSynced = result.syncedToMysql;
    } catch (err) {
      res.status(502).json({
        error: `Erro ao provisionar usuário no Pure-FTPd MySQL: ${(err as Error).message}`,
      });
      return;
    }
  } else {
    ensureLocalBackupDir(slug);
  }

  const [insertedId] = await db('companies').insert({
    name: data.name.trim(),
    slug,
    document: data.document.trim(),
    contact_name: data.contactName.trim(),
    contact_email: data.contactEmail.trim(),
    contact_phone: data.contactPhone.trim(),
    ftp_username: ftpUsername || null,
    ftp_password_enc: ftpPassword ? encryptSecret(ftpPassword) : null,
    ftp_directory: ftpDirectory || null,
    ftp_synced: ftpSynced,
    alert_whatsapp_id: data.alertWhatsappId.trim() || null,
    notes: data.notes.trim(),
    created_at: db.fn.now(),
    updated_at: db.fn.now(),
  });

  const created = await db('companies').where({ id: insertedId }).first();
  res.status(201).json(serializeCompany(created, 0));
});

// PUT /api/companies/:id
companiesRouter.put('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('companies').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const parsed = companySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const data = parsed.data;
  const ftpUsername = data.ftpUsername.trim() || existing.ftp_username || '';
  const newFtpPassword = data.ftpPassword.trim();
  const ftpDirectory =
    existing.ftp_directory ||
    (env.pureFtp.enabled
      ? `${env.pureFtp.baseDir.replace(/\/+$/, '')}/${ftpUsername || existing.slug}`.slice(0, 128)
      : ensureLocalBackupDir(ftpUsername || existing.slug));
  let ftpSynced = Boolean(existing.ftp_synced);

  const isNewFtpUsername = Boolean(ftpUsername && ftpUsername !== existing.ftp_username);
  let passwordToStore = newFtpPassword;

  if (ftpUsername && (data.createFtpUser || newFtpPassword || isNewFtpUsername)) {
    try {
      // Only send a password to Pure-FTPd when explicitly changed or when creating a new FTP account.
      // Never overwrite an existing Pure-FTPd password with a random one when the user leaves the field blank!
      const passwordForPureFtp = newFtpPassword
        ? newFtpPassword
        : isNewFtpUsername
          ? decryptSecret(existing.ftp_password_enc) || generateRandomPassword(14)
          : undefined;

      if (isNewFtpUsername && passwordForPureFtp && !existing.ftp_password_enc) {
        passwordToStore = passwordForPureFtp;
      }

      const result = await upsertPureFtpUser({
        username: ftpUsername.slice(0, 16),
        password: passwordForPureFtp,
        directory: ftpDirectory,
        status: '1',
        comment: `Empresa: ${data.name.trim()}`,
        slugForLocalDir: existing.slug,
      });
      ftpSynced = result.syncedToMysql;
    } catch (err) {
      res.status(502).json({
        error: `Erro ao sincronizar usuário no Pure-FTPd MySQL: ${(err as Error).message}`,
      });
      return;
    }
  }

  const updatePayload: Record<string, unknown> = {
    name: data.name.trim(),
    document: data.document.trim(),
    contact_name: data.contactName.trim(),
    contact_email: data.contactEmail.trim(),
    contact_phone: data.contactPhone.trim(),
    ftp_username: ftpUsername || null,
    ftp_directory: ftpDirectory || null,
    ftp_synced: ftpSynced,
    alert_whatsapp_id: data.alertWhatsappId.trim() || null,
    notes: data.notes.trim(),
    updated_at: db.fn.now(),
  };

  if (passwordToStore) {
    updatePayload.ftp_password_enc = encryptSecret(passwordToStore);
  }

  await db('companies').where({ id }).update(updatePayload);
  const updated = await db('companies').where({ id }).first();
  const countRow = await db('devices').where({ company_id: id }).count('id as total').first();
  res.json(serializeCompany(updated, Number(countRow?.total ?? 0)));
});

// DELETE /api/companies/:id
companiesRouter.delete('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('companies').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  if (req.query.deleteFtpUser === 'true' && existing.ftp_username) {
    try {
      await deletePureFtpUser(existing.ftp_username);
    } catch {
      // keep deletion resilient
    }
  }

  await db('companies').where({ id }).del();
  res.json({ message: 'Empresa removida com sucesso.' });
});

// POST /api/companies/:id/scan-backups
companiesRouter.post('/:id/scan-backups', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('companies').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const summary = await scanBackups(id);
  res.json(summary);
});

// POST /api/companies/:id/ping-devices
companiesRouter.post('/:id/ping-devices', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('companies').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const summary = await checkAllHeartbeats(id);
  res.json(summary);
});

// POST /api/companies/:id/ssh-audit
companiesRouter.post('/:id/ssh-audit', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('companies').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const summary = await auditAllDevicesViaSsh('manual', id);
  res.json(summary);
});

// GET /api/companies/:id/backups/download?file=...
companiesRouter.get('/:id/backups/download', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const relativeFile = String(req.query.file || '');
  const company = await db('companies').where({ id }).first();
  if (!company) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const resolvedPath = resolveSafeBackupFilePath(company, relativeFile);
  if (!resolvedPath) {
    res.status(404).json({ error: 'Arquivo de backup não encontrado.' });
    return;
  }

  res.download(resolvedPath);
});
