import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth';
import { decryptSecret, encryptSecret } from '../utils/crypto';
import { generateMikrotikPreConfig } from '../services/mikrotikGenerator';

export const devicesRouter = Router();
devicesRouter.use(requireAuth);

const deviceSchema = z.object({
  companyId: z.number().int().positive(),
  name: z.string().min(1, 'Nome/identificação do dispositivo é obrigatório'),
  ipAddress: z.string().min(3, 'Endereço IP é obrigatório'),
  username: z.string().min(1, 'Usuário de acesso é obrigatório'),
  password: z.string().min(1, 'Senha de acesso é obrigatória'),
  hasGreVpn: z.boolean().default(false),
  greRemoteIp: z.string().optional().default(''),
  greTunnelIp: z.string().optional().default(''),
  greInterfaceName: z.string().optional().default(''),
  snmpCommunity: z.string().optional().default(''),
  brand: z.string().min(1, 'Marca é obrigatória').default('MikroTik'),
  model: z.string().optional().default(''),
  routerOsVersion: z.enum(['v6', 'v7']).optional().default('v7'),
  winboxPort: z.number().int().min(1).max(65535).optional().default(8291),
  sshPort: z.number().int().min(1).max(65535).optional().default(22),
  ftpUsernameOverride: z.string().optional().default(''),
  ftpPasswordOverride: z.string().optional().default(''),
  lastBackupAt: z.string().nullable().optional(),
  notes: z.string().optional().default(''),
});

const deviceUpdateSchema = deviceSchema.omit({ companyId: true }).partial({
  password: true,
});

function serializeDevice(d: Record<string, unknown>) {
  return {
    id: Number(d.id),
    companyId: Number(d.company_id),
    name: String(d.name),
    ipAddress: String(d.ip_address),
    username: String(d.username),
    password: decryptSecret(d.password_enc as string | null),
    hasGreVpn: Boolean(d.has_gre_vpn),
    greRemoteIp: String(d.gre_remote_ip || ''),
    greTunnelIp: String(d.gre_tunnel_ip || ''),
    greInterfaceName: String(d.gre_interface_name || ''),
    snmpCommunity: String(d.snmp_community || ''),
    brand: String(d.brand || 'MikroTik'),
    model: String(d.model || ''),
    routerOsVersion: String(d.routeros_version || 'v7'),
    winboxPort: Number(d.winbox_port || 8291),
    sshPort: Number(d.ssh_port || 22),
    ftpUsernameOverride: String(d.ftp_username_override || ''),
    ftpPasswordOverride: decryptSecret(d.ftp_password_override_enc as string | null),
    lastBackupAt: d.last_backup_at || null,
    lastBackupFile: d.last_backup_file || null,
    lastBackupSize: d.last_backup_size ? Number(d.last_backup_size) : null,
    notes: String(d.notes || ''),
    createdAt: d.created_at,
    updatedAt: d.updated_at,
  };
}

// POST /api/devices
devicesRouter.post('/', async (req: Request, res: Response) => {
  const parsed = deviceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const data = parsed.data;
  const company = await db('companies').where({ id: data.companyId }).first();
  if (!company) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const [insertedId] = await db('devices').insert({
    company_id: data.companyId,
    name: data.name.trim(),
    ip_address: data.ipAddress.trim(),
    username: data.username.trim(),
    password_enc: encryptSecret(data.password),
    has_gre_vpn: data.hasGreVpn,
    gre_remote_ip: data.greRemoteIp.trim() || null,
    gre_tunnel_ip: data.greTunnelIp.trim() || null,
    gre_interface_name: data.greInterfaceName.trim() || null,
    snmp_community: data.snmpCommunity.trim() || null,
    brand: data.brand.trim(),
    model: data.model.trim(),
    routeros_version: data.routerOsVersion,
    winbox_port: data.winboxPort,
    ssh_port: data.sshPort,
    ftp_username_override: data.ftpUsernameOverride.trim() || null,
    ftp_password_override_enc: data.ftpPasswordOverride.trim()
      ? encryptSecret(data.ftpPasswordOverride.trim())
      : null,
    last_backup_at: data.lastBackupAt || null,
    notes: data.notes.trim(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  const created = await db('devices').where({ id: insertedId }).first();
  res.status(201).json(serializeDevice(created));
});

// PUT /api/devices/:id
devicesRouter.put('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('devices').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }

  const parsed = deviceUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const data = parsed.data;
  const updatePayload: Record<string, unknown> = {
    name: data.name.trim(),
    ip_address: data.ipAddress.trim(),
    username: data.username.trim(),
    has_gre_vpn: data.hasGreVpn,
    gre_remote_ip: data.greRemoteIp.trim() || null,
    gre_tunnel_ip: data.greTunnelIp.trim() || null,
    gre_interface_name: data.greInterfaceName.trim() || null,
    snmp_community: data.snmpCommunity.trim() || null,
    brand: data.brand.trim(),
    model: data.model.trim(),
    routeros_version: data.routerOsVersion,
    winbox_port: data.winboxPort,
    ssh_port: data.sshPort,
    ftp_username_override: data.ftpUsernameOverride.trim() || null,
    last_backup_at:
      data.lastBackupAt !== undefined ? data.lastBackupAt : existing.last_backup_at,
    notes: data.notes.trim(),
    updated_at: new Date().toISOString(),
  };

  if (data.password && data.password.trim().length > 0) {
    updatePayload.password_enc = encryptSecret(data.password);
  }
  if (data.ftpPasswordOverride && data.ftpPasswordOverride.trim().length > 0) {
    updatePayload.ftp_password_override_enc = encryptSecret(data.ftpPasswordOverride.trim());
  }

  await db('devices').where({ id }).update(updatePayload);
  const updated = await db('devices').where({ id }).first();
  res.json(serializeDevice(updated));
});

// DELETE /api/devices/:id
devicesRouter.delete('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const deleted = await db('devices').where({ id }).del();
  if (!deleted) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }
  res.json({ message: 'Dispositivo removido com sucesso.' });
});

// POST /api/devices/:id/mikrotik-preconfig
devicesRouter.post('/:id/mikrotik-preconfig', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const device = await db('devices').where({ id }).first();
  if (!device) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }

  const company = await db('companies').where({ id: device.company_id }).first();
  if (!company) {
    res.status(404).json({ error: 'Empresa do dispositivo não encontrada.' });
    return;
  }

  const body = req.body || {};
  const ftpUser =
    body.ftpUser ||
    device.ftp_username_override ||
    company.ftp_username ||
    `bkp_${company.slug}`;
  const ftpPassword =
    body.ftpPassword ||
    decryptSecret(device.ftp_password_override_enc) ||
    decryptSecret(company.ftp_password_enc) ||
    'SENHA_FTP_AQUI';

  const result = generateMikrotikPreConfig({
    companyName: company.name,
    companySlug: company.slug,
    deviceName: device.name,
    deviceIp: device.ip_address,
    deviceUsername: device.username,
    devicePassword: decryptSecret(device.password_enc),
    brand: device.brand,
    model: device.model || '',
    routerOsVersion: body.routerOsVersion === 'v6' ? 'v6' : (device.routeros_version === 'v6' ? 'v6' : 'v7'),
    snmpCommunity: body.snmpCommunity ?? device.snmp_community ?? 'consultoria-ro',
    hasGreVpn: Boolean(device.has_gre_vpn),
    greRemoteIp: body.greRemoteIp ?? device.gre_remote_ip ?? '',
    greTunnelIp: body.greTunnelIp ?? device.gre_tunnel_ip ?? '',
    greInterfaceName: body.greInterfaceName ?? device.gre_interface_name ?? '',
    winboxPort: Number(body.winboxPort ?? device.winbox_port ?? 8291),
    sshPort: Number(body.sshPort ?? device.ssh_port ?? 22),
    ftpHost: body.ftpHost || env.pureFtp.serverHost,
    ftpPort: Number(body.ftpPort ?? env.pureFtp.serverPort ?? 21),
    ftpUser,
    ftpPassword,
    includeIdentityAndClock: body.includeIdentityAndClock ?? true,
    includeDns: body.includeDns ?? true,
    includeSnmp: body.includeSnmp ?? Boolean(device.snmp_community),
    includeScheduledBackup: body.includeScheduledBackup ?? true,
    includeGreVpn: body.includeGreVpn ?? Boolean(device.has_gre_vpn),
    includeSecurityHardening: body.includeSecurityHardening ?? true,
    includeAdminUser: body.includeAdminUser ?? false,
    timezone: body.timezone || 'America/Sao_Paulo',
    ntpPrimary: body.ntpPrimary || 'a.st1.ntp.br',
    ntpSecondary: body.ntpSecondary || 'b.st1.ntp.br',
    dnsServers: body.dnsServers || '1.1.1.1,8.8.8.8',
    wanInterface: body.wanInterface || 'ether1',
    backupScheduleTime: body.backupScheduleTime || '03:00:00',
    backupInterval: body.backupInterval || '1d',
    backupEncrypt: Boolean(body.backupEncrypt ?? false),
    backupEncryptionPassword: body.backupEncryptionPassword || '',
  });

  res.json(result);
});
