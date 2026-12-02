/**
 * Jeu de données de démonstration : l'agence de Bépanda (Douala) et tous les modules autour d'elle.
 *
 *   JOBS_ENABLED=false npx ts-node --transpile-only scripts/demo/bepanda.ts [--force]
 *
 * Tout est créé par les vraies routes de l'application (voir outils.ts). Les comptes de démonstration ont une
 * adresse en @demo.cecaw.cm et le mot de passe `Demo2026!`. À exécuter sur la base de DÉVELOPPEMENT uniquement.
 * Sauvegarde conseillée avant : voir backend/backups/avant-demo-*.sql.
 */
import prisma from '../../src/lib/prisma';
import { api, ok, essayer, demarrer, arreter, utilisateur, aleatoire, jourIso, pngFictif, fichier, MDP_DEMO, type Acteur } from './outils';
import { detecterImpayes } from '../../src/modules/recouvrement/recouvrement.service';
import { marquerRetards } from '../../src/modules/credit/credit.service';
import { recalculerScoresClients } from '../../src/lib/segmentation';
import { analyserAnomalies } from '../../src/lib/conformite';
import { recalculerObjectifs } from '../../src/modules/objectifs/objectifs.calcul';
import { genererRelancesCommerciales } from '../../src/lib/relancesCommerciales';

const AGENCE = 8;
const CENTRE = { lat: 4.0702, lng: 9.733 };
const rnd = aleatoire(20261112);
const log = (t: string) => console.log(t);
const titre = (t: string) => console.log(`\n== ${t}`);
const resultats: { etape: string; ok: boolean; detail?: string }[] = [];

async function etape(nom: string, fn: () => Promise<void>) {
  titre(nom);
  try { await fn(); resultats.push({ etape: nom, ok: true }); }
  catch (e) { const d = (e as Error).message; console.log(`  ECHEC : ${d}`); resultats.push({ etape: nom, ok: false, detail: d }); }
}

// ── Données de référence ──────────────────────────────────────────────────────
const QUARTIERS = ['Bépanda Omnisport', 'Bépanda Tonnerre', 'Cité des Palmiers', 'Bépanda Brasserie', 'Bépanda Mobil', 'Bépanda Carrefour'];
const NOMS = ['Mbarga', 'Fouda', 'Tchoumi', 'Njoya', 'Ewane', 'Kamdem', 'Nkoulou', 'Ngassa', 'Fotso', 'Eboa', 'Manga', 'Mbock', 'Ndongo', 'Abena', 'Ntamack', 'Atangana', 'Biyong', 'Tagne', 'Nana', 'Kenfack', 'Talla', 'Djomo', 'Simo', 'Tchatchou', 'Onana', 'Bella', 'Owona', 'Nguimfack', 'Kouam', 'Tsafack', 'Mbouda', 'Yondo', 'Ekobo', 'Etoa', 'Ndjock', 'Lontsi', 'Sandjo', 'Wamba', 'Tchinda', 'Mvogo'];
const PRENOMS_F = ['Marie', 'Josiane', 'Estelle', 'Prisca', 'Carine', 'Laure', 'Brigitte', 'Nadège', 'Solange', 'Rachel', 'Viviane', 'Clarisse', 'Mireille', 'Paulette', 'Odette'];
const PRENOMS_H = ['Jean', 'Paul', 'Alain', 'Serge', 'Patrick', 'Hervé', 'Thierry', 'Rodrigue', 'Bertrand', 'Fabrice', 'Landry', 'Félix', 'Désiré', 'Gaston', 'Roger'];
// [libellé du métier en base, revenu mensuel typique]
const ACTIVITES: [string, number][] = [
  ['Boutiquier', 280000], ['Restauratrice (call-box / nganda)', 210000], ['Couturier/couturière', 160000], ['Coiffeur/coiffeuse', 140000],
  ['Conducteur de moto-taxi', 150000], ['Transporteur de marchandises', 420000], ['Vendeuse de légumes', 120000], ['Grossiste', 650000],
  ['Menuisier', 230000], ['Réparateur électronique', 200000], ['Vendeur ambulant', 90000], ['Traiteur', 260000], ['Chauffeur de taxi', 240000],
];
const MORALES: { nom: string; forme: string; sigle?: string; activite: string }[] = [
  { nom: 'Établissements Tonnerre Distribution', forme: 'Ets', activite: 'Grossiste' },
  { nom: 'Bépanda Services Plus', forme: 'SARL', sigle: 'BSP', activite: 'Transporteur de marchandises' },
  { nom: 'GIE Les Femmes de Bépanda', forme: 'GIE', sigle: 'GIE-FB', activite: 'Vendeuse de légumes' },
  { nom: 'Atelier Menuiserie Moderne', forme: 'SARL', sigle: 'AMM', activite: 'Menuisier' },
  { nom: 'Restaurant Chez Mama Ngo', forme: 'Ets', activite: 'Restauratrice (call-box / nganda)' },
  { nom: 'Pharmacie du Carrefour', forme: 'SARL', sigle: 'PHC', activite: 'Boutiquier' },
];

// ── État partagé ───────────────────────────────────────────────────────────────
interface ClientDemo { id: number; nom: string; prenom: string | null; telephone: string; lat: number; lng: number; commercial: Acteur; morale: boolean; revenu: number; cni: string; collecte?: number; compteCollecte?: number }
const clients: ClientDemo[] = [];
const A: Record<string, Acteur> = {};
let collecteurs: Acteur[] = [];
let metiers: { id: number; nom: string; secteurId: number }[] = [];
let admin: Acteur;

async function main() {
  const force = process.argv.includes('--force');
  await demarrer();
  const deja = await prisma.client.count({ where: { agenceId: AGENCE } });
  if (deja > 0 && !force) { console.log(`L'agence ${AGENCE} contient déjà ${deja} client(s) : jeu déjà chargé. Relancer avec --force pour ajouter quand même.`); await arreter(); return; }

  admin = await connexionAdmin();
  const seulement = process.argv.find((a) => a.startsWith('--seulement='))?.split('=')[1];
  if (seulement === 'recouvrement') {
    const login = async (prenom: string, nom: string): Promise<Acteur> => {
      const email = `${prenom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '')}.${nom.toLowerCase()}@demo.cecaw.cm`;
      const r = await api(null, 'POST', '/auth/login', { identifiant: email, password: MDP_DEMO });
      const u = await prisma.utilisateur.findUniqueOrThrow({ where: { email }, select: { id: true } });
      return { id: u.id, token: r.corps.data.access_token, email, nom: `${prenom} ${nom}` };
    };
    A.recouv = await login('Thierry', 'Ndongo'); A.resp = await login('Nadège', 'Mbarga');
    await etape('6. Recouvrement', recouvrement);
    await arreter();
    return;
  }
  metiers = await prisma.metier.findMany({ select: { id: true, nom: true, secteurId: true } });

  await etape('1. Agence, zones, marchés, équipes et personnel', structure);
  await etape('2. Clients (personnes physiques et morales), situation financière', creerClients);
  await etape('3. Comptes, collecte journalière sur 14 jours, journées contrôlées et rapprochées', collecte);
  await etape('4. Dossiers KYC et contrôle des sanctions', kycEtSanctions);
  await etape('5. Demandes de crédit, décaissements, remboursements et retards', credits);
  await etape('6. Recouvrement', recouvrement);
  await etape('7. Prospects, interactions, campagnes et objectifs', marketing);
  await etape('8. Tournées du jour et positions des agents', tournees);
  await etape('9. Calcul des scores, alertes et relances', finitions);

  titre('Bilan');
  for (const r of resultats) console.log(`  ${r.ok ? 'OK ' : 'KO '} ${r.etape}${r.detail ? ` -> ${r.detail.slice(0, 200)}` : ''}`);
  await arreter();
  process.exit(resultats.every((r) => r.ok) ? 0 : 1);
}

async function connexionAdmin(): Promise<Acteur> {
  const r = await api(null, 'POST', '/auth/login', { identifiant: 'admin@cecaw.cm', password: 'Cecaw2025!' });
  const u = await prisma.utilisateur.findUniqueOrThrow({ where: { email: 'admin@cecaw.cm' }, select: { id: true } });
  return { id: u.id, token: r.corps.data.access_token, email: 'admin@cecaw.cm', nom: 'Administrateur' };
}

// ── 1. Structure ──────────────────────────────────────────────────────────────
async function structure() {
  await prisma.agence.update({ where: { id: AGENCE }, data: { code: 'BEP', adresse: 'Carrefour Bépanda Tonnerre, Douala', latitude: CENTRE.lat, longitude: CENTRE.lng } });
  const eqCom = await prisma.equipe.create({ data: { nom: 'Équipe Commerciale Bépanda', agenceId: AGENCE } });
  const eqCol = await prisma.equipe.create({ data: { nom: 'Équipe Collecte Bépanda', agenceId: AGENCE } });

  const def = (prenom: string, nom: string, roleHistorique: 'admin' | 'manager' | 'backoffice' | 'agent', codesRoles: string[], fonction: string, extra: object = {}) =>
    ({ prenom, nom, email: `${prenom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '')}.${nom.toLowerCase()}@demo.cecaw.cm`, roleHistorique, codesRoles, agenceId: AGENCE, fonction, ...extra });

  A.resp = await utilisateur(def('Nadège', 'Mbarga', 'manager', ['R04'], "Responsable d'agence Bépanda", { equipeId: eqCom.id }));
  A.com1 = await utilisateur(def('Éric', 'Tchoumi', 'agent', ['R05'], 'Chargé de clientèle', { equipeId: eqCom.id }));
  A.com2 = await utilisateur(def('Aïcha', 'Njoya', 'agent', ['R05'], 'Chargée de clientèle', { equipeId: eqCom.id }));
  A.com3 = await utilisateur(def('Patrick', 'Ewane', 'agent', ['R05'], 'Chargé de clientèle', { equipeId: eqCom.id }));
  const pos = (i: number) => ({ lat: CENTRE.lat + (i - 1) * 0.0012, lng: CENTRE.lng + (i - 1) * 0.0015 });
  const col = async (i: number, prenom: string, nom: string, secteur: string) =>
    utilisateur(def(prenom, nom, 'agent', ['R10'], 'Agent collecteur', { equipeId: eqCol.id, agent: { matricule: `BEP-C0${i}`, type: 'collecteur' as const, secteur, ...pos(i) } }));
  A.col1 = await col(1, 'Jean-Claude', 'Kamdem', 'Bépanda Omnisport et Tonnerre');
  A.col2 = await col(2, 'Brice', 'Nkoulou', 'Cité des Palmiers et Brasserie');
  A.col3 = await col(3, 'Sylvie', 'Ngassa', 'Bépanda Mobil et Carrefour');
  collecteurs = [A.col1, A.col2, A.col3];
  A.kyc = await utilisateur(def('Rodrigue', 'Fotso', 'backoffice', ['R06'], 'Agent KYC et conformité'));
  A.analyste = await utilisateur(def('Clarisse', 'Eboa', 'backoffice', ['R07'], 'Analyste crédit'));
  A.comite = await utilisateur(def('Hervé', 'Manga', 'manager', ['R08'], 'Membre du comité de crédit'));
  A.caisse = await utilisateur(def('Léa', 'Mbock', 'backoffice', ['R09'], 'Agent de caisse'));
  A.recouv = await utilisateur(def('Thierry', 'Ndongo', 'agent', ['R11'], 'Agent de recouvrement'));
  A.superv = await utilisateur(def('Moïse', 'Abena', 'backoffice', ['R12'], 'Superviseur terrain'));
  A.compta = await utilisateur(def('Josiane', 'Ntamack', 'backoffice', ['R14'], 'Comptable'));
  await prisma.equipe.update({ where: { id: eqCom.id }, data: { responsableId: A.resp.id } });
  await prisma.equipe.update({ where: { id: eqCol.id }, data: { responsableId: A.superv.id } });
  log(`  ${Object.keys(A).length} comptes créés (mot de passe ${MDP_DEMO})`);

  const zone = await prisma.zone.upsert({ where: { code: 'DLA-BEP' }, create: { nom: 'Zone Bépanda', code: 'DLA-BEP', type: 'zone', agenceId: AGENCE, latitude: CENTRE.lat, longitude: CENTRE.lng, population: 185000, potentielEstime: 450000000 }, update: {} });
  const secteurs: number[] = [];
  for (let i = 0; i < QUARTIERS.length; i++) {
    const s = await prisma.zone.upsert({
      where: { code: `DLA-BEP-0${i + 1}` },
      create: { nom: QUARTIERS[i], code: `DLA-BEP-0${i + 1}`, type: 'secteur', parentId: zone.id, agenceId: AGENCE, latitude: CENTRE.lat + (i % 3 - 1) * 0.004, longitude: CENTRE.lng + (Math.floor(i / 3) - 0.5) * 0.007, population: 22000 + i * 3000, potentielEstime: 60000000 + i * 8000000 },
      update: {},
    });
    secteurs.push(s.id);
  }
  for (const c of collecteurs) await prisma.zoneAgent.createMany({ data: [{ zoneId: zone.id, agentId: c.agentId!, principal: true }], skipDuplicates: true });
  const marches = [
    { nom: 'Marché de Bépanda', type: 'grand' as const, dx: 0.0005, dy: 0.0008 },
    { nom: 'Marché Tonnerre', type: 'moyen' as const, dx: 0.003, dy: -0.002 },
    { nom: 'Marché des Palmiers', type: 'petit' as const, dx: -0.003, dy: 0.0035 },
  ];
  for (const m of marches) await prisma.marche.create({ data: { nom: m.nom, type: m.type, zoneId: zone.id, agenceId: AGENCE, latitude: CENTRE.lat + m.dx, longitude: CENTRE.lng + m.dy } });
  log('  1 zone, 6 secteurs, 3 marchés');
}

// ── 2. Clients ────────────────────────────────────────────────────────────────
async function creerClients() {
  const marches = await prisma.marche.findMany({ where: { agenceId: AGENCE } });
  const commerciaux = [A.com1, A.com2, A.com3];
  const total = 40;
  for (let i = 0; i < total; i++) {
    const morale = i >= total - MORALES.length - 1 && i < total - 1;
    const comm = commerciaux[i % 3];
    const femme = rnd.suivant() < 0.5;
    const nom = rnd.choix(NOMS);
    const prenom = femme ? rnd.choix(PRENOMS_F) : rnd.choix(PRENOMS_H);
    const q = rnd.choix(QUARTIERS);
    const lat = CENTRE.lat + rnd.entre(-0.006, 0.006), lng = CENTRE.lng + rnd.entre(-0.007, 0.007);
    const tel = `6${rnd.choix([5, 7, 8, 9])}${String(rnd.entier(1000000, 9999999))}`;
    const cni = String(rnd.entier(100000000, 999999999));
    const metierNom = morale ? MORALES[i - (total - MORALES.length - 1)].activite : ACTIVITES[i % ACTIVITES.length][0];
    const revenuBase = (ACTIVITES.find((a) => a[0] === metierNom)?.[1] ?? 200000) * rnd.entre(0.8, 1.5);
    const revenu = Math.round(revenuBase / 5000) * 5000;
    const metier = metiers.find((m) => m.nom === metierNom);
    let corps: Record<string, unknown>;
    if (morale) {
      const m = MORALES[i - (total - MORALES.length - 1)];
      corps = { type_personne: 'morale', nom: m.nom, forme_juridique: m.forme, sigle: m.sigle, rccm: `RC/DLA/20${rnd.entier(15, 24)}/B/${rnd.entier(1000, 9999)}`, nui: `M0${rnd.entier(10, 24)}${rnd.entier(10000000, 99999999)}A`, capital_social: `${rnd.choix([1, 2, 5, 10])} 000 000` };
    } else if (i === total - 1) {
      // Homonyme volontaire d'une personne de la liste de surveillance interne : démontre le contrôle des sanctions.
      corps = { type_personne: 'physique', nom: 'Essomba', prenom: 'Rodolphe', genre: 'M' };
    } else {
      corps = { type_personne: 'physique', nom, prenom, genre: femme ? 'F' : 'M', date_naissance: `${rnd.entier(1962, 2000)}-${String(rnd.entier(1, 12)).padStart(2, '0')}-${String(rnd.entier(1, 28)).padStart(2, '0')}`, lieu_naissance: rnd.choix(['Douala', 'Yaoundé', 'Bafoussam', 'Édéa', 'Bamenda', 'Nkongsamba']), nationalite: 'Camerounaise', numero_cni: cni, situation_familiale: rnd.choix(['celibataire', 'marie', 'marie', 'divorce']), nombre_enfants: rnd.entier(0, 5) };
    }
    const email = !morale && rnd.suivant() < 0.35 ? `${String((corps.prenom as string) ?? 'contact').toLowerCase().replace(/[^a-z]/g, '')}.${nom.toLowerCase()}@gmail.com` : undefined;
    const c = await ok(comm.token, 'POST', '/clients', {
      ...corps, telephone: tel, email, adresse: `Rue ${rnd.entier(1, 60)}, ${q}`, quartier: q, ville: 'Douala',
      profession: metierNom, secteur_activite: metier ? undefined : undefined, revenu_mensuel: `${revenu} FCFA`, agence_id: AGENCE, commercial_id: comm.id,
      latitude: lat, longitude: lng, marche_id: marches[i % marches.length].id, secteur_id: metier?.secteurId ?? null, metier_id: metier?.id ?? null,
      canal_prefere: i % 4 === 0 ? 'whatsapp' : 'sms', referent_nom: `${rnd.choix(PRENOMS_H)} ${rnd.choix(NOMS)}`, referent_telephone: `6${rnd.choix([5, 7, 8, 9])}${rnd.entier(1000000, 9999999)}`, referent_relation: rnd.choix(['Frère', 'Épouse', 'Ami', 'Voisin']),
    });
    clients.push({ id: c.id, nom: (corps.nom as string), prenom: (corps.prenom as string) ?? null, telephone: tel, lat, lng, commercial: comm, morale, revenu, cni });

    // Situation financière : sources de revenus (une partie justifiée) et charges.
    const sources = [{ libelle: metierNom, nature: 'Activité principale', montant_mensuel: Math.round(revenu * 0.85), justifie: i % 3 !== 2 }];
    if (rnd.suivant() < 0.4) sources.push({ libelle: 'Activité secondaire', nature: 'Complément', montant_mensuel: Math.round(revenu * 0.15), justifie: false });
    const charges = [{ libelle: 'Loyer', categorie: 'Logement', montant_mensuel: Math.round(revenu * 0.2 / 5000) * 5000 }, { libelle: 'Scolarité et famille', categorie: 'Famille', montant_mensuel: Math.round(revenu * 0.15 / 5000) * 5000 }, { libelle: 'Transport et divers', categorie: 'Divers', montant_mensuel: Math.round(revenu * 0.08 / 5000) * 5000 }];
    await essayer(comm.token, 'PUT', `/kyc/clients/${c.id}/finances`, { anciennete_activite_mois: rnd.entier(8, 120), latitude_activite: lat + rnd.entre(-0.0006, 0.0006), longitude_activite: lng + rnd.entre(-0.0006, 0.0006), sources, charges });
    if (i % 3 !== 2) {
      const f = new FormData(); f.append('fichier', fichier('releve.pdf', Buffer.from('%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'), 'application/pdf'), 'releve.pdf');
      f.append('intitule', rnd.choix(['Relevé Mobile Money', 'Cahier de ventes', 'Facture de loyer'])); await essayer(comm.token, 'POST', `/kyc/clients/${c.id}/justificatifs-financiers`, f);
    }
  }
  const secteurs = await prisma.zone.findMany({ where: { agenceId: AGENCE, type: 'secteur' } });
  for (const c of clients) {
    const cl = await prisma.client.findUniqueOrThrow({ where: { id: c.id }, select: { quartier: true } });
    const z = secteurs.find((x) => x.nom === cl.quartier);
    if (z) await prisma.client.update({ where: { id: c.id }, data: { zoneId: z.id } });
  }
  log(`  ${clients.length} clients créés (dont ${clients.filter((c) => c.morale).length} personnes morales)`);
}

// ── 3. Comptes et collecte ────────────────────────────────────────────────────
async function collecte() {
  const resp = A.resp.token;
  // Comptes : collecte journalière pour les 18 premiers, épargne, courant et projet pour d'autres.
  for (let i = 0; i < clients.length; i++) {
    const c = clients[i];
    if (i < 18) { const cp = await ok(resp, 'POST', `/clients/${c.id}/comptes`, { produit_id: 4 }); c.compteCollecte = cp.id; }
    if (i % 2 === 0) await essayer(resp, 'POST', `/clients/${c.id}/comptes`, { produit_id: 7, solde_initial: rnd.entier(20, 600) * 1000 });
    if (i % 5 === 0) await essayer(resp, 'POST', `/clients/${c.id}/comptes`, { produit_id: 6, solde_initial: rnd.entier(50, 900) * 1000 });
    if (i % 7 === 0) await essayer(resp, 'POST', `/clients/${c.id}/comptes`, { produit_id: 1, solde_initial: rnd.entier(100, 400) * 1000 });
  }
  const collectes = clients.filter((c) => c.compteCollecte);
  for (let k = 0; k < collectes.length; k++) collectes[k].collecte = k % 3;
  for (let j = 0; j < 3; j++) await ok(A.superv.token, 'PUT', `/collecte/portefeuilles/${collecteurs[j].agentId}`, { client_ids: collectes.filter((c) => c.collecte === j).map((c) => c.id) });
  log(`  portefeuilles de collecte affectés (${collectes.length} clients répartis sur 3 collecteurs)`);

  // 14 jours de collecte : les encaissements passent par l'API (reçus, comptabilité, journée), puis la journée est
  // reportée à sa vraie date.
  const aujourdhui = new Date(); aujourdhui.setUTCHours(0, 0, 0, 0);
  const decaler = (j: number, h = 0) => { const d = new Date(aujourdhui); d.setUTCDate(d.getUTCDate() - j); d.setUTCHours(7 + h, rnd.entier(0, 59)); return d; };
  for (let jour = 14; jour >= 0; jour--) {
    const dateJour = decaler(jour);
    if ([0, 6].includes(dateJour.getUTCDay()) && jour > 0) continue; // pas de collecte le week-end
    for (let j = 0; j < 3; j++) {
      const col = collecteurs[j];
      const siens = collectes.filter((c) => c.collecte === j);
      const nb = jour === 0 ? Math.ceil(siens.length / 2) - 1 : rnd.entier(4, Math.min(6, siens.length));
      const choisis = [...siens].sort(() => rnd.suivant() - 0.5).slice(0, nb);
      for (let n = 0; n < choisis.length; n++) {
        const cl = choisis[n];
        const retrait = rnd.suivant() < 0.08 && jour > 2;
        await essayer(col.token, 'POST', `/comptes/${cl.compteCollecte}/transactions`, {
          type: retrait ? 'debit' : 'credit', montant: retrait ? rnd.choix([1000, 2000]) : rnd.choix([500, 1000, 1000, 1500, 2000, 2500, 3000, 5000]),
          motif: retrait ? 'Retrait demandé par le client' : 'Collecte journalière', agent_id: col.agentId, client_uid: `demo-${jour}-${j}-${n}-${cl.id}0000`,
        });
      }
      if (jour === 0) continue; // la journée du jour reste ouverte
      const journee = await prisma.journeeCollecte.findFirst({ where: { agentId: col.agentId!, date: aujourdhui } });
      if (!journee) continue;
      await prisma.journeeCollecte.update({ where: { id: journee.id }, data: { date: dateJour } });
      const txs = await prisma.transaction.findMany({ where: { journeeId: journee.id }, orderBy: { id: 'asc' } });
      for (let t = 0; t < txs.length; t++) {
        const quand = decaler(jour, t * 1.2);
        await prisma.transaction.update({ where: { id: txs[t].id }, data: { createdAt: quand } });
        await prisma.ecritureComptable.updateMany({ where: { entiteType: 'transaction', entiteId: txs[t].id }, data: { dateOperation: dateJour, periode: dateJour.toISOString().slice(0, 7) } });
      }
      const total = Number(journee.totalCollecte);
      const statut = jour >= 3 ? 'rapprochee' : jour === 2 ? 'controlee' : 'cloturee';
      const ecart = jour === 5 && j === 1 ? -1500 : 0;
      await prisma.journeeCollecte.update({
        where: { id: journee.id },
        data: {
          statut, clotureAt: decaler(jour, 9),
          ...(statut !== 'cloturee' ? { controleParId: A.superv.id, controleAt: decaler(jour, 10), commentaireControle: 'Reçus vérifiés.' } : {}),
          ...(statut === 'rapprochee' ? { montantVerse: total + ecart, ecart, rapprocheParId: A.caisse.id, rapprocheAt: decaler(jour, 11) } : {}),
        },
      });
    }
  }
  const nbTx = await prisma.transaction.count({ where: { compte: { client: { agenceId: AGENCE } } } });
  log(`  ${nbTx} opérations de collecte sur la période, journées rapprochées / contrôlées / à contrôler`);
}

// ── 4. KYC et sanctions ───────────────────────────────────────────────────────
const png = pngFictif();
async function ouvrirKyc(c: ClientDemo, mode: 'valide' | 'en_controle' | 'brouillon' | 'rejete') {
  const com = c.commercial;
  const d = await ok(com.token, 'POST', '/kyc/dossiers', { client_id: c.id });
  const piece = new FormData(); piece.append('type', 'cni'); piece.append('numero', c.cni); piece.append('date_expiration', `${2029 + (c.id % 5)}-06-30`);
  piece.append('autorite_delivrance', 'DGSN Douala'); piece.append('fichier', fichier('cni.png', png, 'image/png'), 'cni.png');
  await ok(com.token, 'POST', `/kyc/dossiers/${d.id}/pieces-identite`, piece);
  const doc = new FormData(); doc.append('fichier', fichier('facture-eau.pdf', Buffer.from('%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'), 'application/pdf'), 'facture-eau.pdf'); doc.append('intitule', "Facture d'eau domicile");
  await ok(com.token, 'POST', `/kyc/dossiers/${d.id}/documents`, doc);
  if (mode === 'brouillon') return d.id as number;
  await ok(com.token, 'POST', `/kyc/dossiers/${d.id}/soumettre`);
  if (mode === 'en_controle') return d.id as number;
  const det = await ok(A.kyc.token, 'GET', `/kyc/dossiers/${d.id}`);
  for (const pj of [...det.piecesJointes]) await essayer(A.kyc.token, 'POST', `/kyc/dossiers/${d.id}/consultations`, { piece_jointe_id: pj.id });
  if (mode === 'rejete') { await ok(A.kyc.token, 'POST', `/kyc/dossiers/${d.id}/rejeter`, { motif: 'Pièce illisible et adresse non vérifiable : à représenter avec une facture récente.' }); return d.id; }
  for (const ct of det.controles.filter((x: any) => x.resultat === null)) {
    await ok(A.kyc.token, 'PUT', `/kyc/dossiers/${d.id}/controles/${ct.id}`, { resultat: 'conforme', commentaire: `Contrôle ${ct.code} effectué : pièces examinées et cohérentes avec la fiche client.`, accepte_ecarts: true });
  }
  await ok(A.kyc.token, 'POST', `/kyc/dossiers/${d.id}/valider`);
  return d.id as number;
}

async function kycEtSanctions() {
  await ok(admin.token, 'POST', '/conformite/listes', { nom: 'Essomba', prenom: 'Rodolphe', categorie: 'pep', source: 'Liste interne CECAW', motif: 'Personne politiquement exposée (démonstration)', pays: 'Cameroun' });
  // Les 15 premiers clients portent les demandes de crédit : KYC validé pour la plupart.
  const plan: ('valide' | 'en_controle' | 'brouillon' | 'rejete')[] = clients.slice(0, 22).map((_, i) => (i === 10 ? 'en_controle' : i === 15 ? 'rejete' : i >= 16 && i < 18 ? 'en_controle' : i >= 18 && i < 20 ? 'brouillon' : 'valide'));
  for (let i = 0; i < plan.length; i++) await ouvrirKyc(clients[i], plan[i]);
  log(`  ${plan.length} dossiers KYC (validés, en contrôle, brouillons, un rejeté)`);
  // Contrôle des sanctions sur un échantillon, dont l'homonyme de la liste interne.
  const echantillon = [...clients.slice(0, 14), clients[clients.length - 1]];
  let positifs = 0;
  for (const c of echantillon) { const r = await essayer(admin.token, 'POST', '/conformite/screenings', { client_id: c.id }); if (r?.statut === 'correspondance_potentielle') positifs++; }
  log(`  ${echantillon.length} contrôles de sanctions, ${positifs} correspondance(s) potentielle(s) à examiner`);
}

// ── 5. Crédits ────────────────────────────────────────────────────────────────
const grille = (f: number) => {
  const r = (n: number) => Math.round(n * f / 1000) * 1000;
  return {
    moisAnnee: new Date().toISOString().slice(0, 7), caHypotheseHaute: r(1_250_000), caHypotheseBasse: r(1_000_000), hypotheseRetenue: 'basse',
    achatsMarchandises: r(600_000), transportApprovisionnement: r(25_000), loyerLocal: r(35_000), impotsTaxes: r(12_000), salaires: r(60_000), eauElectricite: r(18_000),
    reparationsMaintenance: r(6_000), autresDepensesActivite: r(12_000), loyerDomicile: r(45_000), autresDepensesFamiliales: r(70_000),
    echeancesCecaw: 0, echeancesAutresEmf: 0, detteAutresEmf: 0, autresRevenusNets: r(10_000),
    bilan: { localTerrain: r(4_000_000), equipement: r(1_500_000), stockMarchandises: r(900_000), creancesClients: r(200_000), liquidites: r(120_000), autresActifs: 0, dettes: r(1_500_000) },
  };
};

type Avancement = 'brouillon' | 'soumise' | 'analyse' | 'transmise' | 'approuvee' | 'contrat' | 'decaissee' | 'rejetee';
interface PlanCredit { idx: number; produit: number; montant: number; duree: number; objet: string; avance: Avancement; mois?: number; payes?: number; garantie?: boolean; facteur?: number }
const CREDITS: PlanCredit[] = [
  { idx: 0, produit: 8, montant: 600000, duree: 12, objet: 'Réapprovisionnement du stock de la boutique', avance: 'decaissee', mois: 8, payes: 8, garantie: true },
  { idx: 1, produit: 12, montant: 1200000, duree: 6, objet: "Achat d'une machine à coudre industrielle", avance: 'decaissee', mois: 5, payes: 5, garantie: true },
  { idx: 2, produit: 13, montant: 900000, duree: 24, objet: "Équipement d'un salon de coiffure", avance: 'decaissee', mois: 3, payes: 3 },
  { idx: 3, produit: 8, montant: 450000, duree: 12, objet: 'Fonds de roulement restaurant', avance: 'decaissee', mois: 3, payes: 1 },
  { idx: 4, produit: 12, montant: 1500000, duree: 18, objet: "Achat d'une moto-taxi supplémentaire", avance: 'decaissee', mois: 7, payes: 4, garantie: true },
  { idx: 5, produit: 10, montant: 800000, duree: 12, objet: 'Préfinancement de commande de marchandises', avance: 'decaissee', mois: 8, payes: 3 },
  { idx: 6, produit: 8, montant: 300000, duree: 6, objet: 'Stock de vivres', avance: 'decaissee', mois: 7, payes: 6 },
  { idx: 7, produit: 11, montant: 700000, duree: 12, objet: 'Intrants pour élevage de volaille', avance: 'decaissee', mois: 4, payes: 4 },
  { idx: 8, produit: 13, montant: 550000, duree: 18, objet: 'Rénovation de l\'atelier', avance: 'decaissee', mois: 2, payes: 2 },
  { idx: 9, produit: 12, montant: 1000000, duree: 12, objet: 'Matériel de menuiserie', avance: 'contrat', garantie: true },
  { idx: 10, produit: 8, montant: 400000, duree: 12, objet: 'Extension de la boutique', avance: 'soumise' },
  { idx: 11, produit: 13, montant: 650000, duree: 12, objet: 'Achat de congélateurs', avance: 'analyse' },
  { idx: 12, produit: 8, montant: 350000, duree: 9, objet: 'Fonds de roulement', avance: 'transmise' },
  { idx: 13, produit: 8, montant: 500000, duree: 12, objet: 'Achat de marchandises en gros', avance: 'brouillon' },
  { idx: 14, produit: 10, montant: 5000000, duree: 12, objet: 'Préfinancement important', avance: 'rejetee' },
];
const ids: Record<number, number> = {};

async function credits() {
  await prisma.parametrageProduit.updateMany({ where: { produitId: 13, tauxTva: null }, data: { tauxTva: 19.25 } });
  for (const p of CREDITS) {
    const c = clients[p.idx];
    try {
      const d = await ok(c.commercial.token, 'POST', '/credits', { client_id: c.id, produit_id: p.produit, type_credit: c.morale ? 'pme' : 'individuel', montant_demande: p.montant, duree_mois: p.duree, periodicite: 'mensuel', objet: p.objet });
      ids[p.idx] = d.id;
      if (p.garantie) await essayer(c.commercial.token, 'POST', `/credits/${d.id}/garanties`, { type: rnd.choix(['immobilier', 'materiel', 'depot_garantie']), description: 'Garantie réelle constituée par le client', valeur_estimee: Math.round(p.montant * 1.5) });
      if (p.avance === 'brouillon') continue;
      await ok(c.commercial.token, 'POST', `/credits/${d.id}/soumettre`);
      if (p.avance === 'soumise') continue; // KYC encore en contrôle : le dossier attend
      const f = p.facteur ?? Math.max(0.6, Math.min(2.2, p.montant / 700000));
      await ok(A.analyste.token, 'PUT', `/credits/${d.id}/grille`, grille(f));
      if (p.avance === 'analyse') continue;
      await ok(A.analyste.token, 'POST', `/credits/${d.id}/analyse/terminer`);
      if (p.avance === 'transmise') continue;
      if (p.avance === 'rejetee') { await ok(A.comite.token, 'POST', `/credits/${d.id}/decision`, { sens: 'defavorable', motif: 'Capacité de remboursement insuffisante au regard du montant demandé.' }, [200, 201, 403, 422]); continue; }
      await ok(A.comite.token, 'POST', `/credits/${d.id}/decision`, { sens: 'favorable', montant_accorde: p.montant });
      if (p.avance === 'approuvee') continue;
      await ok(A.caisse.token, 'POST', `/credits/${d.id}/contrat`);
      if (p.avance === 'contrat') continue;
      await ok(A.caisse.token, 'POST', `/credits/${d.id}/contrat/signer`);
      await ok(A.caisse.token, 'POST', `/credits/${d.id}/decaissement`, { mode: 'especes' });
      await antidater(d.id, p.mois ?? 0, p.payes ?? 0);
      log(`  crédit ${p.idx} : décaissé il y a ${p.mois} mois, ${p.payes} échéance(s) payée(s)`);
    } catch (e) { console.log(`  ! crédit ${p.idx} (${p.avance}) : ${(e as Error).message.slice(0, 220)}`); }
  }
  await marquerRetards();
  const n = await prisma.demandeCredit.groupBy({ by: ['statut'], where: { client: { agenceId: AGENCE } }, _count: true });
  log(`  demandes par statut : ${n.map((x) => `${x.statut}=${x._count}`).join(', ')}`);
}

/** Reporte un crédit décaissé dans le passé, puis enregistre ses remboursements aux dates d'échéance. */
async function antidater(demandeId: number, mois: number, payes: number) {
  if (mois > 0) {
    await prisma.$executeRaw`UPDATE echeances SET date_echeance = date_echeance - make_interval(months => ${mois}::int) WHERE demande_id = ${demandeId}`;
    await prisma.$executeRaw`UPDATE demandes_credit SET created_at = created_at - make_interval(months => ${mois}::int) - interval '12 days', date_soumission = date_soumission - make_interval(months => ${mois}::int) - interval '10 days', date_decision = date_decision - make_interval(months => ${mois}::int) - interval '4 days', date_decaissement = date_decaissement - make_interval(months => ${mois}::int) WHERE id = ${demandeId}`;
    await prisma.$executeRaw`UPDATE contrats_credit SET date_signature = date_signature - make_interval(months => ${mois}::int), date_deblocage = date_deblocage - make_interval(months => ${mois}::int) WHERE demande_id = ${demandeId}`;
    await prisma.$executeRaw`UPDATE ecritures_comptables SET date_operation = date_operation - make_interval(months => ${mois}::int), periode = to_char(date_operation - make_interval(months => ${mois}::int), 'YYYY-MM') WHERE cle = ${`dec:${demandeId}`}`;
  }
  const echs = await prisma.echeance.findMany({ where: { demandeId }, orderBy: { numero: 'asc' } });
  for (let i = 0; i < payes && i < echs.length; i++) {
    const e = echs[i];
    await ok(A.caisse.token, 'POST', `/credits/${demandeId}/remboursements`, { montant: Number(e.montantTotal), mode: rnd.choix(['especes', 'especes', 'virement']), date_paiement: e.dateEcheance.toISOString().slice(0, 10), reference: `RBT-${demandeId}-${e.numero}` });
  }
}

// ── 6. Recouvrement ───────────────────────────────────────────────────────────
async function recouvrement() {
  await marquerRetards();
  const det = await detecterImpayes();
  log(`  détection : ${JSON.stringify(det)}`);
  const dossiers = await prisma.dossierRecouvrement.findMany({ where: { statut: { notIn: ['regularise', 'irrecouvrable'] } }, orderBy: { joursRetard: 'asc' } });
  const ordre = [...dossiers];
  for (let k = 0; k < ordre.length; k++) {
    const dos = ordre[k];
    const cl = await prisma.demandeCredit.findUnique({ where: { id: dos.demandeId }, select: { client: { select: { latitude: true, longitude: true } } } });
    const lat = Number(cl?.client.latitude ?? CENTRE.lat), lng = Number(cl?.client.longitude ?? CENTRE.lng);
    await essayer(A.recouv.token, 'POST', `/recouvrement/${dos.id}/relances`, { canal: 'visite', latitude: lat + 0.0001, longitude: lng + 0.0001, resultat: k === 0 ? 'Débiteur rencontré, difficultés de trésorerie passagères' : 'Débiteur absent, laissé un message à un voisin' });
    await essayer(A.recouv.token, 'POST', `/recouvrement/${dos.id}/relances`, { canal: 'appel', resultat: 'Appel : engagement de régulariser sous 5 jours' });
    if (k < 2) await essayer(A.recouv.token, 'POST', `/recouvrement/${dos.id}/promesses`, { montant: Math.round(Number(dos.montantImpaye) / 2 / 1000) * 1000 || 20000, date_promise: jourIso(5) });
    if (k >= 1) {
      const plan = await essayer(A.recouv.token, 'POST', `/recouvrement/${dos.id}/plans`, { nb_echeances: 3, premiere_date: jourIso(10) });
      if (plan) await essayer(A.resp.token, 'POST', `/recouvrement/${dos.id}/plans/${plan.id}/valider`);
    }
    if (dos.joursRetard > 90) await essayer(A.resp.token, 'POST', `/recouvrement/${dos.id}/escalade`, { vers: 'precontentieux', motif: 'Retard supérieur à 90 jours, relances 1 à 4 sans effet' });
  }
  log(`  ${dossiers.length} dossier(s) de recouvrement traités (relances, promesses, plans, escalade)`);
}

// ── 7. Marketing ──────────────────────────────────────────────────────────────
async function marketing() {
  // Prospects à différents stades.
  const prospectsPlan: [string, string][] = [['nouveau', 'Bépanda Omnisport'], ['nouveau', 'Bépanda Tonnerre'], ['nouveau', 'Cité des Palmiers'], ['contacte', 'Bépanda Brasserie'], ['contacte', 'Bépanda Mobil'], ['contacte', 'Bépanda Carrefour'], ['interesse', 'Bépanda Omnisport'], ['interesse', 'Cité des Palmiers'], ['interesse', 'Bépanda Tonnerre'], ['negocie', 'Bépanda Brasserie'], ['negocie', 'Bépanda Mobil'], ['perdu', 'Bépanda Carrefour']];
  const prospects: number[] = [];
  for (let i = 0; i < prospectsPlan.length; i++) {
    const comm = [A.com1, A.com2, A.com3][i % 3];
    const femme = rnd.suivant() < 0.5;
    const p = await ok(comm.token, 'POST', '/prospects', {
      type_personne: 'physique', nom: rnd.choix(NOMS), prenom: femme ? rnd.choix(PRENOMS_F) : rnd.choix(PRENOMS_H), genre: femme ? 'F' : 'M', telephone: `6${rnd.choix([5, 7, 8, 9])}${rnd.entier(1000000, 9999999)}`,
      adresse: `Rue ${rnd.entier(1, 50)}, ${prospectsPlan[i][1]}`, quartier: prospectsPlan[i][1], ville: 'Douala', profession: ACTIVITES[i % ACTIVITES.length][0], revenu_mensuel: `${rnd.entier(80, 300) * 1000} FCFA`,
      produit_interet_id: rnd.choix([4, 7, 8, 13, 6]), latitude: CENTRE.lat + rnd.entre(-0.006, 0.006), longitude: CENTRE.lng + rnd.entre(-0.007, 0.007), commercial_id: comm.id,
      notes: 'Rencontré lors d\'une prospection de terrain à Bépanda.',
    });
    prospects.push(p.id);
    if (prospectsPlan[i][0] !== 'nouveau') await essayer(comm.token, 'PATCH', `/prospects/${p.id}/statut`, { statut: prospectsPlan[i][0] });
  }
  log(`  ${prospects.length} prospects`);

  // Interactions sur clients et prospects.
  const types = ['appel', 'visite', 'rendez_vous', 'reclamation', 'document', 'engagement'] as const;
  const resumes: Record<string, string[]> = {
    appel: ['Appel de courtoisie : client satisfait du service.', 'Appel pour rappeler l\'échéance du mois.', 'Le client demande les conditions du crédit équipement.'],
    visite: ['Visite sur le lieu d\'activité : activité en croissance.', 'Visite de suivi après décaissement.'],
    rendez_vous: ['Rendez-vous à l\'agence pour l\'ouverture d\'un compte épargne.', 'Rendez-vous fixé pour la signature du contrat.'],
    reclamation: ['Réclamation : reçu de collecte non remis. Traité par le superviseur.', 'Demande de relevé de compte non reçu.'],
    document: ['Dépôt de la facture de loyer et de la copie de la CNI.'],
    engagement: ['Le client s\'engage à régulariser avant la fin du mois.', 'Promesse de dépôt de 100 000 FCFA la semaine prochaine.'],
  };
  for (let i = 0; i < 28; i++) {
    const t = types[i % types.length];
    const surClient = i % 4 !== 3;
    const cible = surClient ? { client_id: clients[(i * 3) % clients.length].id } : { prospect_id: prospects[i % prospects.length] };
    const comm = surClient ? clients[(i * 3) % clients.length].commercial : [A.com1, A.com2, A.com3][i % 3];
    await essayer(comm.token, 'POST', '/interactions', { type: t, canal: t === 'appel' ? 'telephone' : t === 'visite' ? 'presentiel' : rnd.choix(['presentiel', 'telephone', 'whatsapp']), ...cible, resume: rnd.choix(resumes[t]), engagement: t === 'engagement' ? 'Dépôt avant fin de mois' : undefined, date_interaction: new Date(Date.now() - rnd.entier(0, 40) * 86_400_000).toISOString(), prochaine_action_at: i % 5 === 0 ? new Date(Date.now() + rnd.entier(1, 10) * 86_400_000).toISOString() : undefined });
  }
  log('  28 interactions (appels, visites, réclamations, engagements)');

  // Événements du calendrier et campagnes.
  await essayer(admin.token, 'POST', '/calendrier', { nom: 'Journée portes ouvertes Agence Bépanda', type: 'commercial', date_debut: jourIso(12), description: 'Accueil des commerçants du marché, ouverture de comptes sur place.' });
  await essayer(admin.token, 'POST', '/calendrier', { nom: 'Fête nationale', type: 'ferie_nationale', date_debut: '2027-05-20' });
  const debut = jourIso(-20);
  const camp1 = await ok(admin.token, 'POST', '/campagnes', { nom: 'Fidélisation des clients actifs de Bépanda', type: 'fidelisation', canal: 'sms', criteres: { agence_id: AGENCE }, message: 'CECAW : {{prenom}} {{nom}}, merci de votre confiance ! Passez à l\'agence de Bépanda découvrir nos offres.', date_debut: debut, date_fin: jourIso(-5), budget: 150000, cout_reel: 118000, responsable_id: A.resp.id, agence_id: AGENCE, description: 'Relance des clients de l\'agence avant la période de rentrée.', objectif_general: 'Augmenter l\'épargne et les demandes de crédit.' });
  await essayer(admin.token, 'POST', `/campagnes/${camp1.id}/lancer`, {});
  for (let i = 0; i < 5; i++) {
    const p = await essayer([A.com1, A.com2, A.com3][i % 3].token, 'POST', '/prospects', { type_personne: 'physique', nom: rnd.choix(NOMS), prenom: rnd.choix(PRENOMS_H), telephone: `6${rnd.choix([5, 7, 8, 9])}${rnd.entier(1000000, 9999999)}`, quartier: rnd.choix(QUARTIERS), ville: 'Douala', campagne_id: camp1.id, produit_interet_id: 7, statut: 'interesse' });
    if (p && i < 2) await essayer([A.com1, A.com2, A.com3][i % 3].token, 'PATCH', `/prospects/${p.id}/statut`, { statut: 'converti' });
  }
  await essayer(admin.token, 'POST', `/campagnes/${camp1.id}/cloturer`, {});
  const camp2 = await ok(admin.token, 'POST', '/campagnes', { nom: 'Épargne scolaire — rentrée 2026', type: 'acquisition', canal: 'sms', criteres: { agence_id: AGENCE }, message: 'CECAW : préparez la rentrée avec le compte Épargne. Rendez-vous à l\'agence de Bépanda.', date_debut: jourIso(-6), date_fin: jourIso(24), budget: 200000, cout_reel: 64000, responsable_id: A.resp.id, agence_id: AGENCE, description: 'Collecte d\'épargne auprès des parents d\'élèves.' });
  await essayer(admin.token, 'POST', `/campagnes/${camp2.id}/lancer`, {});
  await ok(admin.token, 'POST', '/campagnes', { nom: 'Crédit équipement — artisans de Bépanda', type: 'cross_selling', canal: 'whatsapp', criteres: { agence_id: AGENCE }, message: 'CECAW : financez votre matériel avec le crédit Équipement.', date_debut: jourIso(10), budget: 120000, agence_id: AGENCE, responsable_id: A.resp.id });
  log('  3 campagnes (terminée, en cours, brouillon)');

  // Objectifs.
  const debutMois = new Date(); debutMois.setUTCDate(1);
  const finMois = new Date(Date.UTC(debutMois.getUTCFullYear(), debutMois.getUTCMonth() + 1, 0));
  const dates = { date_debut: debutMois.toISOString().slice(0, 10), date_fin: finMois.toISOString().slice(0, 10), periodicite: 'mois' as const };
  for (const c of collecteurs) await essayer(admin.token, 'POST', '/objectifs', { titre: 'Collecte journalière du mois', categorie: 'collecte', cible: 700000, unite: 'montant', ...dates, assignation_type: 'agents', agent_ids: [c.agentId] });
  await essayer(admin.token, 'POST', '/objectifs', { titre: 'Nouveaux clients — Agence Bépanda', categorie: 'nouveaux_clients', cible: 15, unite: 'clients', ...dates, assignation_type: 'agence', agence_id: AGENCE });
  await essayer(admin.token, 'POST', '/objectifs', { titre: 'Crédits décaissés — Agence Bépanda', categorie: 'credit', cible: 8000000, unite: 'montant', ...dates, assignation_type: 'agence', agence_id: AGENCE });
  log('  objectifs de collecte, de clientèle et de crédit');
}

// ── 8. Tournées du jour ───────────────────────────────────────────────────────
async function tournees() {
  const zone = await prisma.zone.findUniqueOrThrow({ where: { code: 'DLA-BEP' } });
  const etats = ['terminee', 'en_cours', 'planifiee'] as const;
  for (let j = 0; j < 3; j++) {
    const col = collecteurs[j];
    const t = await essayer(A.superv.token, 'POST', '/tournees/generer', { type: 'collecte', agent_id: col.agentId, date: jourIso(0), max_visites: 8, optimiser: true });
    if (!t) continue;
    if (etats[j] === 'planifiee') continue;
    await ok(col.token, 'POST', `/tournees/${t.id}/demarrer`);
    const det = await ok(A.superv.token, 'GET', `/tournees/${t.id}`);
    const visites: any[] = det.visites ?? [];
    const aFaire = etats[j] === 'terminee' ? visites.length : Math.ceil(visites.length / 2);
    const trace: { lat: number; lng: number }[] = [{ lat: CENTRE.lat + j * 0.001, lng: CENTRE.lng }];
    for (let v = 0; v < aFaire; v++) {
      const vis = visites[v]; const lat = Number(vis.latitude), lng = Number(vis.longitude);
      if (!Number.isFinite(lat)) continue;
      trace.push({ lat, lng });
      await essayer(col.token, 'POST', `/tournees/visites/${vis.id}/arrivee`, { latitude: lat + 0.00015, longitude: lng + 0.0001 });
      await essayer(col.token, 'POST', `/tournees/visites/${vis.id}/cloture`, { resultat: v % 7 === 6 ? 'manquee' : 'realisee', compte_rendu: v % 7 === 6 ? 'Client absent, repasser demain.' : 'Collecte effectuée, reçu remis au client.', latitude: lat, longitude: lng, client_uid: `demo-visite-${t.id}-${v}-${vis.id}x` });
    }
    if (etats[j] === 'terminee') await essayer(col.token, 'POST', `/tournees/${t.id}/terminer`);
    // Trajet GPS de la matinée : points intermédiaires entre les arrêts.
    const pts: { agentId: number; latitude: number; longitude: number; releveAt: Date }[] = [];
    const debut = new Date(); debut.setUTCHours(7, 20 + j * 4, 0, 0);
    let minute = 0;
    for (let k = 0; k < trace.length - 1; k++) {
      for (let s = 0; s <= 5; s++) {
        const f = s / 5;
        pts.push({ agentId: col.agentId!, latitude: trace[k].lat + (trace[k + 1].lat - trace[k].lat) * f, longitude: trace[k].lng + (trace[k + 1].lng - trace[k].lng) * f, releveAt: new Date(debut.getTime() + (minute += 3) * 60_000) });
      }
    }
    const maintenant = Date.now();
    await prisma.agentPosition.createMany({ data: pts.filter((p) => p.releveAt.getTime() < maintenant) });
    const dernier = pts.filter((p) => p.releveAt.getTime() < maintenant).pop();
    if (dernier) await prisma.agent.update({ where: { id: col.agentId! }, data: { latitude: dernier.latitude, longitude: dernier.longitude, dernierePositionAt: new Date() } });
  }
  log('  3 tournées de collecte (terminée, en cours, planifiée) avec trajets GPS');
}

// ── 9. Finitions ──────────────────────────────────────────────────────────────
async function finitions() {
  await recalculerScoresClients();
  await recalculerObjectifs();
  await genererRelancesCommerciales().catch(() => undefined);
  await analyserAnomalies().catch(() => undefined);
  const [cl, cr, tx, ec] = await Promise.all([
    prisma.client.count({ where: { agenceId: AGENCE } }), prisma.demandeCredit.count({ where: { client: { agenceId: AGENCE } } }),
    prisma.transaction.count({ where: { compte: { client: { agenceId: AGENCE } } } }), prisma.ecritureComptable.count({ where: { agenceId: AGENCE } }),
  ]);
  log(`  Agence Bépanda : ${cl} clients, ${cr} demandes de crédit, ${tx} opérations de compte, ${ec} écritures comptables`);
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
