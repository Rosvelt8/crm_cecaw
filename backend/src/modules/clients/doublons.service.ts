import { Prisma } from '@prisma/client';
import prisma from '../../lib/prisma';
import { JwtPayload } from '../../middleware/auth';
import { ErreurMetier, consignerActe } from '../../lib/rbac';
import { createLog } from '../../lib/logger';
import { normaliserTelephone } from '../../lib/sms';
import { parametreNombre } from '../../lib/parametres';
import { Portee, assertVisible, whereClients } from '../../lib/portee';
import { comparerNaissance, indexerNom, similariteNoms } from '../screening/matching';

/**
 * Détection des doublons de personnes.
 *
 * Deux niveaux : une correspondance EXACTE (même téléphone normalisé, même numéro de pièce
 * ou même NUI) bloque la création tant que la fusion n'a pas été faite ; une RESSEMBLANCE
 * (nom proche et date de naissance compatible) n'est qu'un avertissement, car les homonymes
 * sont fréquents.
 */

export interface SujetDoublon {
  nom: string;
  prenom?: string | null;
  telephone?: string | null;
  numeroCni?: string | null;
  nui?: string | null;
  dateNaissance?: Date | string | null;
}

export interface CandidatDoublon {
  entite: 'client' | 'prospect';
  id: number;
  nom: string;
  prenom: string | null;
  telephone: string;
  numeroCni: string | null;
  agenceId?: number;
  score: number;
  motifs: string[];
  exact: boolean;
}

const norm = (s?: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const nomComplet = (prenom?: string | null, nom?: string | null) => `${prenom ?? ''} ${nom ?? ''}`.trim();

export async function seuilApproche(): Promise<number> {
  try { return await parametreNombre('crm.doublon_seuil'); } catch { return 85; }
}

/**
 * Cherche parmi les clients (et, si demandé, les prospects) ceux qui ressemblent au sujet.
 * Les clients absorbés par une fusion sont ignorés : ils ne sont plus que des traces.
 */
export async function rechercherDoublons(
  sujet: SujetDoublon,
  opts: { excludeClientId?: number; excludeProspectId?: number; prospects?: boolean; seuil?: number } = {},
): Promise<CandidatDoublon[]> {
  const seuil = opts.seuil ?? (await seuilApproche());
  const tel = normaliserTelephone(sujet.telephone);
  const cni = norm(sujet.numeroCni);
  const nui = norm(sujet.nui);
  const naissance = sujet.dateNaissance ? new Date(sujet.dateNaissance) : null;
  const index = indexerNom(nomComplet(sujet.prenom, sujet.nom));
  const initiale = (sujet.nom ?? '').trim().slice(0, 3);

  const exactOu: Prisma.ClientWhereInput[] = [
    ...(tel ? [{ telephoneNormalise: tel }, { telephone: sujet.telephone ?? '' }] : []),
    ...(cni ? [{ numeroCni: { equals: sujet.numeroCni ?? '', mode: 'insensitive' as const } }] : []),
    ...(nui ? [{ nui: { equals: sujet.nui ?? '', mode: 'insensitive' as const } }] : []),
  ];
  const procheOu: Prisma.ClientWhereInput[] = initiale.length >= 3
    ? [{ nom: { startsWith: initiale, mode: 'insensitive' } }, ...(sujet.prenom ? [{ prenom: { startsWith: sujet.prenom.trim().slice(0, 3), mode: 'insensitive' as const } }] : [])]
    : [];

  const resultats: CandidatDoublon[] = [];
  const evaluer = (entite: 'client' | 'prospect', p: { id: number; nom: string; prenom: string | null; telephone: string; telephoneNormalise: string | null; numeroCni: string | null; nui: string | null; dateNaissance: Date | null; agenceId?: number }) => {
    const motifs: string[] = [];
    if (tel && (p.telephoneNormalise === tel || normaliserTelephone(p.telephone) === tel)) motifs.push('telephone');
    if (cni && norm(p.numeroCni) === cni) motifs.push('cni');
    if (nui && norm(p.nui) === nui) motifs.push('nui');
    let score = motifs.length > 0 ? 100 : 0;
    if (motifs.length === 0 && index) {
      const ic = indexerNom(nomComplet(p.prenom, p.nom));
      if (ic) {
        score = similariteNoms(index, ic) * 100;
        const n = naissance && p.dateNaissance ? comparerNaissance(naissance, { datesNaissance: [p.dateNaissance], anneesNaissance: [p.dateNaissance.getUTCFullYear()] }) : 'inconnue';
        if (n === 'exacte') { score = Math.min(100, score + 10); motifs.push('identite'); }
        else if (n === 'incompatible') score = Math.round(score * 0.5);
        if (score >= seuil) motifs.push('nom_proche');
      }
    }
    if (motifs.length === 0) return;
    resultats.push({ entite, id: p.id, nom: p.nom, prenom: p.prenom, telephone: p.telephone, numeroCni: p.numeroCni, agenceId: p.agenceId, score: Math.round(score), motifs, exact: motifs.some((m) => m === 'telephone' || m === 'cni' || m === 'nui') });
  };

  const ou = [...exactOu, ...procheOu];
  if (ou.length > 0) {
    const clients = await prisma.client.findMany({
      where: { fusionneDansId: null, ...(opts.excludeClientId ? { id: { not: opts.excludeClientId } } : {}), OR: ou },
      select: { id: true, nom: true, prenom: true, telephone: true, telephoneNormalise: true, numeroCni: true, nui: true, dateNaissance: true, agenceId: true },
      take: 200,
    });
    clients.forEach((c) => evaluer('client', c));
    if (opts.prospects) {
      const prospects = await prisma.prospect.findMany({
        where: { statut: { not: 'converti' }, ...(opts.excludeProspectId ? { id: { not: opts.excludeProspectId } } : {}), OR: ou as Prisma.ProspectWhereInput[] },
        select: { id: true, nom: true, prenom: true, telephone: true, telephoneNormalise: true, numeroCni: true, nui: true, dateNaissance: true },
        take: 200,
      });
      prospects.forEach((p) => evaluer('prospect', p));
    }
  }
  return resultats.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);
}

/**
 * Applique la règle de création : une correspondance exacte est bloquante (409, sans dérogation),
 * les ressemblances sont renvoyées pour avertir.
 */
export async function controlerAvantCreation(sujet: SujetDoublon, opts: Parameters<typeof rechercherDoublons>[1] = {}): Promise<CandidatDoublon[]> {
  const candidats = await rechercherDoublons(sujet, opts);
  const exacts = candidats.filter((c) => c.exact);
  if (exacts.length > 0) {
    const e = exacts[0];
    const err = new ErreurMetier(
      `Une personne avec ${e.motifs.includes('telephone') ? 'le même téléphone' : e.motifs.includes('cni') ? 'la même pièce d\'identité' : 'le même NUI'} existe déjà : ${e.prenom ?? ''} ${e.nom} (${e.entite} n°${e.id}). Fusionnez les fiches avant de continuer.`,
      409,
      { candidats: exacts },
    ) as ErreurMetier & { code: string };
    err.code = 'DOUBLON_EXACT';
    throw err;
  }
  return candidats;
}

/** Paires de clients du périmètre qui partagent téléphone, pièce ou NUI. */
export async function rapportDoublons(p: Portee, q: { page?: number; per_page?: number } = {}) {
  const perPage = Math.min(100, Math.max(1, Number(q.per_page) || 25));
  const page = Math.max(1, Number(q.page) || 1);
  const where = { ...whereClients(p), fusionneDansId: null } as Prisma.ClientWhereInput;
  // Regroupement en mémoire sur trois colonnes : plus simple et plus sûr qu'un GROUP BY par champ.
  const lignes = await prisma.client.findMany({ where, select: { id: true, telephoneNormalise: true, numeroCni: true, nui: true }, orderBy: { id: 'asc' } });
  const groupes: { cle: string; motif: string; ids: number[] }[] = [];
  for (const [champ, motif, nettoyer] of [
    ['telephoneNormalise', 'telephone', (v: string) => v],
    ['numeroCni', 'cni', norm],
    ['nui', 'nui', norm],
  ] as const) {
    const parValeur = new Map<string, number[]>();
    for (const l of lignes) {
      const brut = l[champ];
      if (!brut) continue;
      const valeur = nettoyer(brut);
      if (!valeur) continue;
      parValeur.set(valeur, [...(parValeur.get(valeur) ?? []), l.id]);
    }
    for (const [valeur, ids] of parValeur) if (ids.length > 1) groupes.push({ cle: `${motif}:${valeur}`, motif, ids });
  }
  const total = groupes.length;
  const tranche = groupes.slice((page - 1) * perPage, page * perPage);
  const ids = [...new Set(tranche.flatMap((g) => g.ids))];
  const fiches = await prisma.client.findMany({ where: { id: { in: ids } }, select: { id: true, nom: true, prenom: true, telephone: true, numeroCni: true, nui: true, dateNaissance: true, agenceId: true, createdAt: true, _count: { select: { comptes: true, demandesCredit: true } } } });
  const parId = new Map(fiches.map((f) => [f.id, f]));
  return { items: tranche.map((g) => ({ ...g, clients: g.ids.map((id) => parId.get(id)).filter(Boolean) })), meta: { page, per_page: perPage, total, total_pages: Math.ceil(total / perPage) } };
}

/**
 * Fusionne `source` dans `cible` : tout ce qui pointe vers la source est re-pointé, la source
 * devient une trace inactive qui désigne le client gardé. Les tables à clé composée
 * (portefeuilles, cibles de campagne, écartements de criblage) ne sont pas dupliquées.
 */
export async function fusionner(cibleId: number, sourceId: number, actor?: JwtPayload) {
  if (cibleId === sourceId) throw new ErreurMetier('Un client ne se fusionne pas avec lui-même.', 422);
  if (actor) { await assertVisible(actor, 'client', cibleId); await assertVisible(actor, 'client', sourceId); }
  const [cible, source] = await Promise.all([
    prisma.client.findUnique({ where: { id: cibleId }, select: { id: true, fusionneDansId: true, prospectId: true } }),
    prisma.client.findUnique({ where: { id: sourceId }, select: { id: true, fusionneDansId: true, prospectId: true, nom: true, prenom: true } }),
  ]);
  if (!cible || !source) throw new ErreurMetier('Client introuvable', 404);
  if (cible.fusionneDansId || source.fusionneDansId) throw new ErreurMetier('Un de ces clients a déjà été fusionné.', 409);

  const vers = { data: { clientId: cibleId } };
  const portefeuilles = await prisma.portefeuilleCollecte.findMany({ where: { clientId: sourceId } });
  const ciblesSource = await prisma.campagneCible.findMany({ where: { clientId: sourceId }, select: { id: true, campagneId: true } });
  const campagnesCible = new Set((await prisma.campagneCible.findMany({ where: { clientId: cibleId }, select: { campagneId: true } })).map((c) => c.campagneId));
  const scoreSource = await prisma.scoreClient.findUnique({ where: { clientId: sourceId } });
  const scoreCible = await prisma.scoreClient.findUnique({ where: { clientId: cibleId } });
  // Appétences (une par client et produit, recalculées chaque nuit) : celles que le client gardé a déjà
  // pour le même produit sont conservées, les doublons de la source sont supprimés au lieu d'être transférés.
  const produitsCible = (await prisma.appetenceProduit.findMany({ where: { clientId: cibleId }, select: { produitId: true } })).map((a) => a.produitId);

  await prisma.$transaction([
    prisma.compteClient.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.dossierKyc.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.pieceJointe.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.interaction.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.screeningVerification.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.sourceRevenu.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.chargeClient.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.demandeCredit.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.dossierRecouvrement.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.visiteTournee.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.objectifClient.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.appetenceProduit.deleteMany({ where: { clientId: sourceId, produitId: { in: produitsCible } } }),
    prisma.appetenceProduit.updateMany({ where: { clientId: sourceId }, ...vers }),
    prisma.localisation.updateMany({ where: { clientId: sourceId }, ...vers }),
    ...portefeuilles.map((p) => prisma.portefeuilleCollecte.upsert({ where: { agentId_clientId: { agentId: p.agentId, clientId: cibleId } }, update: {}, create: { agentId: p.agentId, clientId: cibleId } })),
    prisma.portefeuilleCollecte.deleteMany({ where: { clientId: sourceId } }),
    ...ciblesSource.filter((c) => !campagnesCible.has(c.campagneId)).map((c) => prisma.campagneCible.update({ where: { id: c.id }, data: { clientId: cibleId } })),
    prisma.campagneCible.deleteMany({ where: { clientId: sourceId } }),
    prisma.screeningEcartee.deleteMany({ where: { clientId: sourceId } }),
    ...(scoreSource && !scoreCible ? [prisma.scoreClient.update({ where: { clientId: sourceId }, data: { clientId: cibleId } })] : [prisma.scoreClient.deleteMany({ where: { clientId: sourceId } })]),
    // Le prospect d'origine suit le client gardé (un prospect → un client) ; la source devient une trace.
    ...(source.prospectId && !cible.prospectId ? [prisma.client.update({ where: { id: sourceId }, data: { prospectId: null } }), prisma.client.update({ where: { id: cibleId }, data: { prospectId: source.prospectId } })] : [prisma.client.update({ where: { id: sourceId }, data: { prospectId: null } })]),
    prisma.client.update({ where: { id: sourceId }, data: { statut: 'inactif', fusionneDansId: cibleId, telephoneNormalise: null, notes: `Fusionné dans le client n°${cibleId}` } }),
  ]);

  if (actor) {
    await consignerActe('client', cibleId, 'fusion', actor.sub, `Client n°${sourceId} absorbé`);
    await createLog({ utilisateurId: actor.sub, utilisateurLabel: actor.email, agenceId: actor.agenceId ?? undefined, module: 'marketing', action: 'FUSION_CLIENTS', entiteType: 'client', entiteId: cibleId, description: `Fusion du client n°${sourceId} (${source.prenom ?? ''} ${source.nom}) dans le client n°${cibleId}`, impact: '-1 doublon' });
  }
  return { cible: cibleId, source: sourceId };
}
