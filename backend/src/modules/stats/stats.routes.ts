import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { requirePermission as can } from '../../middleware/permissions';
import * as ctrl from './stats.controller';

// Le périmètre des données (portefeuille, équipe, agence, réseau) est appliqué par le service
// à partir des rôles réellement exercés : aucune garde sur le rôle historique n'est nécessaire.
const router = Router();
router.use(authenticate);
router.get('/performances/equipes', can('analytique:VIEW'), ctrl.getPerformancesEquipes);
router.get('/kpis', can('analytique:EXPORT'), ctrl.getKpis);
router.get('/performances/individuelles', can('analytique:EXPORT'), ctrl.getPerformancesIndividuelles);
router.get('/transactions/par-mois', can('analytique:EXPORT'), ctrl.getTransactionsParMois);
router.get('/prospects/par-statut', can('analytique:EXPORT'), ctrl.getProspectsParStatut);

export default router;
