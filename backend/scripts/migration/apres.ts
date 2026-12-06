/**
 * Finalisation automatique d'une migration de production (appelé par scripts/migrer-prod.sh, une
 * fois le schéma appliqué et vérifié). Idempotent : peut être relancé sans risque.
 *
 *  1. Fusionne les doublons de conversion détachés par preparer.ts : comptes, KYC, pièces, crédits,
 *     interactions… sont rattachés au client gardé ; le doublon devient une trace inactive.
 *  2. Attribue des rôles du référentiel (R01-R17) aux seuls comptes qui n'en ont aucun, en
 *     conservant exactement les droits qu'ils tiennent aujourd'hui du repli : aucun compte ne perd un
 *     droit. Les habilitations déjà réglées ne sont jamais modifiées ; l'affinage se fait ensuite
 *     dans Paramètres › Rôles.
 *
 * Les autres rattrapages (imputations des anciens remboursements, téléphones normalisés,
 * localisations, zones) sont faits par l'application elle-même à son démarrage.
 *
 * Usage : ts-node scripts/migration/apres.ts [doublons.json …]
 * Sans argument, relit tous les migrations-prod/*.doublons.json : une finalisation interrompue est
 * reprise au passage suivant, même si le schéma est déjà à jour. Les fusions déjà faites sont ignorées.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/lib/prisma';
import { fusionner } from '../../src/modules/clients/doublons.service';
import { assignerRoles } from '../assigner-roles-existants';
import type { PaireDoublon } from './preparer';

async function main() {
  const dossier = 'migrations-prod';
  const fichiers = process.argv.slice(2).filter(Boolean);
  const aLire = fichiers.length
    ? fichiers
    : fs.existsSync(dossier) ? fs.readdirSync(dossier).filter((f) => f.endsWith('.doublons.json')).sort().map((f) => path.join(dossier, f)) : [];
  const paires: PaireDoublon[] = aLire.filter((f) => fs.existsSync(f)).flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as PaireDoublon[]);

  console.log('-- Fusion des doublons de conversion');
  let fusions = 0;
  const echecs: string[] = [];
  for (const p of paires) {
    for (const source of p.sources) {
      const s = await prisma.client.findUnique({ where: { id: source }, select: { fusionneDansId: true } });
      if (!s) { console.log(`  client #${source} introuvable, ignoré`); continue; }
      if (s.fusionneDansId) { console.log(`  client #${source} déjà fusionné dans #${s.fusionneDansId}`); continue; }
      try {
        await fusionner(p.garde, source);
        console.log(`  client #${source} fusionné dans #${p.garde} (prospect #${p.prospectId})`);
        fusions++;
      } catch (e) {
        // Chaque fusion est une transaction : un échec n'en laisse rien. On continue les autres.
        echecs.push(`client #${source} → #${p.garde} : ${(e as Error).message.split('\n').filter(Boolean).pop()}`);
      }
    }
  }
  console.log(`  ${fusions} fusion(s).`);
  if (echecs.length) {
    console.error(`  ${echecs.length} fusion(s) en échec (rien n'a été modifié pour celles-ci) :`);
    for (const e of echecs) console.error(`    - ${e}`);
  }

  console.log('-- Rôles du référentiel pour les comptes qui n\'en ont aucun');
  const r = await assignerRoles({ sansRoleUniquement: true, conserverRepli: true });
  console.log(`  ${r.utilisateurs} compte(s) traité(s), ${r.affectations} affectation(s).`);
  if (echecs.length) process.exitCode = 1;
}

main().then(() => prisma.$disconnect()).catch((e) => { console.error(e.message ?? e); prisma.$disconnect(); process.exit(1); });
