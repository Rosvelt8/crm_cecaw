/**
 * Fusion des clients créés en double par l'ancienne conversion web (la page créait le client,
 * puis le passage du prospect à « converti » en créait un second avec le même `prospect_id`).
 *
 * Pour chaque prospect ayant plusieurs clients : le plus ancien (créé par la page, données
 * complètes) est conservé ; tout ce qui pointe vers les autres est re-pointé vers lui, puis les
 * doublons deviennent des traces inactives (voir doublons.service.ts). Préalable obligatoire à la
 * contrainte unique sur `clients.prospect_id`.
 *
 * Usage : ts-node scripts/fusionner-doublons-conversion.ts            (aperçu, rien n'est écrit)
 *         ts-node scripts/fusionner-doublons-conversion.ts --appliquer
 */
import prisma from '../src/lib/prisma';
import { fusionner } from '../src/modules/clients/doublons.service';

const APPLIQUER = process.argv.includes('--appliquer');

async function main() {
  const groupes = await prisma.client.groupBy({ by: ['prospectId'], where: { prospectId: { not: null } }, _count: { _all: true }, having: { prospectId: { _count: { gt: 1 } } } });
  if (groupes.length === 0) { console.log('Aucun doublon de conversion.'); return; }

  let fusions = 0;
  for (const g of groupes) {
    const clients = await prisma.client.findMany({ where: { prospectId: g.prospectId }, orderBy: { id: 'asc' }, select: { id: true, nom: true, prenom: true, telephone: true, createdAt: true, _count: { select: { comptes: true, demandesCredit: true } } } });
    const [cible, ...sources] = clients;
    console.log(`Prospect #${g.prospectId} : garde client #${cible.id} (${cible.prenom ?? ''} ${cible.nom}, ${cible._count.comptes} compte(s), ${cible._count.demandesCredit} crédit(s))`);
    for (const s of sources) {
      console.log(`  ${APPLIQUER ? 'fusion' : 'fusionnerait'} #${s.id} (${s._count.comptes} compte(s), ${s._count.demandesCredit} crédit(s)) → #${cible.id}`);
      if (APPLIQUER) { await fusionner(cible.id, s.id); fusions++; }
    }
  }
  console.log(APPLIQUER ? `${fusions} fusion(s) appliquée(s).` : `${groupes.length} prospect(s) concerné(s). Relancer avec --appliquer pour écrire.`);
}

main().then(() => prisma.$disconnect()).catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });
