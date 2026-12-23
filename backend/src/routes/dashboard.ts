import { Router, Request, Response } from 'express';
import { db } from '../db/connection';
import { requireAuth } from '../middleware/auth';
import { getPureFtpConfigSummary } from '../services/pureFtpService';
import { checkAllHeartbeats } from '../services/heartbeatService';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get('/', async (_req: Request, res: Response) => {
  const companies = await db('companies').orderBy('name', 'asc');
  const devices = await db('devices')
    .select('devices.*', 'companies.name as company_name', 'companies.slug as company_slug')
    .join('companies', 'devices.company_id', 'companies.id')
    .orderBy('devices.updated_at', 'desc');

  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;

  let backupOk = 0;
  let backupWarning = 0;
  let backupCritical = 0;
  let backupNever = 0;
  let mikrotikCount = 0;
  let greCount = 0;
  let onlineCount = 0;
  let offlineCount = 0;
  let unknownCount = 0;

  const offlineDevices: Array<{
    id: number;
    companyId: number;
    companyName: string;
    name: string;
    targetIp: string;
    hasGreVpn: boolean;
    lastPingAt: string | null;
  }> = [];

  const alerts: Array<{
    id: number;
    companyId: number;
    companyName: string;
    name: string;
    ipAddress: string;
    brand: string;
    model: string;
    lastBackupAt: string | null;
    status: 'warning' | 'critical' | 'never';
  }> = [];

  for (const d of devices) {
    if (String(d.brand || '').toLowerCase().includes('mikrotik')) mikrotikCount++;
    if (Boolean(d.has_gre_vpn)) greCount++;

    if (d.is_online === null || d.is_online === undefined) {
      unknownCount++;
    } else if (Boolean(d.is_online)) {
      onlineCount++;
    } else {
      offlineCount++;
      offlineDevices.push({
        id: d.id,
        companyId: d.company_id,
        companyName: d.company_name,
        name: d.name,
        targetIp: d.last_ping_target || d.ip_address,
        hasGreVpn: Boolean(d.has_gre_vpn),
        lastPingAt: d.last_ping_at || null,
      });
    }

    if (!d.last_backup_at) {
      backupNever++;
      alerts.push({
        id: d.id,
        companyId: d.company_id,
        companyName: d.company_name,
        name: d.name,
        ipAddress: d.ip_address,
        brand: d.brand,
        model: d.model,
        lastBackupAt: null,
        status: 'never',
      });
    } else {
      const ageDays = (now - new Date(d.last_backup_at).getTime()) / DAY_MS;
      if (ageDays <= 2) {
        backupOk++;
      } else if (ageDays <= 7) {
        backupWarning++;
        alerts.push({
          id: d.id,
          companyId: d.company_id,
          companyName: d.company_name,
          name: d.name,
          ipAddress: d.ip_address,
          brand: d.brand,
          model: d.model,
          lastBackupAt: d.last_backup_at,
          status: 'warning',
        });
      } else {
        backupCritical++;
        alerts.push({
          id: d.id,
          companyId: d.company_id,
          companyName: d.company_name,
          name: d.name,
          ipAddress: d.ip_address,
          brand: d.brand,
          model: d.model,
          lastBackupAt: d.last_backup_at,
          status: 'critical',
        });
      }
    }
  }

  res.json({
    stats: {
      totalCompanies: companies.length,
      totalDevices: devices.length,
      mikrotikCount,
      greCount,
      backupOk,
      backupWarning,
      backupCritical,
      backupNever,
      onlineCount,
      offlineCount,
      unknownCount,
    },
    pureFtp: getPureFtpConfigSummary(),
    offlineDevices: offlineDevices.slice(0, 12),
    alerts: alerts.slice(0, 12),
    recentCompanies: companies.slice(0, 6).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      ftpUsername: c.ftp_username,
      ftpSynced: Boolean(c.ftp_synced),
      deviceCount: devices.filter((d) => d.company_id === c.id).length,
    })),
  });
});

// POST /api/dashboard/ping-all
dashboardRouter.post('/ping-all', async (_req: Request, res: Response) => {
  const summary = await checkAllHeartbeats();
  res.json(summary);
});
