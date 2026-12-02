import prisma from '../../lib/prisma';
import { JwtPayload } from '../../middleware/auth';
import { getTransactionsParMois, getProspectsParStatut } from '../stats/stats.service';
import { portee, whereClients, whereProspects } from '../../lib/portee';

export async function getDashboard(actor: JwtPayload) {
  // Le tableau de bord reflète le périmètre de l'acteur : son portefeuille, son équipe, son agence ou le réseau.
  const p = await portee(actor);
  const clientFilter = whereClients(p);
  const prospectFilter = whereProspects(p);

  const [
    clientsActifs,
    clientsTotal,
    prospectsEnCours,
    prospectsConvertis,
    comptesActifs,
    transactions,
    transactionsParMois,
    prospectsParStatut,
  ] = await Promise.all([
    prisma.client.count({ where: { ...clientFilter, statut: 'actif' } }),
    prisma.client.count({ where: clientFilter }),
    prisma.prospect.count({ where: { ...prospectFilter, statut: { notIn: ['converti', 'perdu'] } } }),
    prisma.prospect.count({ where: { ...prospectFilter, statut: 'converti' } }),
    prisma.compteClient.aggregate({
      _sum: { solde: true },
      _count: { id: true },
      where: { statut: 'actif', client: clientFilter },
    }),
    prisma.transaction.groupBy({
      by: ['type'],
      _count: true,
      where: { compte: { client: clientFilter } },
    }),
    getTransactionsParMois(actor, { nb_mois: '6' }),
    getProspectsParStatut(actor, {}),
  ]);

  const nbCredits = transactions.find((t) => t.type === 'credit')?._count ?? 0;
  const nbDebits = transactions.find((t) => t.type === 'debit')?._count ?? 0;

  return {
    kpis: {
      clients_actifs: clientsActifs,
      clients_total: clientsTotal,
      prospects_en_cours: prospectsEnCours,
      prospects_convertis: prospectsConvertis,
      solde_comptes_actifs: Number(comptesActifs._sum.solde ?? 0),
      nb_comptes_actifs: comptesActifs._count.id,
      total_transactions: nbCredits + nbDebits,
      nb_credits: nbCredits,
      nb_debits: nbDebits,
    },
    transactions_par_mois: transactionsParMois,
    prospects_par_statut: prospectsParStatut,
  };
}
