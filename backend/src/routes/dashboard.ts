import { Router, Request, Response } from 'express';
import { db } from '../db/connection';
import { requireAuth } from '../middleware/auth';
import { getPureFtpConfigSummary } from '../services/pureFtpService';
import { checkAllHeartbeats } from '../services/heartbeatService';
import {
  auditAllDevicesViaSsh,
  serializeSshCheckRow,
} from '../services/sshAuditService';
import { getBriefAdvisoriesForDevices } from '../services/mikrotikAdvisoryService';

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

  const unseenChecksRows = await db('device_ssh_checks')
    .select(
      'device_ssh_checks.*',
      'devices.name as device_name',
      'devices.ip_address as device_ip',
      'companies.name as company_name'
    )
    .join('devices', 'device_ssh_checks.device_id', 'devices.id')
    .join('companies', 'device_ssh_checks.company_id', 'companies.id')
    .where('device_ssh_checks.status', 'changed')
    .andWhere('device_ssh_checks.alert_acknowledged', false)
    .orderBy('device_ssh_checks.id', 'desc')
    .limit(15);

  const unseenChangeAlerts = unseenChecksRows.map((row) => {
    const parsed = serializeSshCheckRow(row);
    return {
      ...parsed,
      deviceName: String(row.device_name),
      deviceIp: String(row.device_ip),
      companyName: String(row.company_name),
    };
  });

  const firmwareAdvisories = await getBriefAdvisoriesForDevices(devices);
  let mikrotikVulnerableCount = 0;
  let mikrotikOutdatedCount = 0;
  let latestRouterOsV7: string | null = null;
  let latestRouterOsV6: string | null = null;

  for (const adv of Object.values(firmwareAdvisories)) {
    if (adv.status === 'vulnerable') mikrotikVulnerableCount++;
    else if (adv.status === 'outdated') mikrotikOutdatedCount++;
    if (!adv.isLegacyV6 && adv.latestBranchVersion && !latestRouterOsV7) {
      latestRouterOsV7 = adv.latestBranchVersion;
    }
    if (adv.isLegacyV6 && adv.latestBranchVersion && !latestRouterOsV6) {
      latestRouterOsV6 = adv.latestBranchVersion;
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
      unseenChangeCount: unseenChangeAlerts.length,
      mikrotikVulnerableCount,
      mikrotikOutdatedCount,
      latestRouterOsV7,
      latestRouterOsV6,
    },
    pureFtp: getPureFtpConfigSummary(),
    offlineDevices: offlineDevices.slice(0, 12),
    unseenChangeAlerts,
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

// POST /api/dashboard/ssh-audit-all
dashboardRouter.post('/ssh-audit-all', async (_req: Request, res: Response) => {
  const summary = await auditAllDevicesViaSsh('manual');
  res.json(summary);
});
