import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db } from '../db/connection';
import { env } from '../config/env';
import { decryptSecret, encryptSecret } from '../utils/crypto';
import { requireAuth, signToken, verifyToken } from '../middleware/auth';

authenticator.options = { window: 1 };

export const authRouter = Router();

interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: string;
  two_factor_enabled: number | boolean;
  two_factor_secret_enc: string | null;
  last_login_at: string | null;
}

const loginSchema = z.object({
  email: z.string().email('E-mail inválido'),
  password: z.string().min(1, 'Senha obrigatória'),
});

const verify2faSchema = z.object({
  tempToken: z.string().min(1),
  code: z.string().min(6).max(8),
});

const enable2faSchema = z.object({
  code: z.string().min(6).max(8),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'Nova senha deve ter no mínimo 8 caracteres'),
});

// POST /api/auth/login
authRouter.post('/login', async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos' });
    return;
  }

  const { email, password } = parsed.data;
  const user = await db<UserRow>('users')
    .where({ email: email.toLowerCase().trim() })
    .first();

  if (!user) {
    res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    return;
  }

  const passwordValid = await bcrypt.compare(password, user.password_hash);
  if (!passwordValid) {
    res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    return;
  }

  const twoFactorEnabled = Boolean(user.two_factor_enabled);

  // Case 1: 2FA is already active -> require 6-digit Google Authenticator code
  if (twoFactorEnabled) {
    const tempToken = signToken(
      {
        userId: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        purpose: '2fa_verify',
      },
      '5m'
    );
    res.json({
      status: '2fa_required',
      tempToken,
      user: { name: user.name, email: user.email },
    });
    return;
  }

  // Case 2: 2FA not yet configured, and REQUIRE_2FA=true -> guide immediate setup with QR Code
  if (env.require2fa) {
    const secret = authenticator.generateSecret();
    await db('users')
      .where({ id: user.id })
      .update({
        two_factor_secret_enc: encryptSecret(secret),
        updated_at: new Date().toISOString(),
      });

    const otpauthUrl = authenticator.keyuri(user.email, env.appName, secret);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);

    const tempToken = signToken(
      {
        userId: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        purpose: '2fa_setup',
      },
      '10m'
    );

    res.json({
      status: '2fa_setup_required',
      tempToken,
      qrCodeDataUrl,
      secret,
      user: { name: user.name, email: user.email },
    });
    return;
  }

  // Case 3: 2FA optional and disabled
  await db('users')
    .where({ id: user.id })
    .update({ last_login_at: new Date().toISOString() });

  const token = signToken({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    purpose: 'session',
  });

  res.json({
    status: 'authenticated',
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      twoFactorEnabled: false,
    },
  });
});

// POST /api/auth/verify-2fa (handles both first-time 2FA setup confirmation & regular 2FA login)
authRouter.post('/verify-2fa', async (req: Request, res: Response) => {
  const parsed = verify2faSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Código inválido.' });
    return;
  }

  const { tempToken, code } = parsed.data;
  const cleanCode = code.replace(/\s+/g, '');

  let decoded;
  try {
    decoded = verifyToken(tempToken);
  } catch {
    res.status(401).json({ error: 'Sessão de verificação expirada. Faça login novamente.' });
    return;
  }

  if (decoded.purpose !== '2fa_verify' && decoded.purpose !== '2fa_setup') {
    res.status(401).json({ error: 'Token inválido para verificação 2FA.' });
    return;
  }

  const user = await db<UserRow>('users').where({ id: decoded.userId }).first();
  if (!user || !user.two_factor_secret_enc) {
    res.status(400).json({ error: 'Configuração 2FA não encontrada.' });
    return;
  }

  const secret = decryptSecret(user.two_factor_secret_enc);
  const isValid = authenticator.verify({ token: cleanCode, secret });
  if (!isValid) {
    res.status(401).json({ error: 'Código do Google Authenticator incorreto ou expirado.' });
    return;
  }

  const now = new Date().toISOString();
  await db('users')
    .where({ id: user.id })
    .update({
      two_factor_enabled: true,
      last_login_at: now,
      updated_at: now,
    });

  const sessionToken = signToken({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    purpose: 'session',
  });

  res.json({
    status: 'authenticated',
    token: sessionToken,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      twoFactorEnabled: true,
    },
  });
});

// GET /api/auth/me
authRouter.get('/me', requireAuth, async (req: Request, res: Response) => {
  const user = await db<UserRow>('users').where({ id: req.user!.userId }).first();
  if (!user) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }
  res.json({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    twoFactorEnabled: Boolean(user.two_factor_enabled),
    lastLoginAt: user.last_login_at,
  });
});

// POST /api/auth/2fa/generate (authenticated user regenerating or setting up 2FA)
authRouter.post('/2fa/generate', requireAuth, async (req: Request, res: Response) => {
  const user = await db<UserRow>('users').where({ id: req.user!.userId }).first();
  if (!user) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }

  const secret = authenticator.generateSecret();
  await db('users')
    .where({ id: user.id })
    .update({
      two_factor_secret_enc: encryptSecret(secret),
      updated_at: new Date().toISOString(),
    });

  const otpauthUrl = authenticator.keyuri(user.email, env.appName, secret);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);

  res.json({ secret, qrCodeDataUrl });
});

// POST /api/auth/2fa/confirm
authRouter.post('/2fa/confirm', requireAuth, async (req: Request, res: Response) => {
  const parsed = enable2faSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Informe o código de 6 dígitos.' });
    return;
  }

  const user = await db<UserRow>('users').where({ id: req.user!.userId }).first();
  if (!user || !user.two_factor_secret_enc) {
    res.status(400).json({ error: 'Gere um QR Code antes de confirmar.' });
    return;
  }

  const secret = decryptSecret(user.two_factor_secret_enc);
  const cleanCode = parsed.data.code.replace(/\s+/g, '');
  if (!authenticator.verify({ token: cleanCode, secret })) {
    res.status(401).json({ error: 'Código incorreto. Tente novamente.' });
    return;
  }

  await db('users')
    .where({ id: user.id })
    .update({
      two_factor_enabled: true,
      updated_at: new Date().toISOString(),
    });

  res.json({ message: 'Autenticação em dois fatores ativada com sucesso!', twoFactorEnabled: true });
});

// POST /api/auth/change-password
authRouter.post('/change-password', requireAuth, async (req: Request, res: Response) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
    return;
  }

  const user = await db<UserRow>('users').where({ id: req.user!.userId }).first();
  if (!user) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }

  const valid = await bcrypt.compare(parsed.data.currentPassword, user.password_hash);
  if (!valid) {
    res.status(401).json({ error: 'Senha atual incorreta.' });
    return;
  }

  const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await db('users')
    .where({ id: user.id })
    .update({ password_hash: newHash, updated_at: new Date().toISOString() });

  res.json({ message: 'Senha atualizada com sucesso.' });
});
