import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';

export interface AuthTokenPayload {
  userId: number;
  email: string;
  name: string;
  role: string;
  purpose: 'session' | '2fa_verify' | '2fa_setup';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

export function signToken(
  payload: AuthTokenPayload,
  expiresIn: jwt.SignOptions['expiresIn'] = '12h'
): string {
  return jwt.sign(payload, env.jwtSecret, { expiresIn });
}

export function verifyToken(token: string): AuthTokenPayload {
  return jwt.verify(token, env.jwtSecret) as AuthTokenPayload;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Token de autenticação não fornecido.' });
    return;
  }

  const token = header.slice(7);
  try {
    const decoded = verifyToken(token);
    if (decoded.purpose !== 'session') {
      res.status(401).json({ error: 'Autenticação 2FA pendente.' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Sessão expirada ou token inválido.' });
  }
}
