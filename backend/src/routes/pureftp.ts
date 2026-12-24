import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { requireAuth } from '../middleware/auth';
import { encryptSecret } from '../utils/crypto';
import {
  deletePureFtpUser,
  getPureFtpConfigSummary,
  listPureFtpUsers,
  testPureFtpConnection,
  togglePureFtpUserStatus,
  upsertPureFtpUser,
} from '../services/pureFtpService';
import { scanBackups } from '../services/backupScannerService';
import {
  getBackupRetentionConfig,
  runBackupRetentionCleanup,
  saveBackupRetentionConfig,
} from '../services/backupRetentionService';

export const pureFtpRouter = Router();
pureFtpRouter.use(requireAuth);

const upsertSchema = z.object({
  username: z
    .string()
    .min(2, 'Usuário FTP obrigatório')
    .max(16, 'Usuário FTP deve ter no máximo 16 caracteres'),
  password: z.string().optional(),
  directory: z.string().min(1, 'Diretório obrigatório').max(128, 'Diretório deve ter no máximo 128 caracteres'),
  status: z.enum(['1', '0']).optional().default('1'),
  comment: z.string().optional().default(''),
});

// GET /api/pureftp/status
pureFtpRouter.get('/status', async (_req: Request, res: Response) => {
  const connection = await testPureFtpConnection();
  res.json({
    config: getPureFtpConfigSummary(),
    connection,
  });
});

// GET /api/pureftp/users
pureFtpRouter.get('/users', async (_req: Request, res: Response) => {
  try {
    const users = await listPureFtpUsers();
    // Never expose raw password in the general users listing
    res.json(users.map(({ cleartextPassword: _omit, ...rest }) => rest));
  } catch (err) {
    res.status(502).json({
      error: `Erro ao consultar usuários no Pure-FTPd MySQL: ${(err as Error).message}`,
    });
  }
});

// POST /api/pureftp/users
pureFtpRouter.post('/users', async (req: Request, res: Response) => {
  const parsed = upsertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }
  try {
    const result = await upsertPureFtpUser(parsed.data);
    res.status(201).json({ message: 'Usuário FTP salvo com sucesso.', ...result });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

// PATCH /api/pureftp/users/:username/status
pureFtpRouter.patch('/users/:username/status', async (req: Request, res: Response) => {
  const status = req.body?.status === '0' ? '0' : '1';
  try {
    await togglePureFtpUserStatus(String(req.params.username), status);
    res.json({ message: 'Status atualizado.', status });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

// DELETE /api/pureftp/users/:username
pureFtpRouter.delete('/users/:username', async (req: Request, res: Response) => {
  try {
    await deletePureFtpUser(String(req.params.username));
    res.json({ message: 'Usuário FTP removido.' });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

// POST /api/pureftp/scan-backups
pureFtpRouter.post('/scan-backups', async (_req: Request, res: Response) => {
  const summary = await scanBackups();
  res.json(summary);
});

// GET /api/pureftp/retention
pureFtpRouter.get('/retention', async (_req: Request, res: Response) => {
  const cfg = await getBackupRetentionConfig();
  res.json(cfg);
});

// PUT /api/pureftp/retention
pureFtpRouter.put('/retention', async (req: Request, res: Response) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    retentionDays: z.number().int().min(1).max(3650).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Configuração inválida.' });
    return;
  }
  const saved = await saveBackupRetentionConfig(parsed.data);
  res.json(saved);
});

// POST /api/pureftp/retention/run (dryRun: true apenas simula; dryRun: false apaga de fato)
pureFtpRouter.post('/retention/run', async (req: Request, res: Response) => {
  const dryRun = Boolean(req.body?.dryRun);
  const retentionDaysOverride = req.body?.retentionDays
    ? Number(req.body.retentionDays)
    : undefined;
  const summary = await runBackupRetentionCleanup({
    dryRun,
    retentionDaysOverride,
    scheduled: false,
  });
  res.json(summary);
});

// POST /api/pureftp/import-companies (importa contas existentes do pureftpd.ftpd como empresas)
pureFtpRouter.post('/import-companies', async (_req: Request, res: Response) => {
  try {
    const ftpUsers = await listPureFtpUsers();
    let imported = 0;
    let skipped = 0;

    for (const u of ftpUsers) {
      const existing = await db('companies')
        .where({ ftp_username: u.username })
        .orWhere({ slug: u.username.toLowerCase() })
        .first();

      if (existing) {
        // If cleartext mode and company has no saved FTP password yet, sync it cleanly
        if (!existing.ftp_password_enc && u.cleartextPassword) {
          await db('companies')
            .where({ id: existing.id })
            .update({
              ftp_password_enc: encryptSecret(u.cleartextPassword),
              updated_at: db.fn.now(),
            });
        }
        skipped++;
        continue;
      }

      const displayName = u.comment?.trim()
        ? u.comment.replace(/^Empresa:\s*/i, '').trim()
        : u.username.toUpperCase();
      const slugBase = u.username.toLowerCase().replace(/[^a-z0-9_]/g, '_');
      let slug = slugBase || `ftp_${Date.now()}`;
      let suffix = 1;
      while (await db('companies').where({ slug }).first()) {
        slug = `${slugBase}_${suffix++}`;
      }

      await db('companies').insert({
        name: displayName,
        slug,
        ftp_username: u.username,
        ftp_password_enc: u.cleartextPassword
          ? encryptSecret(u.cleartextPassword)
          : null,
        ftp_directory: u.directory,
        ftp_synced: u.source === 'mysql',
        notes: 'Importado automaticamente da tabela pureftpd.ftpd',
        created_at: db.fn.now(),
        updated_at: db.fn.now(),
      });
      imported++;
    }

    res.json({
      totalFound: ftpUsers.length,
      imported,
      skipped,
    });
  } catch (err) {
    res.status(502).json({
      error: `Erro ao importar contas do Pure-FTPd: ${(err as Error).message}`,
    });
  }
});
