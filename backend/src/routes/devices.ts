import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { db } from '../db/connection';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth';
import { decryptSecret, encryptSecret } from '../utils/crypto';
import { createZipBuffer } from '../utils/zip';
import { generateMikrotikPreConfig } from '../services/mikrotikGenerator';
import { generateHuaweiPreConfig } from '../services/huaweiGenerator';
import { generateZtePreConfig, sanitizeZteFolderName } from '../services/zteGenerator';
import { generateVsolPreConfig } from '../services/vsolGenerator';
import { resolveCompanyBackupDir } from '../services/backupScannerService';
import {
  buildDebianInterfacesBlock,
  computePeerTunnelIp,
  isManualInterfaceInMainFile,
  provisionVpsGreTunnel,
  removeVpsGreTunnel,
  suggestNextGreInterfaceName,
} from '../services/vpsGreService';
import { discoverDeviceViaSsh } from '../services/sshDiscoveryService';
import {
  deployPreConfigViaTelnet,
  discoverDeviceViaTelnet,
} from '../services/telnetService';
import { checkDeviceHeartbeat } from '../services/heartbeatService';
import { findLatestBackupFilesForDevice } from '../services/backupScannerService';
import {
  auditDeviceViaSsh,
  serializeSshCheckRow,
} from '../services/sshAuditService';
import { deployPreConfigViaSsh } from '../services/sshDeployService';
import {
  forceDeviceBackup,
  resolveVpsSourceIpForHost,
} from '../services/forceBackupService';
import {
  releaseGreAllocationByDevice,
  syncGreAllocationInIpam,
} from '../services/ipamService';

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
  greVpsIp: z.string().optional().default(''),
  greVpsTunnelIp: z.string().optional().default(''),
  greTunnelIp: z.string().optional().default(''),
  greInterfaceName: z.string().optional().default(''),
  greRoutes: z.string().optional().default(''),
  provisionGreOnVps: z.boolean().optional().default(true),
  snmpCommunity: z.string().optional().default(''),
  brand: z.string().min(1, 'Marca é obrigatória').default('MikroTik'),
  model: z.string().optional().default(''),
  routerOsVersion: z.enum(['v6', 'v7']).optional().default('v7'),
  firmwareVersion: z.string().optional().default(''),
  winboxPort: z.number().int().min(1).max(65535).optional().default(8291),
  sshPort: z.number().int().min(1).max(65535).optional().default(22),
  accessProtocol: z.enum(['ssh', 'telnet']).optional().default('ssh'),
  enablePassword: z.string().optional().default(''),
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
    enablePassword: decryptSecret(d.enable_password_enc as string | null),
    ftpUsernameOverride: String(d.ftp_username_override || ''),
    ftpPasswordOverride: decryptSecret(d.ftp_password_override_enc as string | null),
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
  };
}

// POST /api/devices/ssh-discover (testa acesso SSH ou Telnet e busca identity, marca, modelo, versão, SNMP e winbox)
devicesRouter.post('/ssh-discover', async (req: Request, res: Response) => {
  const schema = z.object({
    ipAddress: z.string().min(3, 'Endereço IP é obrigatório'),
    sshPort: z.number().int().min(1).max(65535).optional().default(22),
    protocol: z.enum(['ssh', 'telnet']).optional().default('ssh'),
    username: z.string().min(1, 'Usuário é obrigatório'),
    password: z.string().min(1, 'Senha é obrigatória'),
    enablePassword: z.string().optional().default(''),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados de acesso inválidos.' });
    return;
  }

  try {
    const info =
      parsed.data.protocol === 'telnet'
        ? await discoverDeviceViaTelnet({
            host: parsed.data.ipAddress,
            port: parsed.data.sshPort,
            username: parsed.data.username,
            password: parsed.data.password,
            enablePassword: parsed.data.enablePassword,
          })
        : await discoverDeviceViaSsh({
            host: parsed.data.ipAddress,
            port: parsed.data.sshPort,
            username: parsed.data.username,
            password: parsed.data.password,
          });
    res.json(info);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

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

  const greVpsIp = data.greVpsIp.trim() || env.vpsGre.publicIp;
  const greVpsTunnelIp = data.greVpsTunnelIp.trim();
  const greTunnelIp =
    data.greTunnelIp.trim() || (greVpsTunnelIp ? computePeerTunnelIp(greVpsTunnelIp) : '');
  const companyDevices = await db('devices')
    .where({ company_id: data.companyId })
    .select('gre_interface_name');
  const greInterfaceName =
    data.greInterfaceName.trim().toLowerCase() ||
    (data.hasGreVpn
      ? await suggestNextGreInterfaceName(
          company.ftp_username || company.slug || company.name,
          companyDevices.map((d) => String(d.gre_interface_name || ''))
        )
      : '');
  const greRemoteIp = data.greRemoteIp.trim();
  const greRoutes = data.greRoutes.trim();

  let greVpsProvisioned = false;
  let vpsMessage: string | undefined;

  const hasCompleteGreSpec = Boolean(
    data.hasGreVpn && greInterfaceName && greRemoteIp && greVpsTunnelIp
  );

  if (hasCompleteGreSpec && data.provisionGreOnVps) {
    if (isManualInterfaceInMainFile(greInterfaceName)) {
      greVpsProvisioned = true;
      vpsMessage = `Interface ${greInterfaceName} já existe manualmente em /etc/network/interfaces (mantida intacta).`;
    } else {
      try {
        const prov = await provisionVpsGreTunnel({
          interfaceName: greInterfaceName,
          vpsPublicIp: greVpsIp,
          remotePublicIp: greRemoteIp,
          vpsTunnelIp: greVpsTunnelIp,
          mikrotikTunnelIp: greTunnelIp,
          routes: greRoutes,
          companyName: company.name,
          deviceName: data.name.trim(),
        });
        greVpsProvisioned = prov.applied;
        vpsMessage = prov.output;
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
        return;
      }
    }
  }

  const [insertedId] = await db('devices').insert({
    company_id: data.companyId,
    name: data.name.trim(),
    ip_address: data.ipAddress.trim(),
    username: data.username.trim(),
    password_enc: encryptSecret(data.password),
    has_gre_vpn: data.hasGreVpn,
    gre_remote_ip: greRemoteIp || null,
    gre_vps_ip: data.hasGreVpn ? greVpsIp : null,
    gre_vps_tunnel_ip: greVpsTunnelIp || null,
    gre_tunnel_ip: greTunnelIp || null,
    gre_interface_name: greInterfaceName || null,
    gre_routes: greRoutes || null,
    gre_vps_provisioned: greVpsProvisioned,
    snmp_community: data.snmpCommunity.trim() || null,
    brand: data.brand.trim(),
    model: data.model.trim(),
    routeros_version: data.routerOsVersion,
    firmware_version: data.firmwareVersion.trim() || null,
    winbox_port: data.winboxPort,
    ssh_port: data.sshPort,
    access_protocol: data.accessProtocol,
    enable_password_enc: data.enablePassword.trim()
      ? encryptSecret(data.enablePassword.trim())
      : null,
    ftp_username_override: data.ftpUsernameOverride.trim() || null,
    ftp_password_override_enc: data.ftpPasswordOverride.trim()
      ? encryptSecret(data.ftpPasswordOverride.trim())
      : null,
    last_backup_at: data.lastBackupAt || null,
    notes: data.notes.trim(),
    created_at: db.fn.now(),
    updated_at: db.fn.now(),
  });

  if (data.hasGreVpn && (greVpsTunnelIp || greRoutes)) {
    await syncGreAllocationInIpam({
      tunnelCidr: greVpsTunnelIp,
      routes: greRoutes,
      label: greInterfaceName
        ? `GRE ${greInterfaceName} — ${data.name.trim()}`
        : `GRE ${data.name.trim()}`,
      companyId: data.companyId,
      companyName: company.name,
      deviceId: insertedId,
      greInterface: greInterfaceName || null,
      notes: greRemoteIp ? `Peer remoto: ${greRemoteIp}` : '',
    });
  }

  const created = await db('devices').where({ id: insertedId }).first();
  res.status(201).json({ ...serializeDevice(created), vpsMessage });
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

  const company = await db('companies').where({ id: existing.company_id }).first();
  const data = parsed.data;
  const greVpsIp = data.greVpsIp.trim() || existing.gre_vps_ip || env.vpsGre.publicIp;
  const greVpsTunnelIp = data.greVpsTunnelIp.trim();
  const greTunnelIp =
    data.greTunnelIp.trim() || (greVpsTunnelIp ? computePeerTunnelIp(greVpsTunnelIp) : '');
  const greInterfaceName = data.greInterfaceName.trim().toLowerCase();
  const greRemoteIp = data.greRemoteIp.trim();
  const greRoutes = data.greRoutes.trim();

  let greVpsProvisioned = Boolean(existing.gre_vps_provisioned);
  let vpsMessage: string | undefined;

  const oldInterfaceName = String(existing.gre_interface_name || '').trim().toLowerCase();
  const interfaceRenamed = Boolean(oldInterfaceName && oldInterfaceName !== greInterfaceName);
  const greDisabled = Boolean(existing.has_gre_vpn) && !data.hasGreVpn;

  // If GRE was disabled or interface was renamed, tear down the old NetSolutions-managed tunnel first
  if (
    env.vpsGre.enabled &&
    oldInterfaceName &&
    (greDisabled || interfaceRenamed) &&
    !isManualInterfaceInMainFile(oldInterfaceName)
  ) {
    try {
      await removeVpsGreTunnel(oldInterfaceName);
    } catch {
      // Old tunnel file may not exist or wasn't managed by NetSolutions
    }
  }

  const hasCompleteGreSpec = Boolean(
    data.hasGreVpn && greInterfaceName && greRemoteIp && greVpsTunnelIp
  );
  const greChanged =
    !existing.gre_vps_provisioned ||
    greInterfaceName !== oldInterfaceName ||
    greRemoteIp !== String(existing.gre_remote_ip || '') ||
    greVpsIp !== String(existing.gre_vps_ip || '') ||
    greVpsTunnelIp !== String(existing.gre_vps_tunnel_ip || '') ||
    greRoutes !== String(existing.gre_routes || '');

  if (hasCompleteGreSpec && data.provisionGreOnVps && greChanged) {
    if (isManualInterfaceInMainFile(greInterfaceName)) {
      greVpsProvisioned = true;
      vpsMessage = `Interface ${greInterfaceName} já existe manualmente em /etc/network/interfaces (mantida intacta).`;
    } else {
      try {
        const prov = await provisionVpsGreTunnel({
          interfaceName: greInterfaceName,
          vpsPublicIp: greVpsIp,
          remotePublicIp: greRemoteIp,
          vpsTunnelIp: greVpsTunnelIp,
          mikrotikTunnelIp: greTunnelIp,
          routes: greRoutes,
          companyName: company?.name,
          deviceName: data.name.trim(),
        });
        greVpsProvisioned = prov.applied;
        vpsMessage = prov.output;
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
        return;
      }
    }
  }

  const updatePayload: Record<string, unknown> = {
    name: data.name.trim(),
    ip_address: data.ipAddress.trim(),
    username: data.username.trim(),
    has_gre_vpn: data.hasGreVpn,
    gre_remote_ip: greRemoteIp || null,
    gre_vps_ip: data.hasGreVpn ? greVpsIp : null,
    gre_vps_tunnel_ip: greVpsTunnelIp || null,
    gre_tunnel_ip: greTunnelIp || null,
    gre_interface_name: greInterfaceName || null,
    gre_routes: greRoutes || null,
    gre_vps_provisioned: data.hasGreVpn ? greVpsProvisioned : false,
    snmp_community: data.snmpCommunity.trim() || null,
    brand: data.brand.trim(),
    model: data.model.trim(),
    routeros_version: data.routerOsVersion,
    firmware_version: data.firmwareVersion.trim() || null,
    winbox_port: data.winboxPort,
    ssh_port: data.sshPort,
    access_protocol: data.accessProtocol,
    ftp_username_override: data.ftpUsernameOverride.trim() || null,
    last_backup_at:
      data.lastBackupAt !== undefined ? data.lastBackupAt : existing.last_backup_at,
    notes: data.notes.trim(),
    updated_at: db.fn.now(),
  };

  if (data.password && data.password.trim().length > 0) {
    updatePayload.password_enc = encryptSecret(data.password);
  }
  if (data.enablePassword !== undefined) {
    updatePayload.enable_password_enc = data.enablePassword.trim()
      ? encryptSecret(data.enablePassword.trim())
      : null;
  }
  if (data.ftpPasswordOverride && data.ftpPasswordOverride.trim().length > 0) {
    updatePayload.ftp_password_override_enc = encryptSecret(data.ftpPasswordOverride.trim());
  }

  await db('devices').where({ id }).update(updatePayload);

  if (data.hasGreVpn && (greVpsTunnelIp || greRoutes)) {
    await syncGreAllocationInIpam({
      tunnelCidr: greVpsTunnelIp,
      routes: greRoutes,
      label: greInterfaceName
        ? `GRE ${greInterfaceName} — ${data.name.trim()}`
        : `GRE ${data.name.trim()}`,
      companyId: existing.company_id,
      companyName: company?.name || null,
      deviceId: id,
      greInterface: greInterfaceName || null,
      notes: greRemoteIp ? `Peer remoto: ${greRemoteIp}` : '',
    });
  } else {
    await releaseGreAllocationByDevice(id);
  }

  const updated = await db('devices').where({ id }).first();
  res.json({ ...serializeDevice(updated), vpsMessage });
});

// DELETE /api/devices/:id
devicesRouter.delete('/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  await releaseGreAllocationByDevice(id);
  const deleted = await db('devices').where({ id }).del();
  if (!deleted) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }
  res.json({ message: 'Dispositivo removido com sucesso.' });
});

// POST /api/devices/:id/ping (ping leve sob demanda — usa IP do túnel GRE se tiver)
devicesRouter.post('/:id/ping', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const result = await checkDeviceHeartbeat(id);
  if (!result) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }
  res.json(result);
});

// POST /api/devices/:id/ssh-audit (executa checagem SSH agora, atualiza campos e grava histórico)
devicesRouter.post('/:id/ssh-audit', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const record = await auditDeviceViaSsh(id, 'manual');
  if (!record) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }
  res.json(record);
});

// GET /api/devices/:id/ssh-history (lista histórico de checagens e mudanças do dispositivo)
devicesRouter.get('/:id/ssh-history', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const device = await db('devices').where({ id }).first();
  if (!device) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }

  const rows = await db('device_ssh_checks')
    .where({ device_id: id })
    .orderBy('id', 'desc')
    .limit(100);

  res.json({
    deviceId: id,
    deviceName: String(device.name),
    hasUnseenChanges: Boolean(device.has_unseen_changes),
    lastSshCheckAt: device.last_ssh_check_at || null,
    lastSshStatus: device.last_ssh_status || null,
    history: rows.map((r) => serializeSshCheckRow(r)),
  });
});

// POST /api/devices/:id/ssh-history/ack (marca alertas de mudança deste dispositivo como ciente)
devicesRouter.post('/:id/ssh-history/ack', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const device = await db('devices').where({ id }).first();
  if (!device) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }

  await db('device_ssh_checks')
    .where({ device_id: id, alert_acknowledged: false })
    .update({ alert_acknowledged: true });

  await db('devices')
    .where({ id })
    .update({ has_unseen_changes: false });

  res.json({ message: 'Alertas de mudança reconhecidos.' });
});

// POST /api/devices/:id/force-backup (força envio imediato do backup no MikroTik, Huawei ou ZTE)
devicesRouter.post('/:id/force-backup', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  try {
    const result = await forceDeviceBackup(id);
    if (!result) {
      res.status(404).json({ error: 'Dispositivo não encontrado.' });
      return;
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// GET /api/devices/:id/backups/latest-download (baixa o último backup em .zip — agrupa .backup + .rsc se forem do mesmo ciclo)
devicesRouter.get('/:id/backups/latest-download', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const device = await db('devices').where({ id }).first();
  if (!device) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }

  const company = await db('companies').where({ id: device.company_id }).first();
  if (!company) {
    res.status(404).json({ error: 'Empresa não encontrada.' });
    return;
  }

  const latestFiles = findLatestBackupFilesForDevice(company, device);
  if (latestFiles.length === 0) {
    res.status(404).json({ error: 'Nenhum arquivo de backup encontrado para este dispositivo.' });
    return;
  }

  // If it's a single file and already a .zip, stream it directly
  if (latestFiles.length === 1 && path.extname(latestFiles[0].fileName).toLowerCase() === '.zip') {
    res.download(latestFiles[0].fullPath, latestFiles[0].fileName);
    return;
  }

  // Package latest backup file(s) (e.g. .backup + .rsc) into a single clean .zip archive
  const safeName = String(device.name || 'device')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-');
  const datePart = latestFiles[0].modifiedAt.slice(0, 10);
  const zipName = `${safeName}_backup_${datePart}.zip`;

  const entries = latestFiles.map((f) => ({
    name: f.fileName,
    data: fs.readFileSync(f.fullPath),
    modifiedAt: new Date(f.modifiedAt),
  }));

  const zipBuffer = createZipBuffer(entries);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
  res.setHeader('Content-Length', String(zipBuffer.length));
  res.send(zipBuffer);
});

// POST /api/devices/ssh-discover (testa acesso SSH ou Telnet e busca identity, marca, modelo, versão, SNMP e winbox)
devicesRouter.post('/ssh-discover', async (req: Request, res: Response) => {
  const schema = z.object({
    ipAddress: z.string().min(3, 'Endereço IP é obrigatório'),
    sshPort: z.number().int().min(1).max(65535).optional().default(22),
    protocol: z.enum(['ssh', 'telnet']).optional().default('ssh'),
    username: z.string().min(1, 'Usuário é obrigatório'),
    password: z.string().min(1, 'Senha é obrigatória'),
    enablePassword: z.string().optional().default(''),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados de acesso inválidos.' });
    return;
  }

  try {
    const info =
      parsed.data.protocol === 'telnet'
        ? await discoverDeviceViaTelnet({
            host: parsed.data.ipAddress,
            port: parsed.data.sshPort,
            username: parsed.data.username,
            password: parsed.data.password,
            enablePassword: parsed.data.enablePassword,
          })
        : await discoverDeviceViaSsh({
            host: parsed.data.ipAddress,
            port: parsed.data.sshPort,
            username: parsed.data.username,
            password: parsed.data.password,
          });
    res.json(info);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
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

  const greVpsIp = body.greVpsIp ?? device.gre_vps_ip ?? env.vpsGre.publicIp;
  const greVpsTunnelIp = body.greVpsTunnelIp ?? device.gre_vps_tunnel_ip ?? '';
  const greRemoteIp = body.greRemoteIp ?? device.gre_remote_ip ?? '';
  const greInterfaceName = body.greInterfaceName ?? device.gre_interface_name ?? '';
  const greRoutes = body.greRoutes ?? device.gre_routes ?? '';
  const greTunnelIp =
    body.greTunnelIp ??
    device.gre_tunnel_ip ??
    (greVpsTunnelIp ? computePeerTunnelIp(greVpsTunnelIp) : '');

  const includeGreVpn = body.includeGreVpn ?? Boolean(device.has_gre_vpn);
  const vpsGreIpOnly = greVpsTunnelIp ? String(greVpsTunnelIp).split('/')[0].trim() : '';
  const kernelSrcIp =
    !vpsGreIpOnly && device.ip_address
      ? await resolveVpsSourceIpForHost(String(device.ip_address))
      : null;
  const defaultFtpHost =
    includeGreVpn && vpsGreIpOnly
      ? vpsGreIpOnly
      : kernelSrcIp || env.pureFtp.serverHost;

  const brandLower = String(device.brand || '').toLowerCase();
  const isVsol = brandLower.includes('vsol') || brandLower.includes('v-sol');
  const isHuawei = brandLower.includes('huawei');
  const isZte = brandLower.includes('zte');
  const vendor =
    body.vendor === 'vsol'
      ? 'vsol'
      : body.vendor === 'huawei'
        ? 'huawei'
        : body.vendor === 'zte'
          ? 'zte'
          : body.vendor === 'mikrotik'
            ? 'mikrotik'
            : isVsol
              ? 'vsol'
              : isHuawei
                ? 'huawei'
                : isZte
                  ? 'zte'
                  : 'mikrotik';

  if (vendor === 'zte') {
    try {
      const baseDir = resolveCompanyBackupDir(company);
      const subDir = path.join(baseDir, sanitizeZteFolderName(device.name));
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
        // ignore on non-root dev environments
      }
    } catch {
      // ignore
    }
  }

  const result =
    vendor === 'vsol'
      ? generateVsolPreConfig({
          companyName: company.name,
          companySlug: company.slug,
          deviceName: device.name,
          deviceIp: device.ip_address,
          model: device.model || '',
          snmpCommunity: body.snmpCommunity ?? device.snmp_community ?? 'consultoria-ro',
          includeSilenceAlarms: body.includeSilenceAlarms ?? true,
          includeHostname: body.includeIdentityAndClock ?? false,
          includeSnmp: body.includeSnmp ?? false,
        })
      : vendor === 'zte'
        ? generateZtePreConfig({
          companyName: company.name,
          companySlug: company.slug,
          deviceName: device.name,
          deviceIp: device.ip_address,
          model: device.model || '',
          snmpCommunity: body.snmpCommunity ?? device.snmp_community ?? 'consultoria-ro',
          ftpHost: body.ftpHost || defaultFtpHost,
          ftpPort: Number(body.ftpPort ?? env.pureFtp.serverPort ?? 21),
          ftpUser,
          ftpPassword,
          includeAutoWrite: body.includeIdentityAndClock ?? true,
          includeScheduledBackup: body.includeScheduledBackup ?? true,
          includeSnmp: body.includeSnmp ?? false,
          backupScheduleTime: body.backupScheduleTime || '03:00:00',
        })
      : vendor === 'huawei'
        ? generateHuaweiPreConfig({
            companyName: company.name,
            companySlug: company.slug,
            deviceName: device.name,
            deviceIp: device.ip_address,
            model: device.model || '',
            snmpCommunity: body.snmpCommunity ?? device.snmp_community ?? 'consultoria-ro',
            hasGreVpn: Boolean(device.has_gre_vpn),
            greRemoteIp,
            greVpsIp,
            greTunnelIp,
            huaweiTunnelName: body.huaweiTunnelName || 'Tunnel728',
            ftpHost: body.ftpHost || defaultFtpHost,
            ftpPort: Number(body.ftpPort ?? env.pureFtp.serverPort ?? 21),
            ftpUser,
            ftpPassword,
            includeIdentityAndClock: body.includeIdentityAndClock ?? false,
            includeSnmp: body.includeSnmp ?? false,
            includeScheduledBackup: body.includeScheduledBackup ?? true,
            includeGreVpn,
            backupInterval: body.backupInterval || '1d',
          })
        : generateMikrotikPreConfig({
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
          greRemoteIp,
          greVpsIp,
          greVpsTunnelIp,
          greTunnelIp,
          greInterfaceName,
          greRoutes,
          winboxPort: Number(body.winboxPort ?? device.winbox_port ?? 8291),
          sshPort: Number(body.sshPort ?? device.ssh_port ?? 22),
          ftpHost: body.ftpHost || defaultFtpHost,
          ftpPort: Number(body.ftpPort ?? env.pureFtp.serverPort ?? 21),
          ftpUser,
          ftpPassword,
          includeIdentityAndClock: body.includeIdentityAndClock ?? true,
          includeDns: body.includeDns ?? true,
          includeSnmp: body.includeSnmp ?? Boolean(device.snmp_community),
          includeScheduledBackup: body.includeScheduledBackup ?? true,
          includeGreVpn,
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

  let vpsInterfacesConfig = '';
  let vpsInterfacesError = '';
  if (body.includeGreVpn ?? Boolean(device.has_gre_vpn)) {
    try {
      const built = buildDebianInterfacesBlock({
        interfaceName: greInterfaceName || `${company.slug.slice(0, 10)}01`,
        vpsPublicIp: greVpsIp,
        remotePublicIp: greRemoteIp,
        vpsTunnelIp: greVpsTunnelIp,
        mikrotikTunnelIp: greTunnelIp,
        routes: greRoutes,
        companyName: company.name,
        deviceName: device.name,
      });
      vpsInterfacesConfig = built.configText;
    } catch (err) {
      vpsInterfacesError = (err as Error).message;
    }
  }

  res.json({
    ...result,
    vpsInterfacesConfig,
    vpsInterfacesError,
    vpsGreManageEnabled: env.vpsGre.enabled,
  });
});

// POST /api/devices/:id/apply-preconfig (envia e aplica o script pré-config direto no dispositivo via SSH)
devicesRouter.post('/:id/apply-preconfig', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const device = await db('devices').where({ id }).first();
  if (!device) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }

  const body = req.body || {};
  const script = typeof body.script === 'string' ? body.script : '';
  if (!script.trim()) {
    res.status(400).json({ error: 'Script de pré-configuração vazio.' });
    return;
  }

  const brandLower = String(device.brand || '').toLowerCase();
  const isVsol = brandLower.includes('vsol') || brandLower.includes('v-sol');
  const isHuawei = brandLower.includes('huawei');
  const isZte = brandLower.includes('zte');
  const vendor: 'mikrotik' | 'huawei' | 'zte' | 'vsol' =
    body.vendor === 'vsol'
      ? 'vsol'
      : body.vendor === 'huawei'
        ? 'huawei'
        : body.vendor === 'zte'
          ? 'zte'
          : body.vendor === 'mikrotik'
            ? 'mikrotik'
            : isVsol
              ? 'vsol'
              : isHuawei
                ? 'huawei'
                : isZte
                  ? 'zte'
                  : 'mikrotik';

  if (vendor === 'zte') {
    try {
      const company = await db('companies').where({ id: device.company_id }).first();
      if (company) {
        const baseDir = resolveCompanyBackupDir(company);
        const subDir = path.join(baseDir, sanitizeZteFolderName(device.name));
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
          // ignore on non-root dev environments
        }
      }
    } catch {
      // ignore
    }
  }

  const protocol = device.access_protocol === 'telnet' ? 'telnet' : 'ssh';
  const password = decryptSecret(device.password_enc);
  const enablePassword = decryptSecret(device.enable_password_enc);
  const accessPort = Number(device.ssh_port || (protocol === 'telnet' ? 23 : 22));
  const primaryHost = String(device.ip_address || '').trim();
  const greTunnelHost =
    Boolean(device.has_gre_vpn) && device.gre_tunnel_ip
      ? String(device.gre_tunnel_ip).split('/')[0].trim()
      : '';

  const runDeploy = (targetHost: string) =>
    protocol === 'telnet'
      ? deployPreConfigViaTelnet({
          host: targetHost,
          port: accessPort,
          username: String(device.username),
          password,
          enablePassword,
          vendor,
          script,
        })
      : deployPreConfigViaSsh({
          host: targetHost,
          port: accessPort,
          username: String(device.username),
          password,
          enablePassword,
          vendor,
          script,
        });

  try {
    let result;
    try {
      result = await runDeploy(primaryHost);
    } catch (primaryErr) {
      const msg = (primaryErr as Error).message || '';
      const isNetErr =
        msg.includes('Tempo esgotado') ||
        msg.includes('inacessível') ||
        msg.includes('Timeout');
      if (isNetErr && greTunnelHost && greTunnelHost !== primaryHost) {
        result = await runDeploy(greTunnelHost);
      } else {
        throw primaryErr;
      }
    }

    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// POST /api/devices/ssh-discover (testa acesso SSH ou Telnet e busca identity, marca, modelo, versão, SNMP e winbox)
devicesRouter.post('/ssh-discover', async (req: Request, res: Response) => {
  const schema = z.object({
    ipAddress: z.string().min(3, 'Endereço IP é obrigatório'),
    sshPort: z.number().int().min(1).max(65535).optional().default(22),
    protocol: z.enum(['ssh', 'telnet']).optional().default('ssh'),
    username: z.string().min(1, 'Usuário é obrigatório'),
    password: z.string().min(1, 'Senha é obrigatória'),
    enablePassword: z.string().optional().default(''),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados de acesso inválidos.' });
    return;
  }

  try {
    const info =
      parsed.data.protocol === 'telnet'
        ? await discoverDeviceViaTelnet({
            host: parsed.data.ipAddress,
            port: parsed.data.sshPort,
            username: parsed.data.username,
            password: parsed.data.password,
            enablePassword: parsed.data.enablePassword,
          })
        : await discoverDeviceViaSsh({
            host: parsed.data.ipAddress,
            port: parsed.data.sshPort,
            username: parsed.data.username,
            password: parsed.data.password,
          });
    res.json(info);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// POST /api/devices/:id/gre/provision-vps
devicesRouter.post('/:id/gre/provision-vps', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const device = await db('devices').where({ id }).first();
  if (!device) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }
  const company = await db('companies').where({ id: device.company_id }).first();
  const body = req.body || {};

  try {
    const prov = await provisionVpsGreTunnel({
      interfaceName: body.greInterfaceName ?? device.gre_interface_name ?? '',
      vpsPublicIp: body.greVpsIp ?? device.gre_vps_ip ?? env.vpsGre.publicIp,
      remotePublicIp: body.greRemoteIp ?? device.gre_remote_ip ?? '',
      vpsTunnelIp: body.greVpsTunnelIp ?? device.gre_vps_tunnel_ip ?? '',
      mikrotikTunnelIp: body.greTunnelIp ?? device.gre_tunnel_ip ?? '',
      routes: body.greRoutes ?? device.gre_routes ?? '',
      companyName: company?.name,
      deviceName: device.name,
    });

    if (prov.applied) {
      await db('devices')
        .where({ id })
        .update({
          gre_vps_provisioned: true,
          gre_interface_name: prov.interfaceName,
          updated_at: db.fn.now(),
        });

      const effTunnelIp = String(body.greVpsTunnelIp ?? device.gre_vps_tunnel_ip ?? '').trim();
      const effRoutes = String(body.greRoutes ?? device.gre_routes ?? '').trim();
      if (effTunnelIp || effRoutes) {
        await syncGreAllocationInIpam({
          tunnelCidr: effTunnelIp,
          routes: effRoutes,
          label: `GRE ${prov.interfaceName} — ${device.name}`,
          companyId: Number(device.company_id),
          companyName: company?.name || null,
          deviceId: id,
          greInterface: prov.interfaceName,
          notes: device.gre_remote_ip ? `Peer remoto: ${device.gre_remote_ip}` : '',
        });
      }
    }

    res.json(prov);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// DELETE /api/devices/:id/gre/provision-vps
devicesRouter.delete('/:id/gre/provision-vps', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const device = await db('devices').where({ id }).first();
  if (!device || !device.gre_interface_name) {
    res.status(404).json({ error: 'Túnel GRE não configurado para este dispositivo.' });
    return;
  }

  try {
    const result = await removeVpsGreTunnel(device.gre_interface_name);
    await db('devices')
      .where({ id })
      .update({ gre_vps_provisioned: false, updated_at: db.fn.now() });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
