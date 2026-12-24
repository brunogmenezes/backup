import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'fs';
import path from 'path';
import { env } from './config/env';
import { runMigrations } from './db/migrate';
import { authRouter } from './routes/auth';
import { dashboardRouter } from './routes/dashboard';
import { companiesRouter } from './routes/companies';
import { devicesRouter } from './routes/devices';
import { pureFtpRouter } from './routes/pureftp';
import { greRouter } from './routes/gre';
import { evolutionRouter } from './routes/evolution';
import { ipamRouter } from './routes/ipam';
import { mikrotikAdvisorRouter } from './routes/mikrotikAdvisor';
import { scanBackups } from './services/backupScannerService';
import { checkAllHeartbeats } from './services/heartbeatService';
import { auditAllDevicesViaSsh } from './services/sshAuditService';
import { runOverdueBackupAlerts } from './services/evolutionService';
import { runBackupRetentionCleanup } from './services/backupRetentionService';
import { syncMikrotikChangelogs } from './services/mikrotikAdvisoryService';
import { attachWebTerminalServer } from './services/webTerminalService';
import { runScheduledVsolBackups } from './services/forceBackupService';
import { importDiscoveredUsesToIpam } from './services/ipamService';

async function bootstrap() {
  await runMigrations();

  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin: env.nodeEnv === 'production' ? true : env.corsOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  // Healthcheck
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      appName: env.appName,
      dbClient: env.db.client,
      pureFtpMode: env.pureFtp.enabled ? 'mysql' : 'local',
      timestamp: new Date().toISOString(),
    });
  });

  // API routes
  app.use('/api/auth', authRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/companies', companiesRouter);
  app.use('/api/devices', devicesRouter);
  app.use('/api/pureftp', pureFtpRouter);
  app.use('/api/gre', greRouter);
  app.use('/api/evolution', evolutionRouter);
  app.use('/api/ipam', ipamRouter);
  app.use('/api/mikrotik-advisor', mikrotikAdvisorRouter);

  // Serve built frontend in production (single container / PM2 VPS deploy)
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  // Global error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  });

  // Initial backup scan + periodic interval
  scanBackups().catch((err) => console.error('[BackupScanner]', err));
  if (env.backup.scanIntervalMinutes > 0) {
    setInterval(() => {
      scanBackups().catch((err) => console.error('[BackupScanner]', err));
    }, env.backup.scanIntervalMinutes * 60 * 1000);
  }

  // Gentle periodic ICMP heartbeat (1 packet per device every N minutes)
  if (env.heartbeat.intervalMinutes > 0) {
    setTimeout(() => {
      checkAllHeartbeats().catch((err) => console.error('[Heartbeat]', err));
    }, 5000);
    setInterval(() => {
      checkAllHeartbeats().catch((err) => console.error('[Heartbeat]', err));
    }, env.heartbeat.intervalMinutes * 60 * 1000);
  }

  // Periodic SSH asset/firmware audit & change detection (default every 6h)
  if (env.sshAudit.intervalMinutes > 0) {
    setInterval(() => {
      auditAllDevicesViaSsh('scheduled').catch((err) =>
        console.error('[SshAudit]', err)
      );
    }, env.sshAudit.intervalMinutes * 60 * 1000);
  }

  // Periodic overdue/missing backup alerts via Evolution API (checks every 6h, 24h cooldown per device)
  setInterval(() => {
    runOverdueBackupAlerts(false).catch((err) =>
      console.error('[BackupAlerts]', err)
    );
  }, 6 * 60 * 60 * 1000);

  // Periodic automatic cleanup of old backups (checks every 12h; runs only when enabled in DB; always keeps latest day per device)
  setInterval(() => {
    runBackupRetentionCleanup({ dryRun: false, scheduled: true }).catch((err) =>
      console.error('[BackupRetention]', err)
    );
  }, 12 * 60 * 60 * 1000);

  // Periodic MikroTik RouterOS Stable RSS & Changelogs sync (initial 10s after boot + every 6h)
  setTimeout(() => {
    syncMikrotikChangelogs().catch((err) =>
      console.error('[MikrotikAdvisor]', err)
    );
  }, 10000);
  setInterval(() => {
    syncMikrotikChangelogs().catch((err) =>
      console.error('[MikrotikAdvisor]', err)
    );
  }, 6 * 60 * 60 * 1000);

  // Auto-document existing GRE tunnels & routes into IPAM (creating at least /24 prefixes automatically)
  setTimeout(() => {
    importDiscoveredUsesToIpam()
      .then((res) => {
        if (res.createdPrefixes > 0 || res.imported > 0) {
          console.log(
            `[IPAM AutoSync] ${res.createdPrefixes} rede(s) /24+ criada(s), ${res.imported} túnel(is)/rota(s) documentado(s).`
          );
        }
      })
      .catch((err) => console.error('[IPAM AutoSync]', err));
  }, 8000);

  // Periodic automatic Pull Backup for VSOL OLTs (checks every 12h; runs if last backup > 20h old)
  setTimeout(() => {
    runScheduledVsolBackups().catch((err) =>
      console.error('[VsolBackup]', err)
    );
  }, 45000);
  setInterval(() => {
    runScheduledVsolBackups().catch((err) =>
      console.error('[VsolBackup]', err)
    );
  }, 12 * 60 * 60 * 1000);

  const httpServer = http.createServer(app);
  attachWebTerminalServer(httpServer);

  httpServer.listen(env.port, () => {
    console.log(
      `[NetSolutions] API + WebTerminal rodando em http://localhost:${env.port} (DB: ${env.db.client}, Pure-FTPd: ${env.pureFtp.enabled ? 'MySQL' : 'Local'})`
    );
  });
}

bootstrap().catch((err) => {
  console.error('[NetSolutions] Falha crítica ao iniciar:', err);
  process.exit(1);
});
