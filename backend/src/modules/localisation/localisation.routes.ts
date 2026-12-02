import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { SourceLocalisation, TypeLocalisation } from '@prisma/client';
import { authenticate } from '../../middleware/auth';
import { requirePermission as can } from '../../middleware/permissions';
import { success, created, noContent } from '../../lib/response';
import * as svc from './localisation.service';

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => { try { await fn(req, res); } catch (e) { next(e); } };

const rattachementSchema = z.union([
  z.object({ client_id: z.coerce.number().int().positive() }),
  z.object({ prospect_id: z.coerce.number().int().positive() }),
  z.object({ garantie_id: z.coerce.number().int().positive() }),
  z.object({ point_service_id: z.coerce.number().int().positive() }),
  z.object({ marche_id: z.coerce.number().int().positive() }),
]);

const corpsSchema = z.object({
  type: z.nativeEnum(TypeLocalisation),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  adresse: z.string().max(500).optional().nullable(),
  libelle: z.string().max(150).optional().nullable(),
  precision_m: z.coerce.number().int().min(0).optional().nullable(),
  source: z.nativeEnum(SourceLocalisation).optional(),
  principale: z.boolean().optional(),
  photo_id: z.coerce.number().int().positive().optional().nullable(),
});

const router = Router();
router.use(authenticate);

/** `?client_id=` | `?prospect_id=` | `?garantie_id=` | `?point_service_id=` | `?marche_id=` */
router.get('/', can('crm:VIEW', 'credit:VIEW', 'organisation:VIEW'), wrap(async (req, res) => {
  const r = rattachementSchema.parse(req.query);
  return success(res, await svc.lister(req.user!, r));
}));

router.post('/', can('crm:UPDATE', 'credit:UPDATE', 'organisation:UPDATE', 'tournees:EXECUTE'), wrap(async (req, res) => {
  const r = rattachementSchema.parse(req.body);
  const c = corpsSchema.parse(req.body);
  return created(res, await svc.ajouter(req.user!, r, c));
}));

router.delete('/:id', can('crm:UPDATE', 'credit:UPDATE', 'organisation:UPDATE'), wrap(async (req, res) => {
  await svc.supprimer(req.user!, parseInt(req.params.id, 10));
  return noContent(res);
}));

export default router;
