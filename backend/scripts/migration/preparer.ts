/**
 * Préparation automatique d'une migration de production (appelé par scripts/migrer-prod.sh).
 *
 * Le SQL généré peut créer des contraintes d'unicité sur des colonnes qui existent déjà et
 * contiennent des doublons : la transaction échouerait alors en entier. Ce script lit le SQL, repère
 * chaque `CREATE UNIQUE INDEX` portant sur des colonnes déjà présentes, et cherche les doublons dans
 * la base réelle.
 *
 *  - Doublons de conversion (`clients.prospect_id`, ancien bug de la conversion web) : traités
 *    automatiquement. Le plus ancien client garde le lien au prospect, les autres sont détachés dans
 *    la même transaction que la migration (SQL écrit dans <pre.sql>), puis fusionnés dans le client
 *    gardé après la migration (liste écrite dans <doublons.json>, lue par apres.ts).
 *  - Tout autre doublon : refus (code 2), avec le détail, sans rien modifier.
 *
 * Usage : ts-node scripts/migration/preparer.ts <migration.sql> <pre.sql> <doublons.json>
 */
import fs from 'fs';
import prisma from '../../src/lib/prisma';

export interface PaireDoublon { prospectId: number; garde: number; sources: number[] }

const IDENT = /^[a-z_][a-z0-9_]*$/;
const q = (id: string) => { if (!IDENT.test(id)) throw new Error(`Identifiant SQL inattendu : ${id}`); return `"${id}"`; };

async function colonnesExistantes(table: string, colonnes: string[]): Promise<boolean> {
  const r = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(*)::bigint AS n FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = ANY($2::text[])`,
    table, colonnes,
  );
  return Number(r[0]?.n ?? 0) === colonnes.length;
}

async function main() {
  const [fichierSql, fichierPre, fichierDoublons] = process.argv.slice(2);
  if (!fichierSql || !fichierPre || !fichierDoublons) throw new Error('Usage : preparer.ts <migration.sql> <pre.sql> <doublons.json>');
  const sql = fs.readFileSync(fichierSql, 'utf8');

  const index = [...sql.matchAll(/CREATE UNIQUE INDEX "([^"]+)" ON "([^"]+)"\(([^)]+)\)/g)]
    .map((m) => ({ nom: m[1], table: m[2], colonnes: m[3].split(',').map((c) => c.trim().replace(/^"|"$/g, '')) }));

  const pre: string[] = [];
  const paires: PaireDoublon[] = [];
  const bloquants: string[] = [];

  for (const ix of index) {
    // Colonne créée par la migration : vide, aucun doublon possible.
    if (!(await colonnesExistantes(ix.table, ix.colonnes))) continue;
    const cols = ix.colonnes.map(q).join(', ');
    const nonNuls = ix.colonnes.map((c) => `${q(c)} IS NOT NULL`).join(' AND ');
    const groupes = await prisma.$queryRawUnsafe<{ cle: string; ids: number[] }[]>(
      `SELECT concat_ws(' / ', ${cols}) AS cle, array_agg(id ORDER BY id) AS ids FROM ${q(ix.table)} WHERE ${nonNuls} GROUP BY ${cols} HAVING count(*) > 1`,
    );
    if (groupes.length === 0) { console.log(`  ${ix.table}(${ix.colonnes.join(', ')}) : aucun doublon`); continue; }

    if (ix.table === 'clients' && ix.colonnes.length === 1 && ix.colonnes[0] === 'prospect_id') {
      for (const g of groupes) {
        const [garde, ...sources] = g.ids.map(Number);
        paires.push({ prospectId: Number(g.cle), garde, sources });
        console.log(`  doublon de conversion : prospect #${g.cle} → client #${garde} gardé, #${sources.join(', #')} détaché(s) puis fusionné(s)`);
      }
      const aDetacher = paires.flatMap((p) => p.sources);
      pre.push(`-- Doublons de conversion : détachés du prospect avant la contrainte unique, fusionnés après la migration.`);
      pre.push(`UPDATE "clients" SET "prospect_id" = NULL WHERE "id" IN (${aDetacher.join(', ')});`);
      continue;
    }

    bloquants.push(`${ix.table}(${ix.colonnes.join(', ')}) — ${groupes.length} valeur(s) en double, par exemple « ${groupes[0].cle} » (lignes ${groupes[0].ids.join(', ')})`);
  }

  fs.writeFileSync(fichierPre, pre.length ? pre.join('\n') + '\n' : '');
  fs.writeFileSync(fichierDoublons, JSON.stringify(paires, null, 2));

  if (bloquants.length) {
    console.error('REFUS : doublons qui empêcheraient de créer des contraintes d\'unicité, à traiter avant de migrer :');
    for (const b of bloquants) console.error(`  - ${b}`);
    process.exitCode = 2;
    return;
  }
  console.log(paires.length ? `${paires.length} doublon(s) de conversion pris en charge automatiquement.` : 'Aucun doublon bloquant.');
}

main().then(() => prisma.$disconnect()).catch((e) => { console.error(e.message ?? e); prisma.$disconnect(); process.exit(1); });
