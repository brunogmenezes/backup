import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { requireAuth } from '../middleware/auth';
import {
  getAvailableGreSuggestions,
  getIpamPrefixDetail,
  importDiscoveredUsesToIpam,
  listIpamPrefixes,
  parseCidr,
  rangesOverlap,
} from '../services/ipamService';

export const ipamRouter = Router();
ipamRouter.use(requireAuth);

const prefixSchema = z.object({
  cidr: z.string().min(7, 'Informe a rede em formato CIDR (ex: 172.16.0.0/24).'),
  name: z.string().min(2, 'Informe o nome da rede/bloco.'),
  role: z.enum(['gre', 'management', 'loopback', 'p2p', 'clients', 'other']).default('gre'),
  defaultSubnetMask: z.number().int().min(24).max(32).default(30),
  companyId: z.number().int().positive().nullable().optional(),
  vlan: z.string().max(40).optional().default(''),
  description: z.string().optional().default(''),
});

const allocationSchema = z.object({
  prefixId: z.number().int().positive(),
  cidr: z.string().min(7, 'Informe o IP ou sub-rede em formato CIDR.'),
  status: z.enum(['active', 'reserved', 'deprecated']).default('active'),
  label: z.string().min(2, 'Informe a identificação/documentação do uso.'),
  companyId: z.number().int().positive().nullable().optional(),
  deviceId: z.number().int().positive().nullable().optional(),
  greInterface: z.string().max(32).optional().default(''),
  notes: z.string().optional().default(''),
});

// GET /api/ipam/prefixes
ipamRouter.get('/prefixes', async (req: Request, res: Response) => {
  const role = req.query.role ? String(req.query.role) : undefined;
  const search = req.query.search ? String(req.query.search) : undefined;
  const list = await listIpamPrefixes({ role, search });
  res.json(list);
});

// GET /api/ipam/gre-suggestions?mask=30&prefixId=...
ipamRouter.get('/gre-suggestions', async (req: Request, res: Response) => {
  const maskParam = req.query.mask ? Number(req.query.mask) : undefined;
  const mask = maskParam === 30 || maskParam === 31 ? maskParam : undefined;
  const prefixId = req.query.prefixId ? Number(req.query.prefixId) : undefined;
  const suggestions = await getAvailableGreSuggestions({ mask, prefixId });
  res.json(suggestions);
});

// POST /api/ipam/sync-discovered
ipamRouter.post('/sync-discovered', async (_req: Request, res: Response) => {
  const result = await importDiscoveredUsesToIpam();
  res.json(result);
});

// GET /api/ipam/prefixes/:id
ipamRouter.get('/prefixes/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const mask = req.query.mask ? Number(req.query.mask) : undefined;
  const detail = await getIpamPrefixDetail(id, mask);
  if (!detail) {
    res.status(404).json({ error: 'Rede/prefixo não encontrado.' });
    return;
  }
  res.json(detail);
});

// POST /api/ipam/prefixes
ipamRouter.post('/prefixes', async (req: Request, res: Response) => {
  const parsedBody = prefixSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: parsedBody.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  let cidrInfo;
  try {
    cidrInfo = parseCidr(parsedBody.data.cidr, 'Rede CIDR');
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  // Prevent overlapping registered prefixes
  const existingPrefixes = await db('ipam_prefixes').select('id', 'cidr', 'network_int', 'broadcast_int');
  const overlap = existingPrefixes.find((p) =>
    rangesOverlap(
      cidrInfo.networkInt,
      cidrInfo.broadcastInt,
      Number(p.network_int),
      Number(p.broadcast_int)
    )
  );
  if (overlap) {
    res.status(409).json({
      error: `A rede ${cidrInfo.cidr} sobrepõe o prefixo já cadastrado ${overlap.cidr}.`,
    });
    return;
  }

  const defaultMask = Math.max(cidrInfo.prefixLen, parsedBody.data.defaultSubnetMask);

  const [insertedId] = await db('ipam_prefixes').insert({
    cidr: cidrInfo.cidr,
    network_int: cidrInfo.networkInt,
    broadcast_int: cidrInfo.broadcastInt,
    prefix_len: cidrInfo.prefixLen,
    name: parsedBody.data.name.trim(),
    role: parsedBody.data.role,
    default_subnet_mask: defaultMask,
    company_id: parsedBody.data.companyId ?? null,
    vlan: parsedBody.data.vlan.trim() || null,
    description: parsedBody.data.description.trim() || null,
    created_at: db.fn.now(),
    updated_at: db.fn.now(),
  });

  const detail = await getIpamPrefixDetail(insertedId);
  res.status(201).json(detail);
});

// PUT /api/ipam/prefixes/:id
ipamRouter.put('/prefixes/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('ipam_prefixes').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Rede/prefixo não encontrado.' });
    return;
  }

  const parsedBody = prefixSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: parsedBody.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  let cidrInfo;
  try {
    cidrInfo = parseCidr(parsedBody.data.cidr, 'Rede CIDR');
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  const others = await db('ipam_prefixes')
    .whereNot({ id })
    .select('id', 'cidr', 'network_int', 'broadcast_int');
  const overlap = others.find((p) =>
    rangesOverlap(
      cidrInfo.networkInt,
      cidrInfo.broadcastInt,
      Number(p.network_int),
      Number(p.broadcast_int)
    )
  );
  if (overlap) {
    res.status(409).json({
      error: `A rede ${cidrInfo.cidr} sobrepõe o prefixo já cadastrado ${overlap.cidr}.`,
    });
    return;
  }

  const defaultMask = Math.max(cidrInfo.prefixLen, parsedBody.data.defaultSubnetMask);

  await db('ipam_prefixes')
    .where({ id })
    .update({
      cidr: cidrInfo.cidr,
      network_int: cidrInfo.networkInt,
      broadcast_int: cidrInfo.broadcastInt,
      prefix_len: cidrInfo.prefixLen,
      name: parsedBody.data.name.trim(),
      role: parsedBody.data.role,
      default_subnet_mask: defaultMask,
      company_id: parsedBody.data.companyId ?? null,
      vlan: parsedBody.data.vlan.trim() || null,
      description: parsedBody.data.description.trim() || null,
      updated_at: db.fn.now(),
    });

  const detail = await getIpamPrefixDetail(id);
  res.json(detail);
});

// DELETE /api/ipam/prefixes/:id
ipamRouter.delete('/prefixes/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('ipam_prefixes').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Rede/prefixo não encontrado.' });
    return;
  }
  await db('ipam_prefixes').where({ id }).delete();
  res.json({ deleted: true });
});

// POST /api/ipam/allocations
ipamRouter.post('/allocations', async (req: Request, res: Response) => {
  const parsedBody = allocationSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: parsedBody.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const prefix = await db('ipam_prefixes').where({ id: parsedBody.data.prefixId }).first();
  if (!prefix) {
    res.status(404).json({ error: 'Rede/prefixo pai não encontrado.' });
    return;
  }

  let cidrInfo;
  try {
    cidrInfo = parseCidr(parsedBody.data.cidr, 'Sub-rede/IP');
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  if (
    cidrInfo.networkInt < Number(prefix.network_int) ||
    cidrInfo.broadcastInt > Number(prefix.broadcast_int)
  ) {
    res.status(400).json({
      error: `O bloco ${cidrInfo.cidr} está fora da rede pai ${prefix.cidr}.`,
    });
    return;
  }

  const existingAllocs = await db('ipam_allocations')
    .where({ prefix_id: prefix.id })
    .whereNot({ status: 'deprecated' });
  const conflict = existingAllocs.find((a) =>
    rangesOverlap(
      cidrInfo.networkInt,
      cidrInfo.broadcastInt,
      Number(a.network_int),
      Number(a.broadcast_int)
    )
  );
  if (conflict && parsedBody.data.status !== 'deprecated') {
    res.status(409).json({
      error: `Conflito de IP: o bloco ${cidrInfo.cidr} sobrepõe "${conflict.cidr}" (${conflict.label}).`,
    });
    return;
  }

  const [insertedId] = await db('ipam_allocations').insert({
    prefix_id: prefix.id,
    cidr: cidrInfo.cidr,
    network_int: cidrInfo.networkInt,
    broadcast_int: cidrInfo.broadcastInt,
    prefix_len: cidrInfo.prefixLen,
    status: parsedBody.data.status,
    label: parsedBody.data.label.trim(),
    company_id: parsedBody.data.companyId ?? null,
    device_id: parsedBody.data.deviceId ?? null,
    gre_interface: parsedBody.data.greInterface.trim().toLowerCase() || null,
    notes: parsedBody.data.notes.trim() || null,
    created_at: db.fn.now(),
    updated_at: db.fn.now(),
  });

  const created = await db('ipam_allocations').where({ id: insertedId }).first();
  res.status(201).json(created);
});

// PUT /api/ipam/allocations/:id
ipamRouter.put('/allocations/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('ipam_allocations').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Alocação não encontrada.' });
    return;
  }

  const parsedBody = allocationSchema.safeParse({
    ...req.body,
    prefixId: Number(req.body?.prefixId || existing.prefix_id),
  });
  if (!parsedBody.success) {
    res.status(400).json({ error: parsedBody.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const prefix = await db('ipam_prefixes').where({ id: parsedBody.data.prefixId }).first();
  if (!prefix) {
    res.status(404).json({ error: 'Rede/prefixo pai não encontrado.' });
    return;
  }

  let cidrInfo;
  try {
    cidrInfo = parseCidr(parsedBody.data.cidr, 'Sub-rede/IP');
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  if (
    cidrInfo.networkInt < Number(prefix.network_int) ||
    cidrInfo.broadcastInt > Number(prefix.broadcast_int)
  ) {
    res.status(400).json({
      error: `O bloco ${cidrInfo.cidr} está fora da rede pai ${prefix.cidr}.`,
    });
    return;
  }

  const others = await db('ipam_allocations')
    .where({ prefix_id: prefix.id })
    .whereNot({ id })
    .whereNot({ status: 'deprecated' });
  const conflict = others.find((a) =>
    rangesOverlap(
      cidrInfo.networkInt,
      cidrInfo.broadcastInt,
      Number(a.network_int),
      Number(a.broadcast_int)
    )
  );
  if (conflict && parsedBody.data.status !== 'deprecated') {
    res.status(409).json({
      error: `Conflito de IP: o bloco ${cidrInfo.cidr} sobrepõe "${conflict.cidr}" (${conflict.label}).`,
    });
    return;
  }

  await db('ipam_allocations')
    .where({ id })
    .update({
      prefix_id: prefix.id,
      cidr: cidrInfo.cidr,
      network_int: cidrInfo.networkInt,
      broadcast_int: cidrInfo.broadcastInt,
      prefix_len: cidrInfo.prefixLen,
      status: parsedBody.data.status,
      label: parsedBody.data.label.trim(),
      company_id: parsedBody.data.companyId ?? null,
      device_id: parsedBody.data.deviceId ?? null,
      gre_interface: parsedBody.data.greInterface.trim().toLowerCase() || null,
      notes: parsedBody.data.notes.trim() || null,
      updated_at: db.fn.now(),
    });

  const updated = await db('ipam_allocations').where({ id }).first();
  res.json(updated);
});

// DELETE /api/ipam/allocations/:id
ipamRouter.delete('/allocations/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db('ipam_allocations').where({ id }).first();
  if (!existing) {
    res.status(404).json({ error: 'Alocação não encontrada.' });
    return;
  }
  await db('ipam_allocations').where({ id }).delete();
  res.json({ deleted: true });
});
