import prisma from '../../src/lib/prisma';
import { api, arreter, demarrer, titre, utilisateur, verifier } from './helpers';
import { viderCacheDroits } from '../../src/lib/rbac';
import { alerter } from '../../src/lib/conformite';

/**
 * Périmètre unifié (lib/portee.ts) : le niveau d'accès vient des rôles réellement exercés,
 * jamais du rôle historique ; une fiche hors périmètre est introuvable (404) ; un compte
 * suspendu perd ses accès à la requête suivante ; la séparation des fonctions suit
 * chaque analyste qui touche au dossier.
 */
(async () => {
  await demarrer();
  const agence2 = await prisma.agence.upsert({ where: { id: 2 }, update: {}, create: { id: 2, nom: 'Agence test 2', code: 'AG2', ville: 'Yaoundé' } as never });

  titre('Acteurs');
  const respA1 = await utilisateur('it.p.resp1@cecaw.cm', 'manager', ['R04'], { agenceId: 1 });
  const respA2 = await utilisateur('it.p.resp2@cecaw.cm', 'manager', ['R04'], { agenceId: agence2.id });
  const agentR04 = await utilisateur('it.p.agent-r04@cecaw.cm', 'agent', ['R04'], { agenceId: 1 });
  const adminR01 = await utilisateur('it.p.admin-r01@cecaw.cm', 'admin', ['R01'], { agenceId: 1 });
  const caisse = await utilisateur('it.p.caisse@cecaw.cm', 'backoffice', [], { agenceId: 1 });
  const collecteur = await utilisateur('it.p.collecteur@cecaw.cm', 'agent', ['R10'], { agenceId: 1, agent: { matricule: 'IT-P-010', lat: 4.05, lng: 9.7 } });
  const collecteur2 = await utilisateur('it.p.collecteur2@cecaw.cm', 'agent', ['R10'], { agenceId: 1, agent: { matricule: 'IT-P-011', lat: 4.05, lng: 9.7 } });
  const commercial = await utilisateur('it.p.commercial@cecaw.cm', 'agent', ['R05'], { agenceId: 1 });
  const superviseur = await utilisateur('it.p.superviseur@cecaw.cm', 'backoffice', ['R12'], { agenceId: 1 });
  const kycA1 = await utilisateur('it.p.kyc1@cecaw.cm', 'backoffice', ['R06'], { agenceId: 1 });
  const audit = await utilisateur('it.p.audit@cecaw.cm', 'backoffice', ['R15'], { agenceId: 1 });

  titre('Données : un client par agence, un compte, un client du portefeuille du collecteur');
  const c1 = (await api(respA1.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Portee', prenom: 'Un', telephone: '690100001', agence_id: 1, commercial_id: commercial.id })).corps.data;
  const c2 = (await api(respA2.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Portee', prenom: 'Deux', telephone: '690100002', agence_id: agence2.id, commercial_id: respA2.id })).corps.data;
  const cHors = (await api(respA1.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Portee', prenom: 'Hors', telephone: '690100003', agence_id: 1, commercial_id: respA1.id })).corps.data;
  verifier(c1?.id && c2?.id && cHors?.id, 'clients créés dans deux agences', { c1: c1?.id, c2: c2?.id, cHors: cHors?.id });
  const compte1 = (await api(respA1.token, 'POST', `/clients/${c1.id}/comptes`, { produit_id: 4 })).corps.data;
  const compteHors = (await api(respA1.token, 'POST', `/clients/${cHors.id}/comptes`, { produit_id: 4 })).corps.data;
  const compte2 = (await api(respA2.token, 'POST', `/clients/${c2.id}/comptes`, { produit_id: 4 })).corps.data;
  verifier(compte1?.id && compteHors?.id && compte2?.id, 'comptes ouverts');
  verifier((await api(superviseur.token, 'PUT', `/collecte/portefeuilles/${collecteur.agentId}`, { client_ids: [c1.id] })).statut === 200, 'client 1 affecté au portefeuille du collecteur');

  titre('R1 — un agent historique avec le rôle R04 a la portée de son agence');
  const me = await api(agentR04.token, 'GET', '/rbac/me');
  verifier(me.corps.data.niveau === 'agence' && me.corps.data.agence_id === 1, '/rbac/me : niveau agence', me.corps.data);
  const l1 = await api(agentR04.token, 'GET', '/clients?per_page=100');
  const ids1 = (l1.corps.data as { id: number }[]).map((c) => c.id);
  verifier(ids1.includes(c1.id) && ids1.includes(cHors.id) && !ids1.includes(c2.id), "voit tous les clients de l'agence 1, aucun de l'agence 2", ids1);
  verifier((await api(agentR04.token, 'GET', '/stats/kpis')).statut === 200, 'accède aux statistiques (plus de refus sur le rôle historique)');

  titre('R2 — un administrateur avec R01 a une portée globale partout (dans les domaines qu\'il administre)');
  const me2 = await api(adminR01.token, 'GET', '/rbac/me');
  verifier(me2.corps.data.niveau === 'global', '/rbac/me : niveau global', me2.corps.data);
  const ag = await api(adminR01.token, 'GET', '/agences');
  verifier(ag.statut === 200 && (ag.corps.data as { id: number }[]).some((a) => a.id === agence2.id), 'voit toutes les agences', ag.corps?.data?.length);
  const lu = await api(adminR01.token, 'GET', '/utilisateurs?per_page=100');
  verifier(lu.statut === 200 && (lu.corps.data as { id: number }[]).some((u) => u.id === respA2.id), "voit les utilisateurs de l'agence 2");
  verifier((await api(adminR01.token, 'GET', `/clients/${c2.id}`)).statut === 403, "mais le CRM reste fermé à R01 (droit crm:VIEW absent : 403, pas 404)");
  const direction = await utilisateur('it.p.direction@cecaw.cm', 'manager', ['R03'], { agenceId: 1 });
  verifier((await api(direction.token, 'GET', `/comptes/${compte2.id}`)).statut === 200, "la direction (R03, globale) lit un compte d'une autre agence");
  verifier((await api(direction.token, 'GET', `/comptes/${compte1.id}`)).statut === 200, 'et un compte de la sienne');

  titre('R3 — un back-office sans affectation est traité comme caisse (R09)');
  const me3 = await api(caisse.token, 'GET', '/rbac/me');
  verifier(me3.corps.data.roles.includes('R09') && !me3.corps.data.roles.includes('R07') && !me3.corps.data.roles.includes('R12'), 'repli : R09, ni analyste ni superviseur', me3.corps.data.roles);
  verifier(me3.corps.data.droits.includes('comptes:EXECUTE'), 'droits de caisse');

  titre('R5 — une fiche hors périmètre est introuvable (404), jamais lisible');
  verifier((await api(respA1.token, 'GET', `/clients/${c2.id}`)).statut === 404, "responsable agence 1 : client de l'agence 2 → 404");
  verifier((await api(respA1.token, 'GET', `/comptes/${compte2.id}`)).statut === 404, "compte de l'agence 2 → 404");
  verifier((await api(respA1.token, 'PUT', `/clients/${c2.id}`, { ville: 'X' })).statut === 404, 'modification refusée comme introuvable (404)');
  verifier((await api(collecteur.token, 'GET', `/clients/${c1.id}`)).statut === 200, 'collecteur : client de son portefeuille lisible');
  verifier((await api(collecteur.token, 'GET', `/clients/${cHors.id}`)).statut === 404, 'collecteur : client hors portefeuille → 404');
  verifier((await api(collecteur.token, 'GET', `/comptes/${compteHors.id}`)).statut === 404, 'collecteur : compte hors portefeuille → 404');
  const lc = await api(collecteur.token, 'GET', '/clients?per_page=100');
  const idsC = (lc.corps.data as { id: number }[]).map((c) => c.id);
  verifier(idsC.includes(c1.id) && !idsC.includes(cHors.id), 'la liste du collecteur = son portefeuille', idsC);

  titre('D4 — un collecteur n\'encaisse que sur son portefeuille');
  verifier((await api(collecteur.token, 'POST', `/comptes/${compteHors.id}/transactions`, { type: 'credit', montant: 1000, agent_id: collecteur.agentId })).statut === 404, 'dépôt sur un compte hors portefeuille → 404');
  verifier((await api(collecteur.token, 'POST', `/comptes/${compte1.id}/transactions`, { type: 'credit', montant: 1000, agent_id: collecteur.agentId })).statut === 201, 'dépôt sur un compte du portefeuille → 201');

  titre('Position : seul le téléphone de l\'agent transmet la sienne');
  verifier((await api(collecteur2.token, 'PATCH', `/agents/${collecteur.agentId}/position`, { latitude: 4.1, longitude: 9.8 })).statut === 403, "un autre agent ne pousse pas sa position (403)");
  verifier((await api(collecteur.token, 'PATCH', `/agents/${collecteur.agentId}/position`, { latitude: 4.1, longitude: 9.8 })).statut === 200, 'sa propre position : 200');
  verifier((await api(collecteur.token, 'GET', '/agents/moi')).corps?.data?.id === collecteur.agentId, '/agents/moi renvoie sa fiche');
  verifier((await api(commercial.token, 'GET', '/agents/moi')).statut === 404, 'sans fiche agent : 404');

  titre('Objectifs et alertes : périmètre par agence');
  const periode = { date_debut: new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10), date_fin: new Date(Date.now() + 25 * 86_400_000).toISOString().slice(0, 10) };
  const objA2 = (await api(respA2.token, 'POST', '/objectifs', { titre: 'Objectif agence 2', categorie: 'commercial', cible: 10, unite: 'clients', periodicite: 'mois', ...periode, assignation_type: 'agence', agence_id: agence2.id })).corps.data;
  const objA1 = (await api(respA1.token, 'POST', '/objectifs', { titre: 'Objectif agence 1', categorie: 'commercial', cible: 10, unite: 'clients', periodicite: 'mois', ...periode, assignation_type: 'agence', agence_id: 1 })).corps.data;
  verifier(objA1?.id && objA2?.id, 'objectifs créés dans les deux agences', { objA1: objA1?.id, objA2: objA2?.id });
  const lo = await api(respA1.token, 'GET', '/objectifs?per_page=100');
  const idsO = (lo.corps.data as { id: number }[]).map((o) => o.id);
  verifier(idsO.includes(objA1.id) && !idsO.includes(objA2.id), "le responsable d'agence 1 ne voit pas l'objectif de l'agence 2", idsO);
  verifier((await api(respA1.token, 'GET', `/objectifs/${objA2.id}`)).statut === 404, "objectif de l'agence 2 → 404");
  await alerter({ code: 'montant_eleve', niveau: 'eleve', titre: 'Alerte agence 1', description: 'test', empreinte: `it-p-a1-${Date.now()}`, entiteType: 'test', entiteId: 1, agenceId: 1 });
  await alerter({ code: 'montant_eleve', niveau: 'eleve', titre: 'Alerte agence 2', description: 'test', empreinte: `it-p-a2-${Date.now()}`, entiteType: 'test', entiteId: 2, agenceId: agence2.id });
  const al = await api(kycA1.token, 'GET', '/conformite/alertes?per_page=100');
  const titres = (al.corps.data as { titre: string }[]).map((a) => a.titre);
  verifier(al.statut === 200 && titres.includes('Alerte agence 1') && !titres.includes('Alerte agence 2'), "R06 (conformité agence) : alertes de son agence seulement", titres);
  const alG = await api(audit.token, 'GET', '/conformite/alertes?per_page=100');
  const titresG = (alG.corps.data as { titre: string }[]).map((a) => a.titre);
  verifier(alG.statut === 200 && titresG.includes('Alerte agence 2'), 'R15 (audit, global) : alertes de tout le réseau');

  titre('R4 — un compte suspendu perd ses accès à la requête suivante, même avec un jeton valide');
  verifier((await api(cHorsToken(), 'GET', '/clients')).statut === 200, 'avant suspension : 200');
  const sus = await api(adminR01.token, 'PATCH', `/utilisateurs/${commercial.id}/toggle`);
  verifier(sus.statut === 200 && sus.corps.data.actif === false, 'suspendu par un administrateur', sus.corps);
  viderCacheDroits(commercial.id);
  const apres = await api(commercial.token, 'GET', '/clients');
  verifier(apres.statut === 401 && /suspendu/i.test(apres.corps?.message ?? ''), 'après suspension : 401 « Compte suspendu » avec le même jeton', apres.corps);
  verifier((await api(adminR01.token, 'PATCH', `/utilisateurs/${adminR01.id}/toggle`)).statut === 403, 'on ne suspend pas son propre compte (403)');

  titre("Création d'un utilisateur : au moins un rôle du référentiel");
  verifier((await api(adminR01.token, 'POST', '/utilisateurs', { nom: 'Sans', prenom: 'Role', email: 'it.p.sansrole@cecaw.cm', agence_id: 1, roles: [] })).statut === 422, 'sans rôle : 422');
  const cree = await api(adminR01.token, 'POST', '/utilisateurs', { nom: 'Avec', prenom: 'Role', email: 'it.p.avecrole@cecaw.cm', agence_id: 1, roles: ['R10'] });
  verifier(cree.statut === 201 && cree.corps.data.role === 'agent' && cree.corps.data.roles?.some((r: { role: { code: string } }) => r.role.code === 'R10'), 'avec R10 : créé, rôle historique dérivé « agent »', cree.corps?.data);

  titre('R6 — un analyste qui reprend une analyse ne peut pas décider');
  const r06 = await utilisateur('it.p.kyc@cecaw.cm', 'backoffice', ['R06'], { agenceId: 1 });
  const analysteA = await utilisateur('it.p.analyste-a@cecaw.cm', 'backoffice', ['R07'], { agenceId: 1 });
  const analysteB = await utilisateur('it.p.analyste-b@cecaw.cm', 'backoffice', ['R07', 'R08'], { agenceId: 1 });
  const monteur = await utilisateur('it.p.monteur@cecaw.cm', 'agent', ['R05'], { agenceId: 1 });
  const cl = (await api(monteur.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Sep', prenom: 'Credit', telephone: '690100009', agence_id: 1, revenu_mensuel: '300 000', date_naissance: '1980-01-01', nationalite: 'Camerounaise' })).corps.data;
  await api(monteur.token, 'PUT', `/kyc/clients/${cl.id}/finances`, { anciennete_activite_mois: 48, sources: [{ libelle: 'Boutique', montant_mensuel: 300000, justifie: true }], charges: [] });
  const kyc = (await api(monteur.token, 'POST', '/kyc/dossiers', { client_id: cl.id })).corps.data;
  const fd = new FormData(); fd.append('type', 'cni'); fd.append('numero', 'CNI-SEP-1'); fd.append('date_expiration', '2032-01-01');
  await api(monteur.token, 'POST', `/kyc/dossiers/${kyc.id}/pieces-identite`, fd);
  await api(monteur.token, 'POST', `/kyc/dossiers/${kyc.id}/soumettre`);
  const det = await api(r06.token, 'GET', `/kyc/dossiers/${kyc.id}`);
  for (const ctl of det.corps.data.controles) await api(r06.token, 'PUT', `/kyc/dossiers/${kyc.id}/controles/${ctl.id}`, { resultat: 'conforme', commentaire: `Vérifié lors du contrôle : ${ctl.code}.`, accepte_ecarts: true });
  const val = await api(r06.token, 'POST', `/kyc/dossiers/${kyc.id}/valider`);
  verifier(val.statut === 200, 'KYC validé', val.corps);
  const dem = (await api(monteur.token, 'POST', '/credits', { client_id: cl.id, produit_id: 13, type_credit: 'individuel', montant_demande: 500000, duree_mois: 6, periodicite: 'mensuel', objet: 'Stock' })).corps.data;
  verifier((await api(monteur.token, 'POST', `/credits/${dem.id}/soumettre`)).statut === 200, 'demande soumise, KYC déjà validé');
  const grille = {
    moisAnnee: '2026-09', caHypotheseHaute: 1000000, caHypotheseBasse: 800000, hypotheseRetenue: 'basse',
    achatsMarchandises: 480000, transportApprovisionnement: 20000, loyerLocal: 30000, impotsTaxes: 10000, salaires: 50000, eauElectricite: 15000, reparationsMaintenance: 5000, autresDepensesActivite: 10000,
    loyerDomicile: 40000, autresDepensesFamiliales: 60000, echeancesCecaw: 15000, echeancesAutresEmf: 5000, detteAutresEmf: 0, autresRevenusNets: 10000,
    bilan: { localTerrain: 5000000, equipement: 1500000, stockMarchandises: 800000, creancesClients: 200000, liquidites: 100000, autresActifs: 0, dettes: 2000000 },
  };
  verifier((await api(analysteA.token, 'PUT', `/credits/${dem.id}/grille`, grille)).statut === 200, "l'analyste A commence l'analyse");
  verifier((await api(analysteB.token, 'PUT', `/credits/${dem.id}/grille`, { ...grille, salaires: 55000 })).statut === 200, "l'analyste B reprend la grille");
  verifier((await api(analysteB.token, 'POST', `/credits/${dem.id}/analyse/terminer`)).statut === 200, "l'analyste B termine l'analyse");
  const actes = await prisma.acteWorkflow.findMany({ where: { entiteType: 'demande', entiteId: dem.id, etape: 'analyse' }, select: { acteurId: true } });
  verifier(actes.some((a) => a.acteurId === analysteA.id) && actes.some((a) => a.acteurId === analysteB.id), 'les deux analystes sont consignés sur le dossier', actes);
  const dec = await api(analysteB.token, 'POST', `/credits/${dem.id}/decision`, { sens: 'favorable', montant_accorde: 500000 });
  verifier(dec.statut === 403, "B, qui a instruit le dossier, ne peut pas décider (403)", dec.corps);

  await arreter();

  function cHorsToken() { return commercial.token; }
})().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
