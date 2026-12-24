import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  getDeviceAdvisoryDetail,
  getMikrotikAdvisorOverview,
  syncMikrotikChangelogs,
} from '../services/mikrotikAdvisoryService';

export const mikrotikAdvisorRouter = Router();
mikrotikAdvisorRouter.use(requireAuth);

// GET /api/mikrotik-advisor/overview
mikrotikAdvisorRouter.get('/overview', async (_req: Request, res: Response) => {
  const overview = await getMikrotikAdvisorOverview();
  res.json(overview);
});

// POST /api/mikrotik-advisor/sync
mikrotikAdvisorRouter.post('/sync', async (_req: Request, res: Response) => {
  const syncResult = await syncMikrotikChangelogs();
  const overview = await getMikrotikAdvisorOverview();
  res.json({ syncResult, ...overview });
});

// GET /api/mikrotik-advisor/device/:id
mikrotikAdvisorRouter.get('/device/:id', async (req: Request, res: Response) => {
  const deviceId = Number(req.params.id);
  const detail = await getDeviceAdvisoryDetail(deviceId);
  if (!detail) {
    res.status(404).json({ error: 'Dispositivo não encontrado.' });
    return;
  }
  res.json(detail);
});
