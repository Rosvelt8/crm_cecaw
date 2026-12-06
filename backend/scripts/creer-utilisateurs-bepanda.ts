/**
 * Création des 21 comptes du pilote de l'agence de Bépanda (document « Comptes utilisateurs —
 * Agence de Bépanda » du 05/12/2026, préparé par OFFIXPRESS).
 *
 * Pour chaque personne : compte utilisateur (identifiant = e-mail, mot de passe par défaut
 * DEFAULT_PASSWORD), fonction, rôle(s) du référentiel CRM, rattachement à l'agence de Bépanda, et
 * fiche Agent pour le personnel de terrain (collecte, crédit, recouvrement), indispensable à
 * l'application mobile, au suivi GPS, aux tournées et aux portefeuilles de collecte.
 *
 * Passe par le service de création standard : journal d'audit, rôle historique déduit des rôles,
 * e-mail de bienvenue (simulé si l'envoi de courriels n'est pas activé).
 *
 * Idempotent et prudent : un e-mail déjà présent en base n'est jamais modifié (signalé, ignoré).
 * Aperçu par défaut ; rien n'est écrit sans --appliquer.
 *
 * Usage (sur le serveur, dans backend/) :
 *   npx ts-node --transpile-only scripts/creer-utilisateurs-bepanda.ts              (aperçu)
 *   npx ts-node --transpile-only scripts/creer-utilisateurs-bepanda.ts --appliquer
 *   Option : --agence-id=<id> si l'agence de Bépanda n'est pas trouvée automatiquement.
 */
import prisma from '../src/lib/prisma';
import { env } from '../src/config/env';
import { create as creerUtilisateur } from '../src/modules/utilisateurs/utilisateurs.service';
import type { TypeAgent } from '@prisma/client';

const APPLIQUER = process.argv.includes('--appliquer');
const AGENCE_FORCEE = Number(process.argv.find((a) => a.startsWith('--agence-id='))?.split('=')[1]) || null;

// Libellés du document → codes du référentiel (identiques aux noms des rôles du module Rôles et droits).
const R = { responsable: 'R04', commercial: 'R05', kyc: 'R06', analyste: 'R07', caisse: 'R09', collecteur: 'R10', recouvrement: 'R11' } as const;

interface Personne { no: number; nom: string; prenom: string; fonction: string; roles: string[]; email: string; telephone: string }

const PERSONNES: Personne[] = [
  { no: 1, nom: 'CIGHE NAOUSSI', prenom: 'Wilfried', fonction: "Chef d'agence", roles: [R.responsable], email: 'cighenaoussiwilfried@yahoo.fr', telephone: '696 32 50 22' },
  { no: 2, nom: 'NGOUEGNI MAFFO', prenom: 'Mylie', fonction: 'Chargé des opérations', roles: [R.caisse], email: 'ngoumaf_2011@yahoo.fr', telephone: '690 90 57 50' },
  { no: 3, nom: 'MAWOUT', prenom: 'Diane', fonction: 'Superviseur classique', roles: [R.analyste], email: 'diane.mawout@yahoo.fr', telephone: '699 14 47 71' },
  { no: 4, nom: 'SONKWA', prenom: 'Gladice', fonction: 'Superviseur collecte', roles: [R.collecteur], email: 'tchieukogladice@yahoo.fr', telephone: '676 16 81 06' },
  { no: 5, nom: 'NGO BELL', prenom: 'Marie Madeleine', fonction: 'Guichet', roles: [R.caisse], email: 'marimadebell2011@yahoo.fr', telephone: '696 16 75 04' },
  { no: 6, nom: 'MBATCHOU', prenom: 'Ange', fonction: 'Agent de crédit collecte 1', roles: [R.collecteur, R.commercial], email: 'andyvelee123@gmail.com', telephone: '654 59 09 76' },
  { no: 7, nom: 'ASSEN PEDOP', prenom: 'Ange Patricia', fonction: 'Agent de crédit collecte 2', roles: [R.collecteur, R.commercial], email: 'patriciaassen956@gmail.com', telephone: '656 24 93 57' },
  { no: 8, nom: 'TAMEZE', prenom: 'Alvine', fonction: 'Agent de crédit collecte 3', roles: [R.collecteur, R.commercial], email: 'alvinetamz@yahoo.fr', telephone: '651 81 46 36' },
  { no: 9, nom: 'KANLE JONES', prenom: 'Dominique', fonction: 'Agent de crédit classique 1', roles: [R.commercial], email: 'kanlejonesdominique@gmail.com', telephone: '692 81 13 37' },
  { no: 10, nom: 'TEDONFACK', prenom: 'Bertine Richelle', fonction: 'Agent de crédit classique 2', roles: [R.commercial], email: 'bertinetedon519@gmail.com', telephone: '674 07 09 78' },
  { no: 11, nom: 'NGO MAKANI', prenom: 'Elisabeth Grace', fonction: 'Agent de crédit classique 3', roles: [R.commercial], email: 'gracemakani898@gmail.com', telephone: '665 34 10 74' },
  { no: 12, nom: 'MAGUIA TAKODJOU', prenom: 'Cynthya', fonction: 'Agent de crédit classique 4', roles: [R.commercial], email: 'maguiatou@gmail.com', telephone: '696 68 28 33' },
  { no: 13, nom: 'NGUIEDEM', prenom: 'Carine', fonction: 'Agent de crédit classique 5', roles: [R.commercial], email: '1carinenguiedem@gmail.com', telephone: '692 45 64 93' },
  { no: 14, nom: 'GUEPMEGNE TCHEJIP', prenom: 'Adeline', fonction: 'Agent de crédit classique 6', roles: [R.commercial], email: 'tchejipguepmegne@gmail.com', telephone: '651 92 00 72' },
  { no: 15, nom: 'DJEUGOUE TCHAMGOUE', prenom: 'Aline', fonction: 'Agent de crédit classique 7', roles: [R.commercial], email: 'alinedjeugoue28@gmail.com', telephone: '654 01 91 44' },
  { no: 16, nom: 'NGUIMKENG épse SOBZE', prenom: 'Suzanne', fonction: 'Opérateur de saisie 1', roles: [R.kyc], email: 'suzannesobze@gmail.com', telephone: '686 20 21 25' },
  { no: 17, nom: 'WOLONWO', prenom: 'Marie Claudette', fonction: 'Opérateur de saisie 2', roles: [R.kyc], email: 'wolonwomarieclaudette@gmail.com', telephone: '670 13 16 31' },
  { no: 18, nom: 'TCHIKABA', prenom: 'Giresse', fonction: 'Contrôleur', roles: [R.kyc], email: 'tchikabarabi80@gmail.com', telephone: '680 66 94 44' },
  { no: 19, nom: 'BEHALAL A NYAM', prenom: 'Achile', fonction: 'Agent de recouvrement 1', roles: [R.recouvrement], email: 'achille19behalal@gmail.com', telephone: '690 17 34 91' },
  { no: 20, nom: 'MESSI MESSY', prenom: 'Gaston Yvann', fonction: 'Agent de recouvrement 2', roles: [R.recouvrement], email: 'yvannmessy53@gmail.com', telephone: '696 74 08 15' },
  { no: 21, nom: 'NDOUM', prenom: 'Alexandre', fonction: 'Agent de recouvrement 3', roles: [R.recouvrement], email: 'heritieralex298@gmail.com', telephone: '655 17 64 90' },
];

/** Fiche Agent du personnel de terrain : type selon les rôles, aucune pour les postes de bureau. */
function typeAgent(roles: string[]): TypeAgent | null {
  const collecte = roles.includes(R.collecteur), commercial = roles.includes(R.commercial);
  if (collecte && commercial) return 'mixte';
  if (collecte) return 'collecteur';
  if (roles.includes(R.recouvrement)) return 'recouvrement';
  if (commercial) return 'credit';
  return null;
}

const sansAccent = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function trouverAgence(): Promise<{ id: number; nom: string }> {
  if (AGENCE_FORCEE) {
    const a = await prisma.agence.findUnique({ where: { id: AGENCE_FORCEE }, select: { id: true, nom: true } });
    if (!a) throw new Error(`Agence #${AGENCE_FORCEE} introuvable.`);
    return a;
  }
  const agences = await prisma.agence.findMany({ select: { id: true, nom: true, code: true } });
  const trouvees = agences.filter((a) => a.code === 'BEP' || sansAccent(a.nom).includes('bepanda'));
  if (trouvees.length !== 1) {
    throw new Error(`${trouvees.length === 0 ? 'Aucune' : 'Plusieurs'} agence(s) « Bépanda » trouvée(s) (${trouvees.map((a) => `#${a.id} ${a.nom}`).join(', ') || '—'}). Relancez avec --agence-id=<id>. Agences : ${agences.map((a) => `#${a.id} ${a.nom}`).join(', ')}`);
  }
  return trouvees[0];
}

async function main() {
  const agence = await trouverAgence();
  const admin = await prisma.utilisateur.findFirst({ where: { role: 'admin', actif: true }, orderBy: { id: 'asc' }, select: { id: true, email: true, agenceId: true } });
  if (!admin) throw new Error('Aucun administrateur actif pour signer les créations (journal d\'audit).');
  const actor = { sub: admin.id, email: admin.email, role: 'admin', agenceId: admin.agenceId } as never;

  const roles = await prisma.role.findMany({ where: { actif: true }, select: { code: true, nom: true } });
  const nomRole = new Map(roles.map((r) => [r.code, r.nom]));
  const manquants = [...new Set(PERSONNES.flatMap((p) => p.roles))].filter((c) => !nomRole.has(c));
  if (manquants.length) throw new Error(`Rôles absents ou inactifs dans cette base : ${manquants.join(', ')}`);

  console.log(`Agence : #${agence.id} ${agence.nom}${APPLIQUER ? '' : '   (APERÇU : rien n\'est écrit, relancer avec --appliquer)'}\n`);
  let crees = 0, ignores = 0, fiches = 0;
  for (const p of PERSONNES) {
    const email = p.email.trim().toLowerCase();
    const libelle = `${String(p.no).padStart(2, '0')} ${p.nom} ${p.prenom}`.padEnd(42);
    const rolesTexte = p.roles.map((c) => nomRole.get(c)).join(' + ');
    const existant = await prisma.utilisateur.findUnique({ where: { email }, select: { id: true, agenceId: true } });
    if (existant) {
      console.log(`  ${libelle} déjà présent (#${existant.id}) : ignoré, rien n'est modifié`);
      ignores++;
      continue;
    }
    const type = typeAgent(p.roles);
    const matricule = `BEP-${String(p.no).padStart(3, '0')}`;
    console.log(`  ${libelle} ${email.padEnd(34)} ${rolesTexte}${type ? ` · fiche agent ${matricule} (${type})` : ''}`);
    if (!APPLIQUER) continue;

    const { user } = await creerUtilisateur({ nom: p.nom, prenom: p.prenom, email, roles: p.roles, fonction: p.fonction, agence_id: agence.id }, actor);
    crees++;
    if (type) {
      const pris = await prisma.agent.findUnique({ where: { matricule }, select: { id: true } });
      await prisma.agent.create({ data: { utilisateurId: user.id, matricule: pris ? `${matricule}-${user.id}` : matricule, type, secteur: 'Bépanda' } });
      fiches++;
    }
  }

  console.log(`\n${APPLIQUER ? `${crees} compte(s) créé(s), ${fiches} fiche(s) agent` : `${PERSONNES.length - ignores} compte(s) à créer`}, ${ignores} déjà présent(s).`);
  if (APPLIQUER && crees) console.log(`Mot de passe initial : ${env.DEFAULT_PASSWORD === 'Cecaw2025!' ? 'Cecaw2025! (valeur par défaut)' : 'la valeur DEFAULT_PASSWORD du fichier .env'}.`);
}

main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(`ERREUR : ${e.message ?? e}`); await prisma.$disconnect(); process.exit(1); });
