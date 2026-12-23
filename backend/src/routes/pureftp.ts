import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import {
  deletePureFtpUser,
  getPureFtpConfigSummary,
  listPureFtpUsers,
  testPureFtpConnection,
  togglePureFtpUserStatus,
  upsertPureFtpUser,
} from '../services/pureFtpService';
import { scanBackups } from '../services/backupScannerService';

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
    res.json(users);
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
