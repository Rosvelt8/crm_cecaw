import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../../middleware/auth';
import { requirePermission as can } from '../../middleware/permissions';
import { success } from '../../lib/response';
import { ErreurMetier } from '../../lib/rbac';
import { parametre } from '../../lib/parametres';
import { PAS, PERIODICITES } from '../../lib/finance/amortissement';
import { z } from 'zod';
import multer from 'multer';
import { DICTIONNAIRE, TABLES_SYNCHRO, tableDictionnaire } from './dictionnaire';
import { ecrireCsv } from './csv';
import { executerDepuisDossier, importerFichier, listerImports, obtenirImport } from './synchro.service';
import { createLog } from '../../lib/logger';

/** Les extraits sont lus en mémoire puis jetés : rien n'est conservé sur le disque du serveur. */
const depot = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

/**
 * Synchronisation core banking (Lot 6) — partie « templates et dictionnaire » (6a) : ce que la DSI de
 * CECAW doit fournir, dans quel ordre, avec quelles valeurs. L'import des fichiers (6b) et l'API
 * entrante (6c) s'appuient sur le même dictionnaire.
 */

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => { try { await fn(req, res); } catch (e) { next(e); } };

const router = Router();
router.use(authenticate);

/** Dictionnaire complet : tables dans l'ordre d'import, champs, cibles CRM, correspondances de périodicité. */
router.get('/dictionnaire', can('integration:VIEW'), wrap(async (_req, res) => {
  const periodicites = await parametre<Record<string, string>>('synchro.periodicites').catch(() => ({}));
  return success(res, {
    ordre_import: TABLES_SYNCHRO,
    format: { separateur: ';', encodage: 'UTF-8 (BOM accepté)', dates: 'AAAA-MM-JJ ou AAAA-MM-JJ HH:MM:SS', decimales: 'point ou virgule', booleens: '0 / 1' },
    periodicites_crm: PERIODICITES.map((p) => ({ code: p, libelle: PAS[p].libelle })),
    correspondances_periodicite: periodicites,
    tables: DICTIONNAIRE,
  });
}));

/** Liste des templates téléchargeables. */
router.get('/templates', can('integration:VIEW'), wrap(async (_req, res) => success(res, DICTIONNAIRE.map((t) => ({ table: t.table, libelle: t.libelle, fichier: `${t.table}.csv`, nb_champs: t.champs.length, cle: t.cle })))));

/** Template CSV d'une table : en-tête + une ligne d'exemple, prêt à remplir ou à reproduire par extraction. */
router.get('/templates/:table.csv', can('integration:VIEW'), wrap(async (req, res) => {
  const t = tableDictionnaire(req.params.table);
  if (!t) throw new ErreurMetier(`Table inconnue : ${req.params.table}. Tables : ${TABLES_SYNCHRO.join(', ')}.`, 404);
  const csv = ecrireCsv(t.champs.map((c) => c.nom), [t.champs.map((c) => c.exemple)]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${t.table}.csv"`);
  return res.send(csv);
}));

/** Dictionnaire au format CSV (une ligne par champ), à joindre à la demande faite à la DSI. */
router.get('/dictionnaire.csv', can('integration:VIEW'), wrap(async (_req, res) => {
  const lignes = DICTIONNAIRE.flatMap((t, i) => t.champs.map((c) => [i + 1, t.table, c.nom, c.type, c.obligatoire ? 'oui' : 'non', c.valeurs?.join(' | ') ?? '', c.description, c.exemple, c.cible]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="dictionnaire-synchro-cecaw.csv"');
  return res.send(ecrireCsv(['ordre', 'table', 'champ', 'type', 'obligatoire', 'valeurs', 'description', 'exemple', 'cible_crm'], lignes));
}));

// ─── Imports (6b) ─────────────────────────────────────────────────────────────

const importSchema = z.object({ source: z.string().trim().min(1).max(40).default('manuel'), table: z.enum(TABLES_SYNCHRO) });

/** Dépôt d'un extrait CSV (`multipart/form-data` : `source`, `table`, `fichier`). Renvoie l'import avec son rapport. */
router.post('/imports', can('integration:CONFIGURE'), depot.single('fichier'), wrap(async (req, res) => {
  const b = importSchema.parse(req.body);
  const f = req.file;
  if (!f) throw new ErreurMetier('Aucun fichier reçu (champ `fichier`).', 422);
  if (!/\.csv$/i.test(f.originalname) && !/csv|text\/plain/.test(f.mimetype)) throw new ErreurMetier('Le fichier doit être un CSV.', 422);
  const imp = await importerFichier({ source: b.source, table: b.table, fichier: f.originalname, contenu: f.buffer, lanceParId: req.user!.sub });
  await createLog({ utilisateurId: req.user!.sub, utilisateurLabel: req.user!.email, agenceId: req.user!.agenceId ?? undefined, module: 'system', action: 'IMPORT_SYNCHRO', entiteType: 'import_synchro', entiteId: imp.id, description: `Import ${b.table} (${b.source}, ${f.originalname}) : ${imp.lignesImportees}/${imp.lignesLues} ligne(s), ${imp.lignesRejetees} rejet(s)` });
  return success(res, imp, 201);
}));

router.get('/imports', can('integration:VIEW'), wrap(async (req, res) => success(res, await listerImports(req.query.limite ? Number(req.query.limite) : 50))));
router.get('/imports/:id', can('integration:VIEW'), wrap(async (req, res) => success(res, await obtenirImport(parseInt(req.params.id, 10)))));

/** Import de tous les fichiers d'un dossier du serveur (dépôt d'extraction), dans l'ordre du dictionnaire. */
router.post('/executer', can('integration:CONFIGURE'), wrap(async (req, res) => {
  const b = z.object({ dossier: z.string().min(1).max(500).optional(), source: z.string().trim().min(1).max(40).default('dossier') }).parse(req.body ?? {});
  const r = await executerDepuisDossier(b.dossier, req.user!, b.source);
  await createLog({ utilisateurId: req.user!.sub, utilisateurLabel: req.user!.email, agenceId: req.user!.agenceId ?? undefined, module: 'system', action: 'SYNCHRO_DOSSIER', entiteType: 'import_synchro', entiteId: 0, description: `Synchronisation depuis ${r.dossier} : ${r.resultats.filter((x) => x.statut === 'termine').length} table(s) importée(s)` });
  return success(res, r);
}));

export default router;
