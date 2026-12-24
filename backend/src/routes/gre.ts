import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  buildDebianInterfacesBlock,
  computePeerTunnelIp,
  listVpsGreTunnels,
  provisionVpsGreTunnel,
  removeVpsGreTunnel,
} from '../services/vpsGreService';
import { env } from '../config/env';
import {
  releaseGreAllocationByInterface,
  syncGreAllocationInIpam,
} from '../services/ipamService';

export const greRouter = Router();
greRouter.use(requireAuth);

// GET /api/gre/tunnels
greRouter.get('/tunnels', async (_req: Request, res: Response) => {
  const data = await listVpsGreTunnels();
  res.json(data);
});

// POST /api/gre/preview
greRouter.post('/preview', async (req: Request, res: Response) => {
  const body = req.body || {};
  try {
    const built = buildDebianInterfacesBlock({
      interfaceName: body.interfaceName || '',
      vpsPublicIp: body.vpsPublicIp || env.vpsGre.publicIp,
      remotePublicIp: body.remotePublicIp || '',
      vpsTunnelIp: body.vpsTunnelIp || '',
      routes: body.routes || '',
      companyName: body.companyName || 'Avulso',
      deviceName: body.deviceName || '',
    });
    res.json({
      ...built,
      suggestedMikrotikIp: computePeerTunnelIp(body.vpsTunnelIp || ''),
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// POST /api/gre/tunnels (provision standalone tunnel on VPS)
greRouter.post('/tunnels', async (req: Request, res: Response) => {
  const body = req.body || {};
  try {
    const result = await provisionVpsGreTunnel({
      interfaceName: body.interfaceName || '',
      vpsPublicIp: body.vpsPublicIp || env.vpsGre.publicIp,
      remotePublicIp: body.remotePublicIp || '',
      vpsTunnelIp: body.vpsTunnelIp || '',
      routes: body.routes || '',
      companyName: body.companyName || 'Manual',
      deviceName: body.deviceName || '',
    });
    if (body.vpsTunnelIp || body.routes) {
      await syncGreAllocationInIpam({
        tunnelCidr: String(body.vpsTunnelIp || ''),
        routes: String(body.routes || ''),
        label: `GRE ${String(body.interfaceName || '').trim().toLowerCase()}${
          body.companyName ? ` — ${String(body.companyName).trim()}` : ''
        }`,
        companyName: body.companyName ? String(body.companyName).trim() : null,
        greInterface: String(body.interfaceName || '').trim().toLowerCase() || null,
        notes: body.remotePublicIp ? `Peer remoto: ${String(body.remotePublicIp).trim()}` : '',
      });
    }
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// DELETE /api/gre/tunnels/:iface
greRouter.delete('/tunnels/:iface', async (req: Request, res: Response) => {
  try {
    const iface = String(req.params.iface);
    const result = await removeVpsGreTunnel(iface);
    await releaseGreAllocationByInterface(iface);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
