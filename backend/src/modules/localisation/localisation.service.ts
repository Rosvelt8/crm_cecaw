import { Prisma, SourceLocalisation, TypeLocalisation } from '@prisma/client';
import prisma from '../../lib/prisma';
import { JwtPayload } from '../../middleware/auth';
import { ErreurMetier } from '../../lib/rbac';
import { assertVisible } from '../../lib/portee';
import { zoneDuPoint } from '../../lib/montants';

/**
 * Localisations multiples : n points typés par client, prospect, garantie, point de service ou
 * marché. Le domicile et l'activité d'un client restent recopiés dans ses colonnes historiques
 * (latitude/longitude, latitudeActivite/longitudeActivite) tant que le SIG et le mobile les lisent.
 */

export type Rattachement =
  | { client_id: number } | { prospect_id: number } | { garantie_id: number } | { point_service_id: number } | { marche_id: number };

export interface CorpsLocalisation {
  type: TypeLocalisation;
  latitude: number;
  longitude: number;
  adresse?: string | null;
  libelle?: string | null;
  precision_m?: number | null;
  source?: SourceLocalisation;
  principale?: boolean;
  photo_id?: number | null;
}

function cleRattachement(r: Rattachement): Prisma.LocalisationWhereInput {
  if ('client_id' in r) return { clientId: r.client_id };
  if ('prospect_id' in r) return { prospectId: r.prospect_id };
  if ('garantie_id' in r) return { garantieId: r.garantie_id };
  if ('point_service_id' in r) return { pointServiceId: r.point_service_id };
  return { marcheId: r.marche_id };
}

/** Vérifie que l'entité porteuse est dans le périmètre de l'acteur. */
async function controlerAcces(actor: JwtPayload, r: Rattachement) {
  if ('client_id' in r) return assertVisible(actor, 'client', r.client_id);
  if ('prospect_id' in r) return assertVisible(actor, 'prospect', r.prospect_id);
  if ('garantie_id' in r) {
    const g = await prisma.garantie.findUnique({ where: { id: r.garantie_id }, select: { demandeId: true } });
    if (!g) throw new ErreurMetier('Garantie introuvable', 404);
    return assertVisible(actor, 'demande', g.demandeId);
  }
  return undefined;
}

export async function lister(actor: JwtPayload, r: Rattachement) {
  await controlerAcces(actor, r);
  return prisma.localisation.findMany({ where: cleRattachement(r), orderBy: [{ principale: 'desc' }, { releveAt: 'desc' }], include: { zone: { select: { id: true, nom: true } }, photo: { select: { id: true, url: true, intitule: true } }, relevePar: { select: { id: true, prenom: true, nom: true } } } });
}

/** Recopie domicile/activité dans les colonnes historiques du client ou du prospect. */
async function miroirLegacy(r: Rattachement, type: TypeLocalisation, lat: number, lng: number, zoneId: number | null) {
  if ('client_id' in r) {
    if (type === 'domicile') await prisma.client.update({ where: { id: r.client_id }, data: { latitude: lat, longitude: lng, ...(zoneId ? { zoneId } : {}) } });
    if (type === 'activite') await prisma.client.update({ where: { id: r.client_id }, data: { latitudeActivite: lat, longitudeActivite: lng } });
  } else if ('prospect_id' in r && type === 'domicile') {
    await prisma.prospect.update({ where: { id: r.prospect_id }, data: { latitude: lat, longitude: lng, ...(zoneId ? { zoneId } : {}) } });
  }
}

export async function ajouter(actor: JwtPayload, r: Rattachement, c: CorpsLocalisation) {
  await controlerAcces(actor, r);
  const where = cleRattachement(r);
  const zoneId = await zoneDuPoint(c.latitude, c.longitude);
  // Première localisation d'un type = principale ; une nouvelle principale détrône l'ancienne du même type.
  const dejaDuType = await prisma.localisation.count({ where: { ...where, type: c.type } });
  const principale = c.principale ?? dejaDuType === 0;
  const cree = await prisma.$transaction(async (tx) => {
    if (principale) await tx.localisation.updateMany({ where: { ...where, type: c.type, principale: true }, data: { principale: false } });
    return tx.localisation.create({
      data: {
        type: c.type, latitude: c.latitude, longitude: c.longitude, adresse: c.adresse ?? null, libelle: c.libelle ?? null,
        precisionM: c.precision_m ?? null, source: c.source ?? 'saisie_web', principale, photoId: c.photo_id ?? null, zoneId, releveParId: actor.sub,
        ...('client_id' in r ? { clientId: r.client_id } : {}), ...('prospect_id' in r ? { prospectId: r.prospect_id } : {}),
        ...('garantie_id' in r ? { garantieId: r.garantie_id } : {}), ...('point_service_id' in r ? { pointServiceId: r.point_service_id } : {}),
        ...('marche_id' in r ? { marcheId: r.marche_id } : {}),
      },
    });
  });
  if (principale) await miroirLegacy(r, c.type, c.latitude, c.longitude, zoneId);
  return cree;
}

export async function supprimer(actor: JwtPayload, id: number) {
  const l = await prisma.localisation.findUnique({ where: { id } });
  if (!l) throw new ErreurMetier('Localisation introuvable', 404);
  const r: Rattachement = l.clientId ? { client_id: l.clientId } : l.prospectId ? { prospect_id: l.prospectId } : l.garantieId ? { garantie_id: l.garantieId } : l.pointServiceId ? { point_service_id: l.pointServiceId } : { marche_id: l.marcheId ?? 0 };
  await controlerAcces(actor, r);
  await prisma.localisation.delete({ where: { id } });
  // La suivante du même type devient principale, et les colonnes historiques suivent.
  if (l.principale) {
    const suivante = await prisma.localisation.findFirst({ where: { ...cleRattachement(r), type: l.type }, orderBy: { releveAt: 'desc' } });
    if (suivante) {
      await prisma.localisation.update({ where: { id: suivante.id }, data: { principale: true } });
      await miroirLegacy(r, l.type, Number(suivante.latitude), Number(suivante.longitude), suivante.zoneId);
    }
  }
}

/**
 * Rattrapage : une ligne `domicile` (et `activite` si connue) pour chaque client ou prospect
 * géolocalisé qui n'a encore aucune localisation. Idempotent, par lots.
 */
export async function rattraperLocalisations(): Promise<number> {
  let crees = 0;
  for (const modele of ['client', 'prospect'] as const) {
    let curseur = 0;
    for (;;) {
      const lot = modele === 'client'
        ? await prisma.client.findMany({ where: { id: { gt: curseur }, latitude: { not: null }, longitude: { not: null }, localisations: { none: {} } }, orderBy: { id: 'asc' }, take: 500, select: { id: true, latitude: true, longitude: true, latitudeActivite: true, longitudeActivite: true, zoneId: true, adresse: true } })
        : await prisma.prospect.findMany({ where: { id: { gt: curseur }, latitude: { not: null }, longitude: { not: null }, localisations: { none: {} } }, orderBy: { id: 'asc' }, take: 500, select: { id: true, latitude: true, longitude: true, zoneId: true, adresse: true } });
      if (lot.length === 0) break;
      for (const r of lot) {
        const cle = modele === 'client' ? { clientId: r.id } : { prospectId: r.id };
        const lignes: Prisma.LocalisationCreateManyInput[] = [{ ...cle, type: 'domicile', latitude: Number(r.latitude), longitude: Number(r.longitude), adresse: r.adresse ?? null, source: 'import', principale: true, zoneId: r.zoneId }];
        const a = r as { latitudeActivite?: unknown; longitudeActivite?: unknown };
        if (a.latitudeActivite != null && a.longitudeActivite != null) lignes.push({ ...cle, type: 'activite', latitude: Number(a.latitudeActivite), longitude: Number(a.longitudeActivite), source: 'import', principale: true });
        await prisma.localisation.createMany({ data: lignes });
        crees += lignes.length;
        curseur = r.id;
      }
    }
  }
  return crees;
}
