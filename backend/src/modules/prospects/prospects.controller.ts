import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as svc from './prospects.service';
import { success, created, noContent } from '../../lib/response';
import { StatutProspect } from '@prisma/client';
import prisma from '../../lib/prisma';
import { assertVisible } from '../../lib/portee';

const baseSchema = z.object({
  type_personne: z.enum(['physique', 'morale']),
  nom: z.string().min(1),
  prenom: z.string().optional(),
  genre: z.enum(['M', 'F', '']).optional(),
  date_naissance: z.string().optional(),
  lieu_naissance: z.string().optional(),
  nationalite: z.string().optional(),
  numero_cni: z.string().optional(),
  nui: z.string().optional(),
  forme_juridique: z.string().optional(),
  sigle: z.string().optional(),
  rccm: z.string().optional(),
  capital_social: z.string().optional(),
  telephone: z.string().min(1),
  telephone_secondaire: z.string().optional(),
  email: z.string().email().optional(),
  adresse: z.string().optional(),
  quartier: z.string().optional(),
  ville: z.string().optional(),
  profession: z.string().optional(),
  employeur: z.string().optional(),
  secteur_activite: z.string().optional(),
  revenu_mensuel: z.string().optional(),
  situation_familiale: z.enum(['celibataire', 'marie', 'divorce', 'veuf', '']).optional(),
  nombre_enfants: z.number().int().min(0).optional(),
  referent_nom: z.string().optional(),
  referent_telephone: z.string().optional(),
  referent_relation: z.string().optional(),
  statut: z.nativeEnum(StatutProspect).optional(),
  produit_interet_id: z.number().int().positive().optional().nullable(),
  commercial_id: z.number().int().positive().optional(),
  /// Campagne à l'origine du contact (Lot 15 — attribution manuelle pour le funnel de campagne).
  campagne_id: z.number().int().positive().optional().nullable(),
  /// Référentiels d'intelligence terrain (marché, secteur, métier) : saisis dès le prospect, repris à la conversion.
  marche_id: z.number().int().positive().optional().nullable(),
  secteur_id: z.number().int().positive().optional().nullable(),
  metier_id: z.number().int().positive().optional().nullable(),
  notes: z.string().optional(),
  latitude: z.coerce.number().optional(),
  longitude: z.coerce.number().optional(),
});

function refineTypePersonne(data: { type_personne?: string; prenom?: string; forme_juridique?: string }, ctx: z.RefinementCtx) {
  if (data.type_personne === 'physique' && !data.prenom?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['prenom'], message: 'Prénom requis pour une personne physique' });
  }
  if (data.type_personne === 'morale' && !data.forme_juridique?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['forme_juridique'], message: 'Forme juridique requise pour une personne morale' });
  }
}

const createSchema = baseSchema.superRefine(refineTypePersonne);
// Le statut ne se change que par PATCH /:id/statut, qui applique les transitions et la conversion.
const updateSchema = baseSchema.omit({ statut: true }).partial().superRefine(refineTypePersonne);
const statutSchema = baseSchema.omit({ statut: true, produit_interet_id: true, campagne_id: true }).partial().extend({
  statut: z.nativeEnum(StatutProspect),
  agence_id: z.number().int().positive().optional(),
});

export const list = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { items, meta } = await svc.list(req.user!, req.query as Record<string, unknown>);
    return success(res, items, 200, meta);
  } catch (e) { return next(e); }
};

export const stats = async (req: Request, res: Response, next: NextFunction) => {
  try { return success(res, await svc.stats(req.user!, req.query as Record<string, unknown>)); } catch (e) { return next(e); }
};

export const getOne = async (req: Request, res: Response, next: NextFunction) => {
  try { return success(res, await svc.getOne(parseInt(req.params.id, 10), req.user!)); } catch (e) { return next(e); }
};

export const create = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = createSchema.parse(req.body);
    return created(res, await svc.create(body as Record<string, unknown>, req.user!));
  } catch (e) { return next(e); }
};

export const update = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = updateSchema.parse(req.body);
    return success(res, await svc.update(parseInt(req.params.id, 10), body as Record<string, unknown>, req.user!));
  } catch (e) { return next(e); }
};

export const updateStatut = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { statut, ...surcharges } = statutSchema.parse(req.body);
    const result = await svc.updateStatut(parseInt(req.params.id, 10), statut, req.user!, surcharges as Record<string, unknown>);
    return success(res, result);
  } catch (e) { return next(e); }
};

export const remove = async (req: Request, res: Response, next: NextFunction) => {
  try { await svc.remove(parseInt(req.params.id, 10), req.user!); return noContent(res); } catch (e) { return next(e); }
};

export const uploadPJ = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ success: false, message: 'Fichier requis' });
    const { intitule } = req.body as { intitule?: string };
    const prospectId = parseInt(req.params.id, 10);
    await assertVisible(req.user!, 'prospect', prospectId);
    const url = `/uploads/${file.filename}`;
    const pj = await prisma.pieceJointe.create({
      data: { intitule: intitule ?? file.originalname, nomFichier: file.originalname, typeMime: file.mimetype, taille: file.size, url, prospectId },
    });
    return created(res, pj);
  } catch (e) { return next(e); }
};

export const deletePJ = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const prospectId = parseInt(req.params.id, 10);
    await assertVisible(req.user!, 'prospect', prospectId);
    const { count } = await prisma.pieceJointe.deleteMany({ where: { id: parseInt(req.params.pj_id, 10), prospectId } });
    if (count === 0) return res.status(404).json({ success: false, message: 'Pièce jointe introuvable' });
    return noContent(res);
  } catch (e) { return next(e); }
};
