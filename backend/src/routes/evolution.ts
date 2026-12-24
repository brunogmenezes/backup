import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { requireAuth } from '../middleware/auth';
import {
  checkEvolutionConnection,
  fetchEvolutionGroups,
  getEvolutionConfig,
  runOverdueBackupAlerts,
  saveEvolutionConfig,
  sendEvolutionMessage,
} from '../services/evolutionService';

export const evolutionRouter = Router();
evolutionRouter.use(requireAuth);

const configSchema = z.object({
  enabled: z.boolean().optional(),
  baseUrl: z.string().optional(),
  apiKey: z.string().optional(),
  instanceName: z.string().optional(),
  defaultRecipientId: z.string().optional(),
  notifyOffline: z.boolean().optional(),
  notifySshChanges: z.boolean().optional(),
  notifyBackupOverdue: z.boolean().optional(),
  backupOverdueDays: z.number().int().min(1).max(90).optional(),
  ignoreSslErrors: z.boolean().optional(),
});

// GET /api/evolution/config
evolutionRouter.get('/config', async (_req: Request, res: Response) => {
  const cfg = await getEvolutionConfig();
  res.json({
    enabled: cfg.enabled,
    baseUrl: cfg.baseUrl,
    hasApiKey: Boolean(cfg.apiKey),
    apiKeyMasked: cfg.apiKey
      ? `${cfg.apiKey.slice(0, 4)}${'•'.repeat(Math.max(4, Math.min(16, cfg.apiKey.length - 4)))}`
      : '',
    instanceName: cfg.instanceName,
    defaultRecipientId: cfg.defaultRecipientId,
    notifyOffline: cfg.notifyOffline,
    notifySshChanges: cfg.notifySshChanges,
    notifyBackupOverdue: cfg.notifyBackupOverdue,
    backupOverdueDays: cfg.backupOverdueDays,
    ignoreSslErrors: cfg.ignoreSslErrors,
  });
});

// PUT /api/evolution/config
evolutionRouter.put('/config', async (req: Request, res: Response) => {
  const parsed = configSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const saved = await saveEvolutionConfig(parsed.data);
  const status = await checkEvolutionConnection();
  res.json({
    message: 'Configurações da Evolution API salvas.',
    config: {
      enabled: saved.enabled,
      baseUrl: saved.baseUrl,
      hasApiKey: Boolean(saved.apiKey),
      instanceName: saved.instanceName,
      defaultRecipientId: saved.defaultRecipientId,
      notifyOffline: saved.notifyOffline,
      notifySshChanges: saved.notifySshChanges,
      notifyBackupOverdue: saved.notifyBackupOverdue,
      backupOverdueDays: saved.backupOverdueDays,
      ignoreSslErrors: saved.ignoreSslErrors,
    },
    connection: status,
  });
});

// POST /api/evolution/status (valida se a instância está conectada — aceita override antes de salvar)
evolutionRouter.post('/status', async (req: Request, res: Response) => {
  const body = req.body || {};
  const status = await checkEvolutionConnection({
    baseUrl: typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl : undefined,
    apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey : undefined,
    instanceName:
      typeof body.instanceName === 'string' && body.instanceName.trim()
        ? body.instanceName
        : undefined,
    ignoreSslErrors:
      typeof body.ignoreSslErrors === 'boolean' ? body.ignoreSslErrors : undefined,
  });
  res.json(status);
});

// GET /api/evolution/groups (busca todos os grupos WhatsApp da instância)
evolutionRouter.get('/groups', async (_req: Request, res: Response) => {
  try {
    const groups = await fetchEvolutionGroups();
    res.json(groups);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// POST /api/evolution/test-message
evolutionRouter.post('/test-message', async (req: Request, res: Response) => {
  const recipientId = String(req.body?.recipientId || '').trim();
  if (!recipientId) {
    res.status(400).json({ error: 'Informe o número ou ID do grupo WhatsApp para teste.' });
    return;
  }

  const nowStr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const text = [
    `✅ *NetSolutions — Teste de Integração Evolution API*`,
    `A comunicação com o WhatsApp está funcionando corretamente!`,
    `🕒 ${nowStr}`,
  ].join('\n');

  const result = await sendEvolutionMessage({
    recipientId,
    text,
    alertType: 'test',
    bypassEnabledCheck: true,
  });

  if (!result.sent) {
    res.status(400).json({ error: result.error || 'Falha ao enviar mensagem de teste.' });
    return;
  }

  res.json({ message: `Mensagem de teste enviada para ${recipientId}!` });
});

// POST /api/evolution/run-backup-alerts (dispara verificação/alertas de backups atrasados ou sem fazer agora)
evolutionRouter.post('/run-backup-alerts', async (req: Request, res: Response) => {
  const force = Boolean(req.body?.force);
  const summary = await runOverdueBackupAlerts(force);
  res.json(summary);
});

// GET /api/evolution/logs
evolutionRouter.get('/logs', async (_req: Request, res: Response) => {
  const rows = await db('alert_logs').orderBy('id', 'desc').limit(50);
  res.json(
    rows.map((r) => ({
      id: Number(r.id),
      companyId: r.company_id ? Number(r.company_id) : null,
      deviceId: r.device_id ? Number(r.device_id) : null,
      alertType: String(r.alert_type),
      recipientId: String(r.recipient_id),
      message: String(r.message),
      status: String(r.status),
      errorMessage: r.error_message ? String(r.error_message) : null,
      sentAt: String(r.sent_at),
    }))
  );
});
