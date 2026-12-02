import { Prisma } from '@prisma/client';
import prisma from '../../lib/prisma';
import { JwtPayload } from '../../middleware/auth';
import { ErreurMetier } from '../../lib/rbac';
import { Point, coordonneesValides } from '../../lib/geo';
import {
  Portee, estGlobal, portee, whereAgences, whereAgents, whereClients, whereDemandes, whereDossiersRecouvrement, whereProspects, whereTournees,
} from '../../lib/portee';
import { enLigne, seuilActifMin } from '../agents/agents.service';

/**
 * Points cartographiques unifiés : une seule collection GeoJSON, filtrable, dont chaque entité
 * porte `type`, `id`, `etat` (clé visuelle), `libelle` et `lien` (page de la fiche). Le périmètre
 * est celui de `portee()` : un agent voit ses clients, un responsable son agence, la direction tout.
 */

export const TYPES_POINTS = [
  'agences', 'points_collecte', 'marches', 'zones',
  'clients', 'domiciles', 'activites', 'prospects', 'localisations', 'garanties',
  'credits', 'impayes', 'agents',
  'visites', 'arrivees', 'relances', 'photos',
] as const;
export type TypePoint = (typeof TYPES_POINTS)[number];

export interface FiltresPoints {
  types: TypePoint[];
  agence_id?: number;
  zone_id?: number;
  /** Fiche Agent (collecteur, recouvreur…). */
  agent_id?: number;
  /** Compte utilisateur (commercial, monteur, chargé de recouvrement). */
  utilisateur_id?: number;
  client_id?: number;
  search?: string;
  statut?: string;
  kyc?: 'valide' | 'en_cours' | 'rejete' | 'absent';
  retard_min?: number;
  actif?: boolean;
  date_debut?: Date;
  date_fin?: Date;
}

export const MAX_PAR_TYPE = 2000;

type Feature = { type: 'Feature'; geometry: unknown; properties: Record<string, unknown> };

const point = (lat: unknown, lng: unknown): Point | null => {
  if (lat == null || lng == null) return null;
  const p = { lat: Number(lat), lng: Number(lng) };
  return coordonneesValides(p) ? p : null;
};
const feature = (p: Point, props: Record<string, unknown>): Feature => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: props });
const nom = (p: { prenom?: string | null; nom: string }) => `${p.prenom ?? ''} ${p.nom}`.trim();
const contient = (v: string) => ({ contains: v, mode: 'insensitive' as const });
const periode = (f: FiltresPoints) => (f.date_debut || f.date_fin ? { gte: f.date_debut, lte: f.date_fin } : undefined);

/** Agence demandée explicitement : hors périmètre → 403 (comportement historique de `/sig/couches`). */
export async function agenceAutorisee(actor: JwtPayload | Portee, demandee?: number): Promise<number | undefined> {
  const p = 'niveau' in actor ? actor : await portee(actor);
  if (estGlobal(p, 'sig')) return demandee;
  if (!p.agenceId) throw new ErreurMetier("Aucune agence n'est associée à votre profil.", 403);
  if (demandee && demandee !== p.agenceId) throw new ErreurMetier('Agence hors de votre périmètre.', 403);
  return p.agenceId;
}

/** État KYC d'un client à partir de ses dossiers : le plus favorable l'emporte. */
function etatKyc(dossiers: { statut: string }[]): NonNullable<FiltresPoints['kyc']> {
  if (dossiers.some((d) => d.statut === 'valide')) return 'valide';
  if (dossiers.some((d) => d.statut === 'brouillon' || d.statut === 'en_controle')) return 'en_cours';
  if (dossiers.some((d) => d.statut === 'rejete')) return 'rejete';
  return 'absent';
}
const whereKycClient = (kyc: FiltresPoints['kyc']): Prisma.ClientWhereInput => {
  switch (kyc) {
    case 'valide': return { dossiersKyc: { some: { statut: 'valide' } } };
    case 'en_cours': return { dossiersKyc: { some: { statut: { in: ['brouillon', 'en_controle'] } }, none: { statut: 'valide' } } };
    case 'rejete': return { dossiersKyc: { some: { statut: 'rejete' }, none: { statut: { in: ['valide', 'brouillon', 'en_controle'] } } } };
    case 'absent': return { dossiersKyc: { none: { statut: { in: ['valide', 'brouillon', 'en_controle', 'rejete'] } } } };
    default: return {};
  }
};

/** Filtres communs aux clients (périmètre, agence, zone, agent, commercial, recherche, statut, KYC). */
function whereClient(p: Portee, f: FiltresPoints, agenceId?: number): Prisma.ClientWhereInput {
  const w: Prisma.ClientWhereInput[] = [whereClients(p)];
  if (agenceId) w.push({ agenceId });
  if (f.zone_id) w.push({ zoneId: f.zone_id });
  if (f.client_id) w.push({ id: f.client_id });
  if (f.utilisateur_id) w.push({ commercialId: f.utilisateur_id });
  if (f.agent_id) w.push({ OR: [{ portefeuilles: { some: { agentId: f.agent_id, actif: true } } }, { commercial: { agent: { id: f.agent_id } } }] });
  if (f.statut) w.push({ statut: f.statut as Prisma.EnumStatutClientFilter });
  if (f.kyc) w.push(whereKycClient(f.kyc));
  if (f.search) w.push({ OR: [{ nom: contient(f.search) }, { prenom: contient(f.search) }, { telephone: contient(f.search) }, { numeroCni: contient(f.search) }] });
  return { AND: w };
}

function whereDemande(p: Portee, f: FiltresPoints, agenceId?: number): Prisma.DemandeCreditWhereInput {
  const w: Prisma.DemandeCreditWhereInput[] = [whereDemandes(p)];
  if (agenceId) w.push({ agenceId });
  if (f.zone_id) w.push({ zoneId: f.zone_id });
  if (f.client_id) w.push({ clientId: f.client_id });
  if (f.utilisateur_id) w.push({ OR: [{ monteParId: f.utilisateur_id }, { client: { commercialId: f.utilisateur_id } }] });
  if (f.agent_id) w.push({ client: { OR: [{ portefeuilles: { some: { agentId: f.agent_id, actif: true } } }, { commercial: { agent: { id: f.agent_id } } }] } });
  if (f.search) w.push({ OR: [{ reference: contient(f.search) }, { client: { nom: contient(f.search) } }, { client: { prenom: contient(f.search) } }] });
  return { AND: w };
}

function whereDossier(p: Portee, f: FiltresPoints, agenceId?: number): Prisma.DossierRecouvrementWhereInput {
  const w: Prisma.DossierRecouvrementWhereInput[] = [whereDossiersRecouvrement(p)];
  if (agenceId) w.push({ agenceId });
  if (f.zone_id) w.push({ zoneId: f.zone_id });
  if (f.client_id) w.push({ clientId: f.client_id });
  if (f.utilisateur_id) w.push({ agentId: f.utilisateur_id });
  if (f.agent_id) w.push({ agent: { agent: { id: f.agent_id } } });
  if (f.retard_min) w.push({ joursRetard: { gte: f.retard_min } });
  if (f.search) w.push({ OR: [{ reference: contient(f.search) }, { client: { nom: contient(f.search) } }, { client: { prenom: contient(f.search) } }] });
  return { AND: w };
}

/** Types qui n'ont pas de sens quand on cible un client précis : ils sont alors vides. */
const SANS_CLIENT: TypePoint[] = ['prospects', 'agents', 'marches', 'points_collecte', 'arrivees'];

async function couche(type: TypePoint, p: Portee, f: FiltresPoints, agenceId: number | undefined, seuil: number): Promise<{ features: Feature[]; tronque: boolean }> {
  const coordonnees = { latitude: { not: null }, longitude: { not: null } } as const;
  const take = MAX_PAR_TYPE + 1;
  const tronquer = <T>(l: T[]) => ({ liste: l.slice(0, MAX_PAR_TYPE), tronque: l.length > MAX_PAR_TYPE });
  const parAgence = agenceId ? { agenceId } : {};
  const parZone = f.zone_id ? { zoneId: f.zone_id } : {};
  const dates = periode(f);
  if (f.client_id && SANS_CLIENT.includes(type)) return { features: [], tronque: false };

  switch (type) {
    case 'agences': {
      const l = await prisma.agence.findMany({ where: { ...coordonnees, actif: true, ...whereAgences(p), ...(agenceId ? { id: agenceId } : {}), ...(f.search ? { nom: contient(f.search) } : {}) }, select: { id: true, nom: true, ville: true, latitude: true, longitude: true } });
      return { features: l.map((a) => feature(point(a.latitude, a.longitude) as Point, { type, id: a.id, etat: 'actif', libelle: a.nom, lien: '/dashboard/parametres/agences', ville: a.ville })), tronque: false };
    }
    case 'points_collecte': {
      const l = await prisma.pointService.findMany({ where: { ...coordonnees, actif: true, agence: whereAgences(p), ...parAgence, ...(f.search ? { nom: contient(f.search) } : {}) }, select: { id: true, nom: true, code: true, latitude: true, longitude: true, agence: { select: { nom: true } } } });
      return { features: l.map((x) => feature(point(x.latitude, x.longitude) as Point, { type, id: x.id, etat: 'actif', libelle: x.nom, lien: '/dashboard/parametres/organisation', code: x.code, agence: x.agence.nom })), tronque: false };
    }
    case 'marches': {
      const scope: Prisma.MarcheWhereInput = p.niveau === 'global' ? {} : p.agenceId ? { agenceId: p.agenceId } : { id: -1 };
      const l = await prisma.marche.findMany({ where: { ...coordonnees, actif: true, ...scope, ...parAgence, ...parZone, ...(f.agent_id ? { agents: { some: { agentId: f.agent_id } } } : {}), ...(f.search ? { nom: contient(f.search) } : {}) }, select: { id: true, nom: true, type: true, latitude: true, longitude: true, _count: { select: { clients: true, agents: true } } } });
      return { features: l.map((m) => feature(point(m.latitude, m.longitude) as Point, { type, id: m.id, etat: m.type, libelle: m.nom, lien: '/dashboard/parametres/marches', nb_clients: m._count.clients, nb_collecteurs: m._count.agents })), tronque: false };
    }
    case 'zones': {
      const scope: Prisma.ZoneWhereInput = p.niveau === 'global' ? {} : p.agenceId ? { agenceId: p.agenceId } : { id: -1 };
      const l = await prisma.zone.findMany({ where: { actif: true, geometrie: { not: Prisma.DbNull }, ...scope, ...parAgence, ...(f.zone_id ? { id: f.zone_id } : {}), ...(f.agent_id ? { agents: { some: { agentId: f.agent_id } } } : {}) }, select: { id: true, nom: true, type: true, geometrie: true, _count: { select: { clients: true, agents: true } } } });
      return { features: l.filter((z) => z.geometrie).map((z) => ({ type: 'Feature' as const, geometry: z.geometrie, properties: { type, id: z.id, etat: z.type, libelle: z.nom, lien: '/dashboard/parametres/zones', nb_clients: z._count.clients, nb_agents: z._count.agents } })), tronque: false };
    }
    case 'clients':
    case 'domiciles':
    case 'activites': {
      const where = whereClient(p, f, agenceId);
      const coord = type === 'activites' ? { latitudeActivite: { not: null }, longitudeActivite: { not: null } } : type === 'domiciles' ? coordonnees : { OR: [coordonnees, { latitudeActivite: { not: null }, longitudeActivite: { not: null } }] };
      const l = await prisma.client.findMany({
        where: { AND: [where, coord] },
        select: { id: true, nom: true, prenom: true, statut: true, telephone: true, quartier: true, latitude: true, longitude: true, latitudeActivite: true, longitudeActivite: true, secteurActivite: true, zone: { select: { nom: true } }, commercial: { select: { prenom: true, nom: true } }, dossiersKyc: { select: { statut: true } }, _count: { select: { comptes: true, demandesCredit: { where: { statut: 'decaissee' } } } } },
        take, orderBy: { id: 'asc' },
      });
      const { liste, tronque } = tronquer(l);
      const features = liste.map((c) => {
        const pt = type === 'domiciles' ? point(c.latitude, c.longitude) : type === 'activites' ? point(c.latitudeActivite, c.longitudeActivite) : (point(c.latitudeActivite, c.longitudeActivite) ?? point(c.latitude, c.longitude));
        if (!pt) return null;
        const kyc = etatKyc(c.dossiersKyc);
        return feature(pt, { type, id: c.id, etat: c.statut !== 'actif' ? c.statut : `kyc_${kyc}`, libelle: nom(c), lien: `/dashboard/marketing/clients/${c.id}`, statut: c.statut, kyc, telephone: c.telephone, quartier: c.quartier, zone: c.zone?.nom ?? null, commercial: nom(c.commercial), activite: c.secteurActivite, nb_comptes: c._count.comptes, nb_credits: c._count.demandesCredit });
      }).filter((x): x is Feature => x !== null);
      return { features, tronque };
    }
    case 'prospects': {
      const w: Prisma.ProspectWhereInput[] = [whereProspects(p), coordonnees, { statut: f.statut ? (f.statut as Prisma.EnumStatutProspectFilter) : { notIn: ['converti', 'perdu'] } }];
      if (agenceId) w.push({ commercial: { agenceId } });
      if (f.zone_id) w.push({ zoneId: f.zone_id });
      if (f.utilisateur_id) w.push({ commercialId: f.utilisateur_id });
      if (f.agent_id) w.push({ commercial: { agent: { id: f.agent_id } } });
      if (f.search) w.push({ OR: [{ nom: contient(f.search) }, { prenom: contient(f.search) }, { telephone: contient(f.search) }] });
      if (dates) w.push({ createdAt: dates });
      const l = await prisma.prospect.findMany({ where: { AND: w }, select: { id: true, nom: true, prenom: true, statut: true, telephone: true, quartier: true, latitude: true, longitude: true, commercial: { select: { prenom: true, nom: true } } }, take, orderBy: { id: 'asc' } });
      const { liste, tronque } = tronquer(l);
      return { features: liste.map((c) => { const pt = point(c.latitude, c.longitude); return pt ? feature(pt, { type, id: c.id, etat: c.statut, libelle: nom(c), lien: `/dashboard/marketing/prospects/${c.id}`, statut: c.statut, telephone: c.telephone, quartier: c.quartier, commercial: nom(c.commercial) }) : null; }).filter((x): x is Feature => x !== null), tronque };
    }
    case 'localisations':
    case 'garanties': {
      // Localisations multiples (Lot 2) : domicile, activité, garantie, marché… d'un client ou d'une garantie de crédit.
      const w: Prisma.LocalisationWhereInput[] = [];
      if (type === 'garanties') w.push({ garantie: { demande: whereDemande(p, f, agenceId) } });
      else w.push({ OR: [{ client: whereClient(p, f, agenceId) }, ...(f.client_id ? [] : [{ prospect: { AND: [whereProspects(p), ...(agenceId ? [{ commercial: { agenceId } }] : [])] } }]), { garantie: { demande: whereDemande(p, f, agenceId) } }] });
      if (f.zone_id) w.push({ zoneId: f.zone_id });
      if (dates) w.push({ releveAt: dates });
      const l = await prisma.localisation.findMany({
        where: { AND: w },
        select: { id: true, type: true, latitude: true, longitude: true, libelle: true, adresse: true, principale: true, source: true, releveAt: true, clientId: true, prospectId: true, client: { select: { nom: true, prenom: true } }, prospect: { select: { nom: true, prenom: true } }, garantie: { select: { id: true, type: true, description: true, demandeId: true, demande: { select: { reference: true, client: { select: { nom: true, prenom: true } } } } } } },
        take, orderBy: { id: 'asc' },
      });
      const { liste, tronque } = tronquer(l);
      return {
        features: liste.map((x) => {
          const pt = point(x.latitude, x.longitude); if (!pt) return null;
          const porteur = x.client ? nom(x.client) : x.prospect ? nom(x.prospect) : x.garantie ? nom(x.garantie.demande.client) : '';
          const lien = x.garantie ? `/dashboard/credits/${x.garantie.demandeId}` : x.clientId ? `/dashboard/marketing/clients/${x.clientId}` : x.prospectId ? `/dashboard/marketing/prospects/${x.prospectId}` : null;
          const libelle = x.garantie ? `Garantie ${x.garantie.type} · ${porteur}` : `${x.libelle ?? x.type} · ${porteur}`;
          return feature(pt, { type, id: x.id, etat: x.garantie ? x.garantie.type : x.type, libelle, lien, principale: x.principale, source: x.source, adresse: x.adresse, releve_at: x.releveAt, client_id: x.clientId, prospect_id: x.prospectId, garantie_id: x.garantie?.id ?? null, reference: x.garantie?.demande.reference ?? null, description: x.garantie?.description ?? null });
        }).filter((x): x is Feature => x !== null), tronque,
      };
    }
    case 'credits': {
      const where = whereDemande(p, f, agenceId);
      const l = await prisma.demandeCredit.findMany({
        where: { AND: [where, { statut: f.statut ? (f.statut as Prisma.EnumStatutDemandeCreditFilter) : 'decaissee' }, ...(dates ? [{ createdAt: dates }] : [])] },
        select: { id: true, reference: true, statut: true, montantAccorde: true, montantDemande: true, latitude: true, longitude: true, client: { select: { id: true, nom: true, prenom: true, latitude: true, longitude: true, latitudeActivite: true, longitudeActivite: true } }, dossiersRecouvrement: { where: { statut: { notIn: ['regularise', 'irrecouvrable'] } }, select: { id: true, classe: true, joursRetard: true }, take: 1 } },
        take, orderBy: { id: 'asc' },
      });
      const { liste, tronque } = tronquer(l);
      return {
        features: liste.map((d) => {
          const pt = point(d.latitude, d.longitude) ?? point(d.client.latitudeActivite, d.client.longitudeActivite) ?? point(d.client.latitude, d.client.longitude); if (!pt) return null;
          const dossier = d.dossiersRecouvrement[0];
          return feature(pt, { type, id: d.id, etat: dossier ? `retard_${dossier.classe}` : d.statut, libelle: `${d.reference} · ${nom(d.client)}`, lien: `/dashboard/credits/${d.id}`, reference: d.reference, statut: d.statut, client: nom(d.client), client_id: d.client.id, montant: Number(d.montantAccorde ?? d.montantDemande), jours_retard: dossier?.joursRetard ?? 0, dossier_id: dossier?.id ?? null });
        }).filter((x): x is Feature => x !== null), tronque,
      };
    }
    case 'impayes': {
      const where = whereDossier(p, f, agenceId);
      const l = await prisma.dossierRecouvrement.findMany({
        where: { AND: [where, { statut: f.statut ? (f.statut as Prisma.EnumStatutRecouvrementFilter) : { notIn: ['regularise', 'irrecouvrable'] } }] },
        select: { id: true, reference: true, statut: true, classe: true, joursRetard: true, montantImpaye: true, penalites: true, latitude: true, longitude: true, client: { select: { id: true, nom: true, prenom: true, telephone: true, latitude: true, longitude: true, latitudeActivite: true, longitudeActivite: true } }, agent: { select: { prenom: true, nom: true } }, demandeId: true },
        take, orderBy: { id: 'asc' },
      });
      const { liste, tronque } = tronquer(l);
      return {
        features: liste.map((d) => {
          const pt = point(d.latitude, d.longitude) ?? point(d.client.latitudeActivite, d.client.longitudeActivite) ?? point(d.client.latitude, d.client.longitude); if (!pt) return null;
          return feature(pt, { type, id: d.id, etat: d.classe, libelle: `${d.reference} · ${nom(d.client)}`, lien: `/dashboard/recouvrement/${d.id}`, reference: d.reference, statut: d.statut, classe: d.classe, jours_retard: d.joursRetard, montant: Number(d.montantImpaye) + Number(d.penalites), client: nom(d.client), client_id: d.client.id, telephone: d.client.telephone, agent: d.agent ? nom(d.agent) : null, demande_id: d.demandeId });
        }).filter((x): x is Feature => x !== null), tronque,
      };
    }
    case 'agents': {
      const w: Prisma.AgentWhereInput[] = [whereAgents(p), coordonnees];
      if (agenceId) w.push({ utilisateur: { agenceId } });
      if (f.zone_id) w.push({ zones: { some: { zoneId: f.zone_id } } });
      if (f.agent_id) w.push({ id: f.agent_id });
      if (f.utilisateur_id) w.push({ utilisateurId: f.utilisateur_id });
      if (f.search) w.push({ OR: [{ matricule: contient(f.search) }, { utilisateur: { nom: contient(f.search) } }, { utilisateur: { prenom: contient(f.search) } }] });
      const l = await prisma.agent.findMany({ where: { AND: w }, select: { id: true, matricule: true, type: true, secteur: true, latitude: true, longitude: true, dernierePositionAt: true, utilisateur: { select: { id: true, prenom: true, nom: true, agence: { select: { id: true, nom: true } }, equipe: { select: { nom: true } } } } } });
      const features = l.map((a) => {
        const pt = point(a.latitude, a.longitude); if (!pt) return null;
        const actif = enLigne(a.dernierePositionAt, seuil);
        if (f.actif !== undefined && actif !== f.actif) return null;
        return feature(pt, { type, id: a.id, etat: actif ? 'en_ligne' : 'hors_ligne', libelle: nom(a.utilisateur), lien: `/dashboard/collecte/agents/${a.id}`, matricule: a.matricule, type_agent: a.type, secteur: a.secteur, en_ligne: actif, derniere_position: a.dernierePositionAt, minutes_depuis_position: a.dernierePositionAt ? Math.floor((Date.now() - a.dernierePositionAt.getTime()) / 60000) : null, utilisateur_id: a.utilisateur.id, agence_id: a.utilisateur.agence?.id ?? null, agence: a.utilisateur.agence?.nom ?? null, equipe: a.utilisateur.equipe?.nom ?? null, initiales: `${a.utilisateur.prenom[0] ?? ''}${a.utilisateur.nom[0] ?? ''}` });
      }).filter((x): x is Feature => x !== null);
      return { features, tronque: false };
    }
    case 'visites': {
      const w: Prisma.VisiteTerrainWhereInput[] = [{ demande: whereDemande(p, f, agenceId) }, coordonnees];
      if (f.utilisateur_id) w.push({ visiteParId: f.utilisateur_id });
      if (dates) w.push({ dateVisite: dates });
      const l = await prisma.visiteTerrain.findMany({ where: { AND: w }, select: { id: true, dateVisite: true, latitude: true, longitude: true, compteRendu: true, demandeId: true, demande: { select: { reference: true, client: { select: { nom: true, prenom: true } } } }, visitePar: { select: { prenom: true, nom: true } }, _count: { select: { photos: true } } }, take, orderBy: { dateVisite: 'desc' } });
      const { liste, tronque } = tronquer(l);
      return { features: liste.map((v) => { const pt = point(v.latitude, v.longitude); return pt ? feature(pt, { type, id: v.id, etat: 'visite', libelle: `Visite ${v.demande.reference} · ${nom(v.demande.client)}`, lien: `/dashboard/credits/${v.demandeId}`, date: v.dateVisite, par: nom(v.visitePar), compte_rendu: v.compteRendu.slice(0, 200), nb_photos: v._count.photos }) : null; }).filter((x): x is Feature => x !== null), tronque };
    }
    case 'arrivees': {
      const w: Prisma.VisiteTourneeWhereInput[] = [{ tournee: whereTournees(p) }, { latitudeArrivee: { not: null }, longitudeArrivee: { not: null } }];
      if (agenceId) w.push({ tournee: { agenceId } });
      if (f.zone_id) w.push({ tournee: { zoneId: f.zone_id } });
      if (f.agent_id) w.push({ tournee: { agentId: f.agent_id } });
      if (f.utilisateur_id) w.push({ tournee: { agent: { utilisateurId: f.utilisateur_id } } });
      if (f.search) w.push({ libelle: contient(f.search) });
      if (dates) w.push({ arriveeAt: dates });
      const l = await prisma.visiteTournee.findMany({ where: { AND: w }, select: { id: true, libelle: true, statut: true, cibleType: true, clientId: true, prospectId: true, dossierId: true, arriveeAt: true, latitudeArrivee: true, longitudeArrivee: true, presenceValidee: true, tourneeId: true, tournee: { select: { reference: true, agent: { select: { utilisateur: { select: { prenom: true, nom: true } } } } } } }, take, orderBy: { arriveeAt: 'desc' } });
      const { liste, tronque } = tronquer(l);
      return { features: liste.map((v) => { const pt = point(v.latitudeArrivee, v.longitudeArrivee); return pt ? feature(pt, { type, id: v.id, etat: v.presenceValidee ? 'validee' : 'non_validee', libelle: `${v.libelle} · ${nom(v.tournee.agent.utilisateur)}`, lien: `/dashboard/terrain/tournees/${v.tourneeId}`, statut: v.statut, cible: v.cibleType, client_id: v.clientId, prospect_id: v.prospectId, dossier_id: v.dossierId, arrivee_at: v.arriveeAt, presence_validee: v.presenceValidee, tournee: v.tournee.reference }) : null; }).filter((x): x is Feature => x !== null), tronque };
    }
    case 'relances': {
      const w: Prisma.RelanceRecouvrementWhereInput[] = [{ dossier: whereDossier(p, f, agenceId) }, coordonnees];
      if (f.utilisateur_id) w.push({ agentId: f.utilisateur_id });
      if (dates) w.push({ relanceAt: dates });
      const l = await prisma.relanceRecouvrement.findMany({ where: { AND: w }, select: { id: true, niveau: true, canal: true, resultat: true, relanceAt: true, latitude: true, longitude: true, dossierId: true, dossier: { select: { reference: true, client: { select: { nom: true, prenom: true } } } }, agent: { select: { prenom: true, nom: true } } }, take, orderBy: { relanceAt: 'desc' } });
      const { liste, tronque } = tronquer(l);
      return { features: liste.map((r) => { const pt = point(r.latitude, r.longitude); return pt ? feature(pt, { type, id: r.id, etat: `niveau_${r.niveau}`, libelle: `Relance N${r.niveau} · ${nom(r.dossier.client)}`, lien: `/dashboard/recouvrement/${r.dossierId}`, niveau: r.niveau, canal: r.canal, resultat: r.resultat, date: r.relanceAt, par: r.agent ? nom(r.agent) : null, reference: r.dossier.reference }) : null; }).filter((x): x is Feature => x !== null), tronque };
    }
    case 'photos': {
      const w: Prisma.PieceJointeWhereInput[] = [coordonnees, { archiveAt: null }];
      if (p.niveau !== 'global' || f.client_id || f.zone_id || f.utilisateur_id || f.agent_id || f.search || agenceId) {
        w.push({ OR: [{ client: whereClient(p, f, agenceId) }, { demandeCredit: whereDemande(p, f, agenceId) }, { visite: { demande: whereDemande(p, f, agenceId) } }, ...(f.client_id ? [] : [{ prospect: { AND: [whereProspects(p), ...(agenceId ? [{ commercial: { agenceId } }] : [])] } }])] });
      }
      if (dates) w.push({ OR: [{ prisAt: dates }, { prisAt: null, createdAt: dates }] });
      const l = await prisma.pieceJointe.findMany({ where: { AND: w }, select: { id: true, intitule: true, url: true, typeMime: true, categorie: true, prisAt: true, createdAt: true, latitude: true, longitude: true, clientId: true, prospectId: true, demandeCreditId: true, visite: { select: { demandeId: true } } }, take, orderBy: { id: 'desc' } });
      const { liste, tronque } = tronquer(l);
      return { features: liste.map((x) => { const pt = point(x.latitude, x.longitude); if (!pt) return null; const demandeId = x.demandeCreditId ?? x.visite?.demandeId ?? null; const lien = demandeId ? `/dashboard/credits/${demandeId}` : x.clientId ? `/dashboard/marketing/clients/${x.clientId}` : x.prospectId ? `/dashboard/marketing/prospects/${x.prospectId}` : null; return feature(pt, { type, id: x.id, etat: x.typeMime?.startsWith('image/') ? 'image' : 'document', libelle: x.intitule, lien, url: x.url, categorie: x.categorie, pris_at: x.prisAt ?? x.createdAt, client_id: x.clientId, prospect_id: x.prospectId, demande_id: demandeId }); }).filter((x): x is Feature => x !== null), tronque };
    }
  }
}

export interface ResultatPoints {
  collection: { type: 'FeatureCollection'; features: Feature[] };
  meta: { seuil_actif_min: number; par_type: Record<string, number>; tronques: TypePoint[]; agence_id: number | null; niveau: Portee['niveau'] };
}

export async function points(actor: JwtPayload, f: FiltresPoints): Promise<ResultatPoints> {
  const [p, seuil] = await Promise.all([portee(actor), seuilActifMin()]);
  const agenceId = await agenceAutorisee(p, f.agence_id);
  const features: Feature[] = [];
  const par_type: Record<string, number> = {};
  const tronques: TypePoint[] = [];
  for (const type of f.types) {
    const r = await couche(type, p, f, agenceId, seuil);
    features.push(...r.features);
    par_type[type] = r.features.length;
    if (r.tronque) tronques.push(type);
  }
  return { collection: { type: 'FeatureCollection', features }, meta: { seuil_actif_min: seuil, par_type, tronques, agence_id: agenceId ?? null, niveau: p.niveau } };
}
