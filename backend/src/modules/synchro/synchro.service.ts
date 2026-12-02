import fs from 'fs';
import path from 'path';
import prisma from '../../lib/prisma';
import { JwtPayload } from '../../middleware/auth';
import { ErreurMetier } from '../../lib/rbac';
import { parametre } from '../../lib/parametres';
import { normaliserTelephone } from '../../lib/sms';
import { PAS } from '../../lib/finance/amortissement';
import { parserCsv, nombreCsv, dateCsv, booleenCsv } from './csv';
import { TABLES_SYNCHRO, TableSynchro, controlerEntetes, tableDictionnaire } from './dictionnaire';
import * as conv from './correspondances';

/**
 * Import des extraits core banking (Lot 6b). Chaque table est importée par `idCoreBanking` (upsert) dans
 * l'ordre du dictionnaire ; une ligne dont la référence (client, compte, contrat…) est inconnue est
 * rejetée avec sa raison, jamais créée à moitié. Les soldes, capitaux restants dus et montants payés sont
 * copiés tels quels : le core banking reste la référence, le CRM n'en recalcule rien.
 *
 * Les fiches déjà saisies dans le CRM sans `idCoreBanking` sont rattachées plutôt que dupliquées quand une
 * clé naturelle concorde (téléphone normalisé ou pièce d'identité pour un client, numéro pour un compte,
 * référence pour un contrat, rang pour une échéance).
 */

export interface Rejet { ligne: number; id: string | null; raison: string }
export interface Rapport {
  lues: number; importees: number; creees: number; mises_a_jour: number; rattachees: number; rejetees: number;
  rejets: Rejet[]; jointures_manquantes: Record<string, number>; avertissements: Record<string, number>; colonnes_inconnues: string[];
}
const MAX_REJETS_CONSERVES = 500;

type Ligne = Record<string, string>;
const val = (l: Ligne, k: string): string | null => { const x = l[k]; return x === undefined || x === null || x.trim() === '' ? null : x.trim(); };
const num = (l: Ligne, k: string) => nombreCsv(val(l, k));
const date = (l: Ligne, k: string) => dateCsv(val(l, k));
const tronquer = (t: string, n = 200) => (t.length > n ? `${t.slice(0, n)}…` : t);

class Contexte {
  rapport: Rapport = { lues: 0, importees: 0, creees: 0, mises_a_jour: 0, rattachees: 0, rejetees: 0, rejets: [], jointures_manquantes: {}, avertissements: {}, colonnes_inconnues: [] };
  rejeter(ligne: number, id: string | null, raison: string, jointure?: string) {
    this.rapport.rejetees++;
    if (this.rapport.rejets.length < MAX_REJETS_CONSERVES) this.rapport.rejets.push({ ligne, id, raison: tronquer(raison) });
    if (jointure) this.rapport.jointures_manquantes[jointure] = (this.rapport.jointures_manquantes[jointure] ?? 0) + 1;
  }
  avertir(code: string) { this.rapport.avertissements[code] = (this.rapport.avertissements[code] ?? 0) + 1; }
  cree() { this.rapport.creees++; this.rapport.importees++; }
  maj() { this.rapport.mises_a_jour++; this.rapport.importees++; }
  rattache() { this.rapport.rattachees++; this.rapport.importees++; }
}

/** Clés `idCoreBanking` → identifiant CRM, chargées par lots pour les jointures. */
async function cartographier<T extends { idCoreBanking: string | null }>(
  cles: (string | null)[], charger: (lot: string[]) => Promise<T[]>,
): Promise<Map<string, T>> {
  const uniques = [...new Set(cles.filter((c): c is string => !!c))];
  const m = new Map<string, T>();
  for (let i = 0; i < uniques.length; i += 1000) {
    for (const r of await charger(uniques.slice(i, i + 1000))) if (r.idCoreBanking) m.set(r.idCoreBanking, r);
  }
  return m;
}

async function parametreEntier(cle: string): Promise<number | null> {
  const v = await parametre<unknown>(cle).catch(() => null);
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isInteger(n) || n <= 0 ? null : n;
}

/** Agents par `codeCoreBanking` : l'agent de la transaction, ou l'utilisateur qui a encaissé. */
async function agentsParCode(codes: (string | null)[]) {
  const uniques = [...new Set(codes.filter((c): c is string => !!c))];
  const m = new Map<string, { id: number; utilisateurId: number }>();
  if (uniques.length === 0) return m;
  for (const a of await prisma.agent.findMany({ where: { codeCoreBanking: { in: uniques } }, select: { id: true, utilisateurId: true, codeCoreBanking: true } })) m.set(a.codeCoreBanking as string, a);
  return m;
}

// ─── Importeurs, un par table ─────────────────────────────────────────────────

async function importerProduits(lignes: Ligne[], ctx: Contexte) {
  const groupe = (await prisma.groupeProduit.findFirst({ where: { nom: 'Core banking' } })) ?? (await prisma.groupeProduit.create({ data: { nom: 'Core banking', description: 'Produits importés des core bankings (Cloudbank, Auxobank)', couleur: '#64748b' } }));
  const existants = await cartographier(lignes.map((l) => val(l, 'idCoreBanking')), (lot) => prisma.produit.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  for (const [i, l] of lignes.entries()) {
    const id = val(l, 'idCoreBanking'); const nom = val(l, 'nom'); const code = val(l, 'code');
    if (!id) { ctx.rejeter(i + 2, null, 'idCoreBanking absent'); continue; }
    if (!nom) { ctx.rejeter(i + 2, id, 'nom absent'); continue; }
    const typeBrut = (val(l, 'type') ?? 'autre').toLowerCase();
    const type = typeBrut === 'epargne' || typeBrut === 'credit' ? typeBrut : 'autre';
    const dateFin = date(l, 'dateFin');
    const actif = !dateFin || dateFin.getTime() > Date.now();
    try {
      const existant = existants.get(id);
      if (existant) { await prisma.produit.update({ where: { id: existant.id }, data: { nom, type, actif } }); ctx.maj(); continue; }
      const parCode = code ? await prisma.produit.findUnique({ where: { code }, select: { id: true, idCoreBanking: true } }) : null;
      if (parCode && !parCode.idCoreBanking) { await prisma.produit.update({ where: { id: parCode.id }, data: { idCoreBanking: id, nom, type, actif } }); ctx.rattache(); continue; }
      if (parCode) ctx.avertir('code_produit_deja_pris');
      await prisma.produit.create({ data: { nom, code: parCode ? null : code, type, actif, groupeId: groupe.id, idCoreBanking: id, description: `Importé du core banking (code ${code ?? '—'})` } });
      ctx.cree();
    } catch (e) { ctx.rejeter(i + 2, id, (e as Error).message); }
  }
}

async function importerClients(lignes: Ligne[], ctx: Contexte) {
  const agenceId = await parametreEntier('synchro.agence_defaut');
  const commercialId = await parametreEntier('synchro.commercial_defaut');
  if (!agenceId || !commercialId) throw new ErreurMetier("Paramétrez `synchro.agence_defaut` et `synchro.commercial_defaut` (Paramètres › Système) avant d'importer des clients : chaque client doit avoir une agence et un gestionnaire.", 422);
  const existants = await cartographier(lignes.map((l) => val(l, 'idCoreBanking')), (lot) => prisma.client.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  for (const [i, l] of lignes.entries()) {
    const id = val(l, 'idCoreBanking'); const nom = val(l, 'nom');
    if (!id) { ctx.rejeter(i + 2, null, 'idCoreBanking absent'); continue; }
    if (!nom) { ctx.rejeter(i + 2, id, 'nom absent'); continue; }
    const telephone = val(l, 'telephone');
    const telephoneNormalise = normaliserTelephone(telephone);
    const numeroCni = val(l, 'pieceIdentiteNumero');
    const bloque = booleenCsv(val(l, 'estBloque'));
    const numeroTiers = val(l, 'numeroTiers');
    const motifBlocage = val(l, 'blocageMotif');
    const notes = [numeroTiers ? `Tiers core banking ${numeroTiers}` : null, motifBlocage ? `Blocage : ${motifBlocage}` : null].filter(Boolean).join(' · ') || null;
    const donnees = {
      nom, prenom: val(l, 'prenom'), dateNaissance: date(l, 'dateNaissance'), numeroCni, telephone: telephone ?? '', telephoneNormalise,
      statut: conv.convertirStatutClient(val(l, 'statutCompte'), bloque), synchroAt: date(l, 'dateMiseAJour') ?? new Date(),
    };
    if (!telephone) ctx.avertir('sans_telephone');
    if (!numeroCni) ctx.avertir('sans_piece_identite');
    try {
      const existant = existants.get(id);
      if (existant) { await prisma.client.update({ where: { id: existant.id }, data: donnees }); ctx.maj(); continue; }
      // Client déjà saisi dans le CRM (même téléphone ou même pièce) : on le rattache au lieu de le dupliquer.
      const cles = [...(telephoneNormalise ? [{ telephoneNormalise }] : []), ...(numeroCni ? [{ numeroCni }] : [])];
      const jumeau = cles.length ? await prisma.client.findFirst({ where: { idCoreBanking: null, fusionneDansId: null, OR: cles }, select: { id: true }, orderBy: { id: 'asc' } }) : null;
      if (jumeau) { await prisma.client.update({ where: { id: jumeau.id }, data: { ...donnees, idCoreBanking: id, notes: notes ?? undefined } }); ctx.rattache(); continue; }
      if (cles.length && (await prisma.client.count({ where: { OR: cles } })) > 0) ctx.avertir('doublon_probable_autre_identifiant');
      // `email` et `adresse` sont des chaînes obligatoires du modèle historique : vides tant que le core banking ne les fournit pas.
      await prisma.client.create({ data: { ...donnees, idCoreBanking: id, agenceId, commercialId, typePersonne: 'physique', notes, email: val(l, 'email') ?? '', adresse: val(l, 'adresse') ?? '' } });
      ctx.cree();
    } catch (e) { ctx.rejeter(i + 2, id, (e as Error).message); }
  }
}

async function importerComptes(lignes: Ligne[], ctx: Contexte) {
  const clients = await cartographier(lignes.map((l) => val(l, 'clientIdCoreBanking')), (lot) => prisma.client.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  const codes = [...new Set(lignes.map((l) => val(l, 'produitCode')).filter((c): c is string => !!c))];
  const produits = new Map((await prisma.produit.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } })).map((p) => [p.code as string, p.id]));
  const existants = await cartographier(lignes.map((l) => val(l, 'idCoreBanking')), (lot) => prisma.compteClient.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  for (const [i, l] of lignes.entries()) {
    const id = val(l, 'idCoreBanking'); const numero = val(l, 'numero');
    if (!id) { ctx.rejeter(i + 2, null, 'idCoreBanking absent'); continue; }
    if (!numero) { ctx.rejeter(i + 2, id, 'numero absent'); continue; }
    const client = clients.get(val(l, 'clientIdCoreBanking') ?? '');
    if (!client) { ctx.rejeter(i + 2, id, `client ${val(l, 'clientIdCoreBanking') ?? '?'} inconnu (importez d'abord les clients)`, 'clients'); continue; }
    const produitId = produits.get(val(l, 'produitCode') ?? '');
    if (!produitId) { ctx.rejeter(i + 2, id, `produit de code ${val(l, 'produitCode') ?? '?'} inconnu (importez d'abord les produits)`, 'produits'); continue; }
    const solde = num(l, 'solde');
    if (solde === null) { ctx.rejeter(i + 2, id, 'solde absent ou illisible'); continue; }
    const devise = val(l, 'devise');
    if (devise && devise.toUpperCase() !== 'XAF') ctx.avertir('devise_non_xaf');
    const donnees = { clientId: client.id, produitId, solde, statut: conv.convertirStatutCompte(val(l, 'statut')), synchroAt: date(l, 'dateDerniereMiseAJour') ?? new Date() };
    try {
      const existant = existants.get(id);
      if (existant) { await prisma.compteClient.update({ where: { id: existant.id }, data: donnees }); ctx.maj(); continue; }
      const parNumero = await prisma.compteClient.findUnique({ where: { numero }, select: { id: true, idCoreBanking: true } });
      if (parNumero && !parNumero.idCoreBanking) { await prisma.compteClient.update({ where: { id: parNumero.id }, data: { ...donnees, idCoreBanking: id } }); ctx.rattache(); continue; }
      if (parNumero) { ctx.rejeter(i + 2, id, `numéro de compte ${numero} déjà porté par un autre compte importé (${parNumero.idCoreBanking})`); continue; }
      await prisma.compteClient.create({ data: { ...donnees, numero, idCoreBanking: id, dateOuverture: date(l, 'dateOuverture') ?? new Date() } });
      ctx.cree();
    } catch (e) { ctx.rejeter(i + 2, id, (e as Error).message); }
  }
}

async function importerTransactions(lignes: Ligne[], ctx: Contexte) {
  const comptes = await cartographier(lignes.map((l) => val(l, 'compteIdCoreBanking')), (lot) => prisma.compteClient.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  const agents = await agentsParCode(lignes.map((l) => val(l, 'agentCodeCoreBanking')));
  const agentSysteme = await parametreEntier('synchro.agent_systeme');
  const existants = await cartographier(lignes.map((l) => val(l, 'idCoreBanking')), (lot) => prisma.transaction.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  for (const [i, l] of lignes.entries()) {
    const id = val(l, 'idCoreBanking');
    if (!id) { ctx.rejeter(i + 2, null, 'idCoreBanking absent'); continue; }
    const compte = comptes.get(val(l, 'compteIdCoreBanking') ?? '');
    if (!compte) { ctx.rejeter(i + 2, id, `compte ${val(l, 'compteIdCoreBanking') ?? '?'} inconnu (importez d'abord les comptes)`, 'comptes'); continue; }
    const montantBrut = num(l, 'montant');
    const sens = conv.convertirTypeTransaction(val(l, 'type'), montantBrut);
    if (!sens || montantBrut === null || montantBrut === 0) { ctx.rejeter(i + 2, id, `type « ${val(l, 'type') ?? ''} » ou montant illisible`); continue; }
    // Un montant négatif annule le mouvement : il est enregistré en sens inverse pour que l'historique reste exact.
    const type = sens.annulation ? (sens.type === 'credit' ? 'debit' : 'credit') : sens.type;
    if (sens.annulation) ctx.avertir('annulations_inversees');
    const dateOperation = date(l, 'dateOperation');
    if (!dateOperation) { ctx.rejeter(i + 2, id, 'dateOperation absente ou illisible'); continue; }
    const codeAgent = val(l, 'agentCodeCoreBanking');
    const agentId = (codeAgent ? agents.get(codeAgent)?.id : undefined) ?? agentSysteme;
    if (!agentId) { ctx.rejeter(i + 2, id, codeAgent ? `agent ${codeAgent} inconnu (Agent.codeCoreBanking) et aucun agent système paramétré` : 'agent absent et `synchro.agent_systeme` non paramétré', 'agents'); continue; }
    if (!codeAgent || !agents.has(codeAgent)) ctx.avertir('agent_systeme_utilise');
    const donnees = { compteId: compte.id, type: type as 'credit' | 'debit', montant: Math.abs(montantBrut), soldeAvant: num(l, 'soldeAvant') ?? 0, soldeApres: num(l, 'soldeApres') ?? 0, motif: [sens.annulation ? 'Annulation' : null, val(l, 'motif')].filter(Boolean).join(' · ') || null, agentId, createdAt: dateOperation };
    try {
      const existant = existants.get(id);
      if (existant) { await prisma.transaction.update({ where: { id: existant.id }, data: { soldeAvant: donnees.soldeAvant, soldeApres: donnees.soldeApres, motif: donnees.motif } }); ctx.maj(); continue; }
      const reference = val(l, 'referenceExterne');
      try {
        await prisma.transaction.create({ data: { ...donnees, idCoreBanking: id, recuNumero: reference } });
      } catch (e) {
        // Numéro de reçu déjà utilisé (un reçu peut couvrir plusieurs mouvements) : on garde la référence dans le motif.
        if ((e as { code?: string }).code !== 'P2002' || !reference) throw e;
        ctx.avertir('reference_recu_partagee');
        await prisma.transaction.create({ data: { ...donnees, idCoreBanking: id, motif: [donnees.motif, `réf. ${reference}`].filter(Boolean).join(' · ') } });
      }
      ctx.cree();
    } catch (e) { ctx.rejeter(i + 2, id, (e as Error).message); }
  }
}

async function importerContrats(lignes: Ligne[], ctx: Contexte) {
  const commercialId = await parametreEntier('synchro.commercial_defaut');
  if (!commercialId) throw new ErreurMetier("Paramétrez `synchro.commercial_defaut` avant d'importer des contrats : chaque dossier a un monteur.", 422);
  const produitCredit = await prisma.produit.findFirst({ where: { type: 'credit', actif: true }, orderBy: { id: 'asc' }, select: { id: true } });
  if (!produitCredit) throw new ErreurMetier('Aucun produit de crédit actif dans le CRM : importez les produits ou créez-en un.', 422);
  const clients = await cartographier(lignes.map((l) => val(l, 'clientIdCoreBanking')), (lot) => prisma.client.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true, agenceId: true, zoneId: true } }));
  const comptes = await cartographier(lignes.map((l) => val(l, 'compteDecaissementIdCoreBanking')), (lot) => prisma.compteClient.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  const existants = await cartographier(lignes.map((l) => val(l, 'idCoreBanking')), (lot) => prisma.demandeCredit.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  for (const [i, l] of lignes.entries()) {
    const id = val(l, 'idCoreBanking'); const reference = val(l, 'reference');
    if (!id) { ctx.rejeter(i + 2, null, 'idCoreBanking absent'); continue; }
    if (!reference) { ctx.rejeter(i + 2, id, 'reference absente'); continue; }
    const client = clients.get(val(l, 'clientIdCoreBanking') ?? '');
    if (!client) { ctx.rejeter(i + 2, id, `client ${val(l, 'clientIdCoreBanking') ?? '?'} inconnu`, 'clients'); continue; }
    const montant = num(l, 'montantAccorde');
    if (!montant || montant <= 0) { ctx.rejeter(i + 2, id, 'montantAccorde absent ou nul'); continue; }
    const periodicite = await conv.convertirPeriodicite(val(l, 'periodicite'));
    if (!periodicite) { ctx.rejeter(i + 2, id, `périodicité « ${val(l, 'periodicite') ?? ''} » inconnue : complétez le paramètre synchro.periodicites`); continue; }
    const duree = num(l, 'duree');
    if (!duree || duree <= 0) { ctx.rejeter(i + 2, id, 'duree absente ou nulle'); continue; }
    const pas = PAS[periodicite];
    // `duree` est un nombre d'échéances : ramené en mois (un mois commercial = 30 jours pour les pas en jours).
    const dureeMois = Math.max(1, pas.mois ? Math.round(duree * pas.mois) : Math.ceil((duree * (pas.jours as number)) / 30));
    const dateDecaissement = date(l, 'dateDecaissement');
    const statut = conv.convertirStatutContrat(val(l, 'statut'), dateDecaissement);
    const donnees = {
      clientId: client.id, agenceId: client.agenceId, zoneId: client.zoneId, montantDemande: montant, montantAccorde: montant, dureeMois, dureeAccordeeMois: dureeMois, periodicite,
      tauxApplique: conv.convertirTaux(num(l, 'tauxInteretAnnuel')), statut, dateDecaissement, compteDecaissementId: comptes.get(val(l, 'compteDecaissementIdCoreBanking') ?? '')?.id ?? null, synchroAt: new Date(),
    };
    try {
      const existant = existants.get(id);
      if (existant) { await prisma.demandeCredit.update({ where: { id: existant.id }, data: donnees }); ctx.maj(); continue; }
      const parReference = await prisma.demandeCredit.findUnique({ where: { reference }, select: { id: true, idCoreBanking: true } });
      if (parReference && !parReference.idCoreBanking) { await prisma.demandeCredit.update({ where: { id: parReference.id }, data: { ...donnees, idCoreBanking: id } }); ctx.rattache(); continue; }
      if (parReference) { ctx.rejeter(i + 2, id, `référence ${reference} déjà portée par un autre contrat importé (${parReference.idCoreBanking})`); continue; }
      await prisma.demandeCredit.create({ data: { ...donnees, reference, idCoreBanking: id, produitId: produitCredit.id, typeCredit: 'individuel', objet: 'Contrat importé du core banking', monteParId: commercialId, dateDecision: dateDecaissement, dateSoumission: dateDecaissement } });
      ctx.cree();
    } catch (e) { ctx.rejeter(i + 2, id, (e as Error).message); }
  }
}

async function importerEcheances(lignes: Ligne[], ctx: Contexte) {
  const contrats = await cartographier(lignes.map((l) => val(l, 'contratIdCoreBanking')), (lot) => prisma.demandeCredit.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  const existants = await cartographier(lignes.map((l) => val(l, 'idCoreBanking')), (lot) => prisma.echeance.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  for (const [i, l] of lignes.entries()) {
    const id = val(l, 'idCoreBanking');
    if (!id) { ctx.rejeter(i + 2, null, 'idCoreBanking absent'); continue; }
    const contrat = contrats.get(val(l, 'contratIdCoreBanking') ?? '');
    if (!contrat) { ctx.rejeter(i + 2, id, `contrat ${val(l, 'contratIdCoreBanking') ?? '?'} inconnu (importez d'abord les contrats)`, 'contrats'); continue; }
    const numero = num(l, 'numero'); const dateEch = date(l, 'dateEcheance');
    const capital = num(l, 'capital'); const interet = num(l, 'interet'); const montantTotal = num(l, 'montantTotal');
    if (!numero || numero < 1) { ctx.rejeter(i + 2, id, 'numero absent'); continue; }
    if (!dateEch) { ctx.rejeter(i + 2, id, 'dateEcheance absente ou illisible'); continue; }
    if (capital === null || interet === null || montantTotal === null) { ctx.rejeter(i + 2, id, 'capital, interet ou montantTotal illisible'); continue; }
    const montantPaye = num(l, 'montantPaye') ?? 0;
    const statut = conv.convertirStatutEcheance(val(l, 'statut'), montantPaye, montantTotal, dateEch);
    const donnees = {
      dateEcheance: dateEch, capital, interet, frais: num(l, 'frais') ?? 0, tva: num(l, 'tva') ?? 0, penalite: num(l, 'penalite') ?? 0, montantTotal, montantPaye,
      capitalRestantDu: num(l, 'capitalRestantDu') ?? 0, statut, datePaiement: statut === 'payee' ? dateEch : null,
    };
    try {
      const existant = existants.get(id);
      if (existant) { await prisma.echeance.update({ where: { id: existant.id }, data: donnees }); ctx.maj(); continue; }
      const parRang = await prisma.echeance.findUnique({ where: { demandeId_numero: { demandeId: contrat.id, numero: Math.round(numero) } }, select: { id: true, idCoreBanking: true } });
      if (parRang && !parRang.idCoreBanking) { await prisma.echeance.update({ where: { id: parRang.id }, data: { ...donnees, idCoreBanking: id } }); ctx.rattache(); continue; }
      if (parRang) { ctx.rejeter(i + 2, id, `échéance n°${numero} déjà importée pour ce contrat (${parRang.idCoreBanking})`); continue; }
      await prisma.echeance.create({ data: { ...donnees, demandeId: contrat.id, numero: Math.round(numero), idCoreBanking: id } });
      ctx.cree();
    } catch (e) { ctx.rejeter(i + 2, id, (e as Error).message); }
  }
}

async function importerRemboursements(lignes: Ligne[], ctx: Contexte) {
  const commercialId = await parametreEntier('synchro.commercial_defaut');
  const contrats = await cartographier(lignes.map((l) => val(l, 'contratIdCoreBanking')), (lot) => prisma.demandeCredit.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  const echeances = await cartographier(lignes.map((l) => val(l, 'echeanceIdCoreBanking')), (lot) => prisma.echeance.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  const agents = await agentsParCode(lignes.map((l) => val(l, 'agentCodeCoreBanking')));
  const existants = await cartographier(lignes.map((l) => val(l, 'idCoreBanking')), (lot) => prisma.remboursement.findMany({ where: { idCoreBanking: { in: lot } }, select: { id: true, idCoreBanking: true } }));
  for (const [i, l] of lignes.entries()) {
    const id = val(l, 'idCoreBanking');
    if (!id) { ctx.rejeter(i + 2, null, 'idCoreBanking absent'); continue; }
    const contrat = contrats.get(val(l, 'contratIdCoreBanking') ?? '');
    if (!contrat) { ctx.rejeter(i + 2, id, `contrat ${val(l, 'contratIdCoreBanking') ?? '?'} inconnu`, 'contrats'); continue; }
    const montant = num(l, 'montant');
    const { mode, annulation } = conv.convertirModeReglement(val(l, 'modeReglement'), montant);
    if (montant === null || montant === 0) { ctx.rejeter(i + 2, id, 'montant absent ou nul'); continue; }
    // Une annulation n'est pas rejouée : les montants payés des échéances, copiés du core banking, la reflètent déjà.
    if (annulation) { ctx.rejeter(i + 2, id, 'annulation de règlement : non importée (les échéances portent déjà les montants corrigés)'); continue; }
    const datePaiement = date(l, 'dateReglement');
    if (!datePaiement) { ctx.rejeter(i + 2, id, 'dateReglement absente ou illisible'); continue; }
    const codeAgent = val(l, 'agentCodeCoreBanking');
    const recuParId = (codeAgent ? agents.get(codeAgent)?.utilisateurId : undefined) ?? commercialId;
    if (!recuParId) { ctx.rejeter(i + 2, id, codeAgent ? `agent ${codeAgent} inconnu et synchro.commercial_defaut non paramétré` : 'agent absent et synchro.commercial_defaut non paramétré', 'agents'); continue; }
    if (!codeAgent || !agents.has(codeAgent)) ctx.avertir('encaisseur_par_defaut');
    const echeanceCle = val(l, 'echeanceIdCoreBanking');
    const echeanceId = echeanceCle ? echeances.get(echeanceCle)?.id ?? null : null;
    if (echeanceCle && !echeanceId) ctx.avertir('echeance_inconnue_non_bloquante');
    try {
      if (existants.has(id)) { ctx.maj(); continue; }
      await prisma.remboursement.create({ data: { demandeId: contrat.id, echeanceId, montant: Math.abs(montant), mode, reference: val(l, 'referenceRecu'), datePaiement, recuParId, type: 'echeance', idCoreBanking: id } });
      ctx.cree();
    } catch (e) { ctx.rejeter(i + 2, id, (e as Error).message); }
  }
}

const IMPORTEURS: Record<TableSynchro, (lignes: Ligne[], ctx: Contexte) => Promise<void>> = {
  produits: importerProduits, clients: importerClients, comptes: importerComptes, transactions: importerTransactions,
  contrats: importerContrats, echeances: importerEcheances, remboursements: importerRemboursements,
};

/**
 * Un même `idCoreBanking` répété dans l'extrait (les extraits Cloudbank en contiennent) : seule la dernière
 * occurrence est retenue, les autres sont comptées en avertissement. Les lignes sans identifiant passent
 * telles quelles : l'importeur les rejette avec leur numéro de ligne.
 */
function dedoublonner(lignes: Ligne[], ctx: Contexte): Ligne[] {
  const derniere = new Map<string, number>();
  lignes.forEach((l, i) => { const id = val(l, 'idCoreBanking'); if (id) derniere.set(id, i); });
  return lignes.filter((l, i) => {
    const id = val(l, 'idCoreBanking');
    if (!id || derniere.get(id) === i) return true;
    ctx.avertir('identifiants_dupliques_dans_le_fichier');
    return false;
  });
}

// ─── Orchestration ────────────────────────────────────────────────────────────

export interface DemandeImport { source: string; table: TableSynchro; fichier: string; contenu: Buffer | string; lanceParId?: number | null }

/** Importe un fichier : enregistre l'import, contrôle l'en-tête, applique l'importeur de la table, conserve le rapport. */
export async function importerFichier(d: DemandeImport) {
  const def = tableDictionnaire(d.table);
  if (!def) throw new ErreurMetier(`Table inconnue : ${d.table}. Tables : ${TABLES_SYNCHRO.join(', ')}.`, 422);
  const imp = await prisma.importSynchro.create({ data: { source: d.source, table: d.table, fichier: d.fichier, lanceParId: d.lanceParId ?? null } });
  const ctx = new Contexte();
  try {
    const csv = parserCsv(d.contenu);
    ctx.rapport.lues = csv.lignes.length;
    const ctrl = controlerEntetes(def, csv.entetes);
    ctx.rapport.colonnes_inconnues = ctrl.inconnues;
    if (ctrl.manquantes.length > 0) throw new ErreurMetier(`Colonnes obligatoires absentes : ${ctrl.manquantes.join(', ')}. Téléchargez le template ${d.table}.csv.`, 422);
    if (csv.lignes.length === 0) throw new ErreurMetier('Le fichier ne contient aucune ligne de données.', 422);
    await IMPORTEURS[d.table](dedoublonner(csv.lignes, ctx), ctx);
    return prisma.importSynchro.update({
      where: { id: imp.id },
      data: { statut: 'termine', lignesLues: ctx.rapport.lues, lignesImportees: ctx.rapport.importees, lignesRejetees: ctx.rapport.rejetees, rapport: ctx.rapport as never, termineAt: new Date() },
      include: { lancePar: { select: { prenom: true, nom: true } } },
    });
  } catch (e) {
    const message = (e as Error).message;
    await prisma.importSynchro.update({ where: { id: imp.id }, data: { statut: 'echec', lignesLues: ctx.rapport.lues, lignesImportees: ctx.rapport.importees, lignesRejetees: ctx.rapport.rejetees, rapport: { ...ctx.rapport, erreur: message } as never, termineAt: new Date() } });
    throw e instanceof ErreurMetier ? e : new ErreurMetier(`Import interrompu : ${message}`, 500);
  }
}

export async function listerImports(limite = 50) {
  return prisma.importSynchro.findMany({ orderBy: { id: 'desc' }, take: limite, select: { id: true, source: true, table: true, fichier: true, statut: true, lignesLues: true, lignesImportees: true, lignesRejetees: true, createdAt: true, termineAt: true, lancePar: { select: { prenom: true, nom: true } } } });
}

export async function obtenirImport(id: number) {
  const imp = await prisma.importSynchro.findUnique({ where: { id }, include: { lancePar: { select: { prenom: true, nom: true } } } });
  if (!imp) throw new ErreurMetier('Import introuvable', 404);
  return imp;
}

/** Nom de fichier attendu pour une table, souple sur la casse et le pluriel (`Client.csv`, `clients.csv`, `echeance.csv`…). */
const SINGULIERS: Record<TableSynchro, string> = { produits: 'produit', clients: 'client', comptes: 'compte', transactions: 'transaction', contrats: 'contrat', echeances: 'echeance', remboursements: 'remboursement' };
export function fichierPourTable(noms: string[], table: TableSynchro): string | undefined {
  const motif = new RegExp(`^${SINGULIERS[table]}s?\\.csv$`, 'i');
  return noms.find((n) => motif.test(n.normalize('NFD').replace(/[̀-ͯ]/g, '')));
}

/**
 * Import d'un dossier complet (dépôt SFTP, extraction nocturne) dans l'ordre du dictionnaire. Tâche
 * `synchro_core_banking` du planificateur ; `SYNCHRO_DIR` par défaut. Un fichier absent est ignoré.
 */
export async function executerDepuisDossier(dossier = process.env.SYNCHRO_DIR, actor?: JwtPayload, source = 'dossier') {
  if (!dossier) throw new ErreurMetier("Aucun dossier de dépôt des extraits n'est défini : demandez à l'administrateur technique de le configurer, ou importez les fichiers un par un.", 422);
  if (!fs.existsSync(dossier)) throw new ErreurMetier(`Dossier introuvable : ${dossier}`, 422);
  const noms = fs.readdirSync(dossier);
  const resultats: { table: TableSynchro; fichier: string | null; import_id?: number; statut: string; lues?: number; importees?: number; rejetees?: number; erreur?: string }[] = [];
  for (const table of TABLES_SYNCHRO) {
    const fichier = fichierPourTable(noms, table);
    if (!fichier) { resultats.push({ table, fichier: null, statut: 'absent' }); continue; }
    try {
      const imp = await importerFichier({ source, table, fichier, contenu: fs.readFileSync(path.join(dossier, fichier)), lanceParId: actor?.sub ?? null });
      resultats.push({ table, fichier, import_id: imp.id, statut: imp.statut, lues: imp.lignesLues, importees: imp.lignesImportees, rejetees: imp.lignesRejetees });
    } catch (e) {
      resultats.push({ table, fichier, statut: 'echec', erreur: (e as Error).message });
    }
  }
  return { dossier, resultats };
}
