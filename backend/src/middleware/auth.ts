import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { error } from '../lib/response';
import { RoleUtilisateur } from '@prisma/client';
import { profilUtilisateur } from '../lib/rbac';

export interface AuthJwtPayload {
  sub: number;
  email: string;
  role: RoleUtilisateur;
  agenceId: number | null;
  /** Équipe d'appartenance, relue en base à chaque requête (absente des anciens jetons). */
  equipeId?: number | null;
  iat: number;
  exp: number;
}

export type JwtPayload = AuthJwtPayload;

declare global {
  namespace Express {
    interface Request {
      user?: AuthJwtPayload;
    }
  }
}

function isAuthJwtPayload(payload: unknown): payload is AuthJwtPayload {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    typeof (payload as AuthJwtPayload).sub === 'number' &&
    typeof (payload as AuthJwtPayload).email === 'string' &&
    typeof (payload as AuthJwtPayload).role === 'string' &&
    (typeof (payload as AuthJwtPayload).agenceId === 'number' ||
      (payload as AuthJwtPayload).agenceId === null)
  );
}

/**
 * Le jeton prouve l'identité ; l'état du compte (actif, rôle, agence, équipe) est relu en base
 * à chaque requête, avec un cache de quelques secondes. Un compte suspendu ou déplacé ne
 * conserve donc pas ses accès jusqu'à l'expiration du jeton (12 h sur mobile).
 */
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return error(res, 'Token manquant', 401);
  }
  const token = header.slice(7);
  let payload: unknown;
  try {
    payload = jwt.verify(token, env.JWT_SECRET);
  } catch {
    return error(res, 'Token invalide ou expiré', 401);
  }
  if (!isAuthJwtPayload(payload)) {
    return error(res, 'Token invalide ou expiré', 401);
  }
  try {
    const profil = await profilUtilisateur(payload.sub);
    if (!profil) return error(res, 'Compte introuvable', 401);
    if (!profil.actif) return error(res, 'Compte suspendu', 401);
    req.user = { ...payload, role: profil.role, agenceId: profil.agenceId, equipeId: profil.equipeId };
    return next();
  } catch (e) {
    return next(e);
  }
}
