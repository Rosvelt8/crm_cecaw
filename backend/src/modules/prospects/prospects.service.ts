import prisma from '../../lib/prisma';
import { parseMontant, zoneDuPoint } from '../../lib/montants';
import { createLog } from '../../lib/logger';
import { JwtPayload } from '../../middleware/auth';
import { parsePagination, paginationMeta } from '../../lib/pagination';
import { getResponsableEquipeIds } from '../../lib/teamScope';
import { Prospect, StatutProspect } from '@prisma/client';
import { sendBienvenueClient } from '../../lib/mailer';
import { ErreurMetier } from '../../lib/rbac';
import * as clients from '../clients/clients.service';
import { controlerAvantCreation } from '../clients/doublons.service';
import { normaliserTelephone } from '../../lib/sms';
import { Prisma } from '@prisma/client';
import { assertVisible, portee, whereProspects } from '../../lib/portee';

const TRANSITIONS: Record<StatutProspect, StatutProspect[]> = {
  nouveau: ['contacte', 'interesse', 'negocie', 'converti', 'perdu'],
  contacte: ['interesse', 'negocie', 'converti', 'perdu'],
  interesse: ['negocie', 'converti', 'perdu'],
  negocie: ['converti', 'perdu'],
  converti: [],
  perdu: ['nouveau'],
};

const include = {
  produitInteret: { select: { id: true, nom: true } },
  commercial: { select: { id: true, prenom: true, nom: true } },
  _count: { select: { piecesJointes: true } },
} as const;

export async function agenceFilter(actor: JwtPayload): Promise<Prisma.ProspectWhereInput> {
  return whereProspects(await portee(actor));
}

export async function list(actor: JwtPayload, query: Record<string, unknown>) {
  const { skip, take, page, perPage } = parsePagination(query);
  const p = await portee(actor);
  const where: Record<string, unknown> = { ...whereProspects(p) };
  if (query.agence_id && p.niveau === 'global') where.commercial = { agenceId: parseInt(query.agence_id as string, 10) };

  // `en_cours` = pipeline actif (ni converti ni perdu), le filtre par défaut de l'écran Prospects.
  if (query.statut === 'en_cours') where.statut = { notIn: ['converti', 'perdu'] };
  else if (query.statut) where.statut = query.statut;
  if (query.commercial_id) where.commercialId = parseInt(query.commercial_id as string, 10);
  if (query.zone_id) where.zoneId = parseInt(query.zone_id as string, 10);
  if (query.produit_interet_id) where.produitInteretId = parseInt(query.produit_interet_id as string, 10);
  if (query.search) {
    where.OR = [
      { nom: { contains: query.search, mode: 'insensitive' } },
      { prenom: { contains: query.search, mode: 'insensitive' } },
      { telephone: { contains: query.search } },
      { email: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  if (query.date_debut || query.date_fin) {
    where.createdAt = {};
    if (query.date_debut) (where.createdAt as Record<string, unknown>).gte = new Date(query.date_debut as string);
    if (query.date_fin) (where.createdAt as Record<string, unknown>).lte = new Date(query.date_fin as string);
  }

  const [items, total] = await Promise.all([
    prisma.prospect.findMany({ where, include, skip, take, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    prisma.prospect.count({ where }),
  ]);
  return { items: items.map((p) => ({ ...p, nb_pieces_jointes: p._count.piecesJointes })), meta: paginationMeta(page, perPage, total) };
}

export async function getOne(id: number, actor?: JwtPayload) {
  if (actor) await assertVisible(actor, 'prospect', id);
  return prisma.prospect.findUniqueOrThrow({
    where: { id },
    include: {
      produitInteret: { select: { id: true, nom: true } },
      commercial: { select: { id: true, prenom: true, nom: true } },
      piecesJointes: true,
    },
  });
}

/** Campagne d'origine (Lot 15) : doit exister et avoir été lancée (un brouillon n'a touché personne). */
async function campagneOrigine(valeur: unknown): Promise<number | null> {
  if (valeur === null || valeur === undefined || valeur === '') return null;
  const id = Number(valeur);
  const campagne = await prisma.campagne.findUnique({ where: { id }, select: { statut: true } });
  if (!campagne) throw new ErreurMetier('Campagne introuvable', 422);
  if (campagne.statut === 'brouillon' || campagne.statut === 'annulee') throw new ErreurMetier(`Une campagne ${campagne.statut} ne peut pas être à l'origine d'un contact.`, 422);
  return id;
}

export async function create(data: Record<string, unknown>, actor: JwtPayload) {
  const campagneId = await campagneOrigine(data.campagne_id);
  // Une personne déjà cliente ou déjà prospectée (même téléphone, pièce ou NUI) ne se ressaisit pas.
  const candidats = await controlerAvantCreation({
    nom: data.nom as string, prenom: data.prenom as string | undefined, telephone: data.telephone as string,
    numeroCni: data.numero_cni as string | undefined, nui: data.nui as string | undefined, dateNaissance: (data.date_naissance as string) || null,
  }, { prospects: true });
  const p = await prisma.prospect.create({
    data: {
      typePersonne: (data.type_personne as never) ?? 'physique',
      nom: data.nom as string,
      prenom: data.prenom as string | undefined,
      genre: ((data.genre as string) || 'VIDE') as never,
      dateNaissance: data.date_naissance ? new Date(data.date_naissance as string) : null,
      lieuNaissance: data.lieu_naissance as string | undefined,
      nationalite: data.nationalite as string | undefined,
      numeroCni: data.numero_cni as string | undefined,
      nui: data.nui as string | undefined,
      formeJuridique: data.forme_juridique as string | undefined,
      sigle: data.sigle as string | undefined,
      rccm: data.rccm as string | undefined,
      capitalSocial: data.capital_social as string | undefined,
      telephone: data.telephone as string,
      telephoneNormalise: normaliserTelephone(data.telephone as string),
      telephoneSecondaire: data.telephone_secondaire as string | undefined,
      email: data.email as string | undefined,
      adresse: data.adresse as string | undefined,
      quartier: data.quartier as string | undefined,
      ville: data.ville as string | undefined,
      profession: data.profession as string | undefined,
      employeur: data.employeur as string | undefined,
      secteurActivite: data.secteur_activite as string | undefined,
      revenuMensuel: data.revenu_mensuel as string | undefined,
      revenusMensuels: parseMontant(data.revenu_mensuel as string | undefined),
      situationFamiliale: ((data.situation_familiale as string) || 'VIDE') as never,
      nombreEnfants: (data.nombre_enfants as number) ?? 0,
      referentNom: data.referent_nom as string | undefined,
      referentTelephone: data.referent_telephone as string | undefined,
      referentRelation: data.referent_relation as string | undefined,
      statut: (data.statut as StatutProspect) ?? 'nouveau',
      produitInteretId: data.produit_interet_id ? parseInt(data.produit_interet_id as string, 10) : null,
      commercialId: (data.commercial_id as number) ?? actor.sub,
      notes: data.notes as string | undefined,
      latitude: data.latitude ? parseFloat(data.latitude as string) : null,
      longitude: data.longitude ? parseFloat(data.longitude as string) : null,
      // Zone déduite du point dès la création (et non au prochain redémarrage), comme pour un client.
      zoneId: await zoneDuPoint(data.latitude ? parseFloat(data.latitude as string) : null, data.longitude ? parseFloat(data.longitude as string) : null),
      marcheId: (data.marche_id as number | null) ?? undefined,
      secteurId: (data.secteur_id as number | null) ?? undefined,
      metierId: (data.metier_id as number | null) ?? undefined,
      campagneId,
    },
    include,
  });
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'marketing', action: 'CREATE_PROSPECT', entiteType: 'prospect', entiteId: p.id, description: `Création du prospect ${p.prenom} ${p.nom}`, impact: '+1 prospect' });
  // Contrôle de sanctions OFAC en arrière-plan : ne retarde ni ne fait jamais échouer la création. Import différé (cycle de modules).
  void import('../screening/ofacScreening.service').then((m) => m.lancerAutomatique({ prospect_id: p.id }));
  return { ...p, doublons_potentiels: candidats };
}

export async function update(id: number, data: Record<string, unknown>, actor: JwtPayload) {
  await assertVisible(actor, 'prospect', id);
  // Ne revalide que si l'attribution change : une campagne annulée après coup ne doit pas bloquer
  // la modification d'autres champs du prospect.
  const actuelle = data.campagne_id !== undefined ? (await prisma.prospect.findUnique({ where: { id }, select: { campagneId: true } }))?.campagneId ?? null : null;
  const demandee = data.campagne_id === undefined || data.campagne_id === null || data.campagne_id === '' ? null : Number(data.campagne_id);
  const campagneId = data.campagne_id === undefined || demandee === actuelle ? undefined : await campagneOrigine(data.campagne_id);
  const p = await prisma.prospect.update({
    where: { id },
    data: {
      ...(campagneId !== undefined && { campagneId }),
      ...(data.type_personne !== undefined && { typePersonne: data.type_personne as never }),
      ...(data.nom !== undefined && { nom: data.nom as string }),
      ...(data.prenom !== undefined && { prenom: data.prenom as string }),
      ...(data.genre !== undefined && { genre: ((data.genre as string) || 'VIDE') as never }),
      ...(data.date_naissance !== undefined && { dateNaissance: new Date(data.date_naissance as string) }),
      ...(data.lieu_naissance !== undefined && { lieuNaissance: data.lieu_naissance as string }),
      ...(data.nationalite !== undefined && { nationalite: data.nationalite as string }),
      ...(data.numero_cni !== undefined && { numeroCni: data.numero_cni as string }),
      ...(data.nui !== undefined && { nui: data.nui as string }),
      ...(data.marche_id !== undefined && { marcheId: data.marche_id as number | null }),
      ...(data.secteur_id !== undefined && { secteurId: data.secteur_id as number | null }),
      ...(data.metier_id !== undefined && { metierId: data.metier_id as number | null }),
      ...(data.latitude !== undefined && data.longitude !== undefined && { zoneId: await zoneDuPoint(Number(data.latitude), Number(data.longitude)) }),
      ...(data.forme_juridique !== undefined && { formeJuridique: data.forme_juridique as string }),
      ...(data.sigle !== undefined && { sigle: data.sigle as string }),
      ...(data.rccm !== undefined && { rccm: data.rccm as string }),
      ...(data.capital_social !== undefined && { capitalSocial: data.capital_social as string }),
      ...(data.telephone !== undefined && { telephone: data.telephone as string, telephoneNormalise: normaliserTelephone(data.telephone as string) }),
      ...(data.telephone_secondaire !== undefined && { telephoneSecondaire: data.telephone_secondaire as string }),
      ...(data.email !== undefined && { email: data.email as string }),
      ...(data.adresse !== undefined && { adresse: data.adresse as string }),
      ...(data.quartier !== undefined && { quartier: data.quartier as string }),
      ...(data.ville !== undefined && { ville: data.ville as string }),
      ...(data.profession !== undefined && { profession: data.profession as string }),
      ...(data.situation_familiale !== undefined && { situationFamiliale: ((data.situation_familiale as string) || 'VIDE') as never }),
      ...(data.nombre_enfants !== undefined && { nombreEnfants: data.nombre_enfants as number }),
      ...(data.produit_interet_id !== undefined && { produitInteretId: data.produit_interet_id as number | null }),
      ...(data.commercial_id !== undefined && { commercialId: data.commercial_id as number }),
      ...(data.notes !== undefined && { notes: data.notes as string }),
      ...(data.latitude !== undefined && { latitude: data.latitude as number }),
      ...(data.longitude !== undefined && { longitude: data.longitude as number }),
    },
    include,
  });
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'marketing', action: 'UPDATE_PROSPECT', entiteType: 'prospect', entiteId: id, description: `Modification du prospect ${p.prenom} ${p.nom}` });
  return p;
}

/**
 * Convertit le prospect en client. Seule voie de conversion : la fiche client est créée par
 * `clients.service.create` (contrôle de sanctions, zone, journal), puis les pièces, dossiers KYC,
 * interactions et vérifications déjà saisis sur le prospect sont rattachés au client.
 * `surcharges` (clés snake_case du schéma client) complète ou remplace les données du prospect.
 */
async function convertir(current: Prospect, actor: JwtPayload, surcharges: Record<string, unknown>) {
  const deja = await prisma.client.findFirst({ where: { prospectId: current.id }, select: { id: true } });
  if (deja) throw new ErreurMetier(`Ce prospect a déjà été converti (client n°${deja.id}).`, 409);

  const valeur = <T>(cle: string, defaut: T): T => (surcharges[cle] !== undefined && surcharges[cle] !== '' ? (surcharges[cle] as T) : defaut);
  const donnees: Record<string, unknown> = {
    prospect_id: current.id,
    type_personne: valeur('type_personne', current.typePersonne),
    nom: valeur('nom', current.nom), prenom: valeur('prenom', current.prenom ?? undefined),
    genre: valeur('genre', current.genre === 'VIDE' ? '' : current.genre),
    date_naissance: valeur('date_naissance', current.dateNaissance?.toISOString() ?? undefined),
    lieu_naissance: valeur('lieu_naissance', current.lieuNaissance ?? undefined),
    nationalite: valeur('nationalite', current.nationalite ?? undefined),
    numero_cni: valeur('numero_cni', current.numeroCni ?? undefined), nui: valeur('nui', current.nui ?? undefined),
    forme_juridique: valeur('forme_juridique', current.formeJuridique ?? undefined), sigle: valeur('sigle', current.sigle ?? undefined),
    rccm: valeur('rccm', current.rccm ?? undefined), capital_social: valeur('capital_social', current.capitalSocial ?? undefined),
    telephone: valeur('telephone', current.telephone),
    telephone_secondaire: valeur('telephone_secondaire', current.telephoneSecondaire ?? undefined),
    email: valeur('email', current.email ?? undefined), adresse: valeur('adresse', current.adresse ?? undefined),
    quartier: valeur('quartier', current.quartier ?? undefined), ville: valeur('ville', current.ville ?? undefined),
    profession: valeur('profession', current.profession ?? undefined), employeur: valeur('employeur', current.employeur ?? undefined),
    secteur_activite: valeur('secteur_activite', current.secteurActivite ?? undefined),
    revenu_mensuel: valeur('revenu_mensuel', current.revenuMensuel ?? undefined),
    situation_familiale: valeur('situation_familiale', current.situationFamiliale === 'VIDE' ? '' : current.situationFamiliale),
    nombre_enfants: valeur('nombre_enfants', current.nombreEnfants),
    referent_nom: valeur('referent_nom', current.referentNom ?? undefined),
    referent_telephone: valeur('referent_telephone', current.referentTelephone ?? undefined),
    referent_relation: valeur('referent_relation', current.referentRelation ?? undefined),
    latitude: valeur('latitude', current.latitude != null ? Number(current.latitude) : undefined),
    longitude: valeur('longitude', current.longitude != null ? Number(current.longitude) : undefined),
    agence_id: valeur('agence_id', actor.agenceId ?? 1),
    commercial_id: valeur('commercial_id', current.commercialId),
    statut: valeur('statut', 'actif'),
    notes: valeur('notes', current.notes ?? undefined),
    marche_id: valeur('marche_id', current.marcheId ?? undefined),
    secteur_id: valeur('secteur_id', current.secteurId ?? undefined),
    metier_id: valeur('metier_id', current.metierId ?? undefined),
  };
  const client = await clients.create(donnees, actor);

  const vers = { where: { prospectId: current.id }, data: { clientId: client.id, prospectId: null } };
  await prisma.$transaction([
    prisma.pieceJointe.updateMany(vers),
    prisma.dossierKyc.updateMany(vers),
    prisma.interaction.updateMany(vers),
    prisma.screeningVerification.updateMany(vers),
  ]);

  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'marketing', action: 'CONVERT_PROSPECT', entiteType: 'prospect', entiteId: current.id, description: `Conversion du prospect ${current.prenom} ${current.nom} en client n°${client.id}`, impact: '+1 client' });
  if (client.email) {
    const agence = await prisma.agence.findUnique({ where: { id: client.agenceId }, select: { nom: true } });
    sendBienvenueClient({ to: client.email, prenom: client.prenom ?? '', nom: client.nom, agence: agence?.nom ?? 'CECAW' }).catch(() => {});
  }
  return client;
}

export async function updateStatut(id: number, statut: StatutProspect, actor: JwtPayload, surcharges: Record<string, unknown> = {}) {
  await assertVisible(actor, 'prospect', id);
  const current = await prisma.prospect.findUniqueOrThrow({ where: { id } });
  const allowed = TRANSITIONS[current.statut];
  if (!allowed.includes(statut)) throw new ErreurMetier(`Transition ${current.statut} → ${statut} non autorisée`, 422);

  // Le client est créé avant le changement de statut : un échec laisse le prospect convertible.
  const client = statut === 'converti' ? await convertir(current, actor, surcharges) : null;

  const p = await prisma.prospect.update({ where: { id }, data: { statut }, include });
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'marketing', action: 'STATUT_PROSPECT', entiteType: 'prospect', entiteId: id, description: `Statut prospect ${p.prenom} ${p.nom} → ${statut}` });

  return client ? { prospect: p, client_cree: client } : { prospect: p };
}

export async function remove(id: number, actor: JwtPayload) {
  await assertVisible(actor, 'prospect', id);
  const p = await prisma.prospect.findUniqueOrThrow({ where: { id } });
  await prisma.prospect.delete({ where: { id } });
  await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'marketing', action: 'DELETE_PROSPECT', entiteType: 'prospect', entiteId: id, description: `Suppression du prospect ${p.prenom} ${p.nom}` });
}

/** Compteurs par statut dans le périmètre (mêmes filtres d'agence que la liste). */
export async function stats(actor: JwtPayload, query: Record<string, unknown>) {
  const p = await portee(actor);
  const where: Record<string, unknown> = { ...whereProspects(p) };
  if (query.agence_id && p.niveau === 'global') where.commercial = { agenceId: parseInt(query.agence_id as string, 10) };
  if (query.commercial_id) where.commercialId = parseInt(query.commercial_id as string, 10);
  if (query.zone_id) where.zoneId = parseInt(query.zone_id as string, 10);
  const lignes = await prisma.prospect.groupBy({ by: ['statut'], where: where as never, _count: { _all: true } });
  const par_statut = Object.fromEntries(lignes.map((l) => [l.statut, l._count._all]));
  return { total: lignes.reduce((s, l) => s + l._count._all, 0), par_statut };
}
