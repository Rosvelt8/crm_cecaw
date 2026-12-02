import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as svc from './clients.service';
import { success, created, noContent } from '../../lib/response';
import { StatutClient } from '@prisma/client';
import prisma from '../../lib/prisma';
import { assertVisible, portee } from '../../lib/portee';
import * as doublons from './doublons.service';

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
  email: z.string().email().optional().or(z.literal('')),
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
  agence_id: z.number().int().positive(),
  commercial_id: z.number().int().positive().optional(),
  statut: z.nativeEnum(StatutClient).optional(),
  prospect_id: z.number().int().positive().optional().nullable(),
  notes: z.string().optional(),
  latitude: z.coerce.number().optional(),
  longitude: z.coerce.number().optional(),
  marche_id: z.coerce.number().int().positive().nullable().optional(),
  secteur_id: z.coerce.number().int().positive().nullable().optional(),
  metier_id: z.coerce.number().int().positive().nullable().optional(),
  canal_prefere: z.enum(['sms', 'whatsapp']).nullable().optional(),
});

function refineTypePersonne(data: { type_personne?: string; prenom?: string; forme_juridique?: string }, ctx: z.RefinementCtx) {
  if (data.type_personne === 'physique' && !data.prenom?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['prenom'], message: 'Prénom requis pour une personne physique' });
  }
  if (data.type_personne === 'morale' && !data.forme_juridique?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['forme_juridique'], message: 'Forme juridique requise pour une personne morale' });
  }
}

const schema = baseSchema.superRefine(refineTypePersonne);
const updateSchema = baseSchema.partial().superRefine(refineTypePersonne);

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

export const synthese = async (req: Request, res: Response, next: NextFunction) => {
  try { return success(res, await svc.synthese(parseInt(req.params.id, 10), req.user!)); } catch (e) { return next(e); }
};

export const create = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = schema.parse(req.body);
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
    const { statut } = z.object({ statut: z.nativeEnum(StatutClient) }).parse(req.body);
    return success(res, await svc.updateStatut(parseInt(req.params.id, 10), statut, req.user!));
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
    const clientId = parseInt(req.params.id, 10);
    await assertVisible(req.user!, 'client', clientId);
    const pj = await prisma.pieceJointe.create({
      data: { intitule: intitule ?? file.originalname, nomFichier: file.originalname, typeMime: file.mimetype, taille: file.size, url: `/uploads/${file.filename}`, clientId },
    });
    return created(res, pj);
  } catch (e) { return next(e); }
};

export const deletePJ = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const clientId = parseInt(req.params.id, 10);
    await assertVisible(req.user!, 'client', clientId);
    const { count } = await prisma.pieceJointe.deleteMany({ where: { id: parseInt(req.params.pj_id, 10), clientId } });
    if (count === 0) return res.status(404).json({ success: false, message: 'Pièce jointe introuvable' });
    return noContent(res);
  } catch (e) { return next(e); }
};

// ── Doublons ──────────────────────────────────────────────────────────────
export const rechercherDoublons = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = z.object({
      nom: z.string().min(1), prenom: z.string().optional(), telephone: z.string().optional(), numero_cni: z.string().optional(), nui: z.string().optional(),
      date_naissance: z.string().optional(), exclude_id: z.coerce.number().int().optional(), prospects: z.enum(['true', 'false']).optional(),
    }).parse(req.query);
    const candidats = await doublons.rechercherDoublons(
      { nom: q.nom, prenom: q.prenom, telephone: q.telephone, numeroCni: q.numero_cni, nui: q.nui, dateNaissance: q.date_naissance || null },
      { excludeClientId: q.exclude_id, prospects: q.prospects === 'true' },
    );
    return success(res, candidats);
  } catch (e) { return next(e); }
};

export const rapportDoublons = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { items, meta } = await doublons.rapportDoublons(await portee(req.user!), req.query as { page?: number; per_page?: number });
    return success(res, items, 200, meta);
  } catch (e) { return next(e); }
};

export const fusionner = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { source_id } = z.object({ source_id: z.coerce.number().int().positive() }).parse(req.body);
    return success(res, await doublons.fusionner(parseInt(req.params.id, 10), source_id, req.user!));
  } catch (e) { return next(e); }
};

// ── Segmentation et score (compléments stratégiques, point 1) ─────────────
export const listScores = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { items, meta } = await svc.listScores(req.user!, req.query as Record<string, unknown>);
    return success(res, items, 200, meta);
  } catch (e) { return next(e); }
};

export const recalculerScores = async (req: Request, res: Response, next: NextFunction) => {
  try { return success(res, await svc.recalculerScores(req.user!)); } catch (e) { return next(e); }
};

// ── Matrice client × produit (Lot 15) ─────────────────────────────────────
export const getAppetences = async (req: Request, res: Response, next: NextFunction) => {
  try { return success(res, await svc.getAppetences(parseInt(req.params.id, 10), req.user!)); } catch (e) { return next(e); }
};

export const recalculerAppetences = async (req: Request, res: Response, next: NextFunction) => {
  try { return success(res, await svc.recalculerAppetences(req.user!)); } catch (e) { return next(e); }
};

// ── Objectifs personnels du client (compléments stratégiques, point 13) ───
const objectifClientSchema = z.object({
  type: z.enum(['financier', 'professionnel', 'personnel']),
  titre: z.string().min(1).max(200),
  montant_cible: z.coerce.number().positive().nullish(),
  date_cible: z.string().nullish(),
  compte_id: z.coerce.number().int().positive().nullish(),
});
const objectifClientUpdateSchema = z.object({
  titre: z.string().min(1).max(200).optional(),
  montant_cible: z.coerce.number().positive().nullish(),
  date_cible: z.string().nullish(),
  statut: z.enum(['en_cours', 'atteint', 'abandonne']).optional(),
});

export const listObjectifsClient = async (req: Request, res: Response, next: NextFunction) => {
  try { return success(res, await svc.listObjectifsClient(parseInt(req.params.id, 10), req.user!)); } catch (e) { return next(e); }
};

export const creerObjectifClient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = objectifClientSchema.parse(req.body);
    return created(res, await svc.creerObjectifClient(parseInt(req.params.id, 10), body as never, req.user!));
  } catch (e) { return next(e); }
};

export const updateObjectifClient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = objectifClientUpdateSchema.parse(req.body);
    return success(res, await svc.updateObjectifClient(parseInt(req.params.objectif_id, 10), body as never, req.user!));
  } catch (e) { return next(e); }
};
