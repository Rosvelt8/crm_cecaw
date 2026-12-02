import prisma from '../../src/lib/prisma';
import { api, arreter, demarrer, titre, utilisateur, verifier } from './helpers';
import { detecterImpayes } from '../../src/modules/recouvrement/recouvrement.service';
import { rappelsEcheance } from '../../src/lib/planificateur';
import { verifierEquilibre } from '../../src/lib/compta';

/**
 * Encaissements : remboursement (échu + échéance courante) ou avance (échéances à venir), avec
 * imputation par échéance, surplus explicite, simulation, promesse partielle, encaissement par
 * l'agent de recouvrement (web et rejeu avec client_uid), historique chronologique.
 */
(async () => {
  await demarrer();

  titre('Acteurs et crédit décaissé');
  const r05 = await utilisateur('it.r.commercial@cecaw.cm', 'agent', ['R05']);
  const r06 = await utilisateur('it.r.kyc@cecaw.cm', 'backoffice', ['R06']);
  const r07 = await utilisateur('it.r.analyste@cecaw.cm', 'backoffice', ['R07']);
  const r08 = await utilisateur('it.r.comite@cecaw.cm', 'manager', ['R08']);
  const r09 = await utilisateur('it.r.caisse@cecaw.cm', 'backoffice', ['R09']);
  const r11 = await utilisateur('it.r.recouvrement@cecaw.cm', 'agent', ['R11']);
  const r11b = await utilisateur('it.r.recouvrement2@cecaw.cm', 'agent', ['R11'], { agenceId: 2 });
  const r04 = await utilisateur('it.r.resp@cecaw.cm', 'manager', ['R04']);
  await prisma.agence.upsert({ where: { id: 2 }, update: {}, create: { id: 2, nom: 'Agence test 2', code: 'AG2', ville: 'Yaoundé' } as never });

  const cl = (await api(r05.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Encaisse', prenom: 'Paul', telephone: '690200001', agence_id: 1, revenu_mensuel: '300 000', date_naissance: '1982-05-05', nationalite: 'Camerounaise' })).corps.data;
  await api(r05.token, 'PUT', `/kyc/clients/${cl.id}/finances`, { anciennete_activite_mois: 48, sources: [{ libelle: 'Boutique', montant_mensuel: 300000, justifie: true }], charges: [] });
  const kyc = (await api(r05.token, 'POST', '/kyc/dossiers', { client_id: cl.id })).corps.data;
  const fd = new FormData(); fd.append('type', 'cni'); fd.append('numero', 'CNI-ENC-1'); fd.append('date_expiration', '2032-01-01');
  await api(r05.token, 'POST', `/kyc/dossiers/${kyc.id}/pieces-identite`, fd);
  await api(r05.token, 'POST', `/kyc/dossiers/${kyc.id}/soumettre`);
  const det = await api(r06.token, 'GET', `/kyc/dossiers/${kyc.id}`);
  for (const ctl of det.corps.data.controles) await api(r06.token, 'PUT', `/kyc/dossiers/${kyc.id}/controles/${ctl.id}`, { resultat: 'conforme', commentaire: `Vérifié lors du contrôle : ${ctl.code}.`, accepte_ecarts: true });
  verifier((await api(r06.token, 'POST', `/kyc/dossiers/${kyc.id}/valider`)).statut === 200, 'KYC validé');
  const dem = (await api(r05.token, 'POST', '/credits', { client_id: cl.id, produit_id: 13, type_credit: 'individuel', montant_demande: 600000, duree_mois: 6, periodicite: 'mensuel', objet: 'Stock' })).corps.data;
  const did = dem.id as number;
  await api(r05.token, 'POST', `/credits/${did}/soumettre`);
  const grille = {
    moisAnnee: '2026-09', caHypotheseHaute: 1000000, caHypotheseBasse: 800000, hypotheseRetenue: 'basse',
    achatsMarchandises: 480000, transportApprovisionnement: 20000, loyerLocal: 30000, impotsTaxes: 10000, salaires: 50000, eauElectricite: 15000, reparationsMaintenance: 5000, autresDepensesActivite: 10000,
    loyerDomicile: 40000, autresDepensesFamiliales: 60000, echeancesCecaw: 15000, echeancesAutresEmf: 5000, detteAutresEmf: 0, autresRevenusNets: 10000,
    bilan: { localTerrain: 5000000, equipement: 1500000, stockMarchandises: 800000, creancesClients: 200000, liquidites: 100000, autresActifs: 0, dettes: 2000000 },
  };
  await api(r07.token, 'PUT', `/credits/${did}/grille`, grille);
  await api(r07.token, 'POST', `/credits/${did}/analyse/terminer`);
  verifier((await api(r08.token, 'POST', `/credits/${did}/decision`, { sens: 'favorable', montant_accorde: 600000 })).statut === 200, 'décision favorable');
  await api(r09.token, 'POST', `/credits/${did}/contrat`);
  await api(r09.token, 'POST', `/credits/${did}/contrat/signer`);
  const dc = await api(r09.token, 'POST', `/credits/${did}/decaissement`, { mode: 'especes' });
  verifier(dc.statut === 200 && dc.corps.data.nb_echeances === 6, 'crédit décaissé : 6 échéances', dc.corps);
  const ech = async () => prisma.echeance.findMany({ where: { demandeId: did }, orderBy: { numero: 'asc' } });
  const du = (e: { montantTotal: unknown; penalite: unknown; montantPaye: unknown }) => Math.round((Number(e.montantTotal) + Number(e.penalite) - Number(e.montantPaye)) * 100) / 100;

  titre('Remboursement : échu + échéance courante ; surplus explicite');
  let e = await ech();
  const mensualite = Number(e[0].montantTotal);
  const sim = await api(r09.token, 'POST', `/credits/${did}/remboursements?simuler=true`, { montant: 1000, mode: 'especes' });
  verifier(sim.statut === 200 && sim.corps.data.lignes?.[0]?.numero === 1 && sim.corps.data.resteDuApres > 0, "simulation : 1 000 imputés sur l'échéance 1, sans écriture", sim.corps);
  verifier((await prisma.remboursement.count({ where: { demandeId: did } })) === 0, 'la simulation n\'écrit rien');
  const trop = await api(r09.token, 'POST', `/credits/${did}/remboursements`, { montant: mensualite * 2, mode: 'especes' });
  verifier(trop.statut === 422 && trop.corps.code === 'SURPLUS_ECHU' && trop.corps.data?.surplus > 0, 'deux mensualités sans échu : 422 SURPLUS_ECHU (surplus au-delà de l\'échéance courante)', trop.corps);
  const avecAvance = await api(r09.token, 'POST', `/credits/${did}/remboursements`, { montant: mensualite * 2, mode: 'especes', imputer_surplus_en_avance: true, client_uid: 'c0a80101-0000-4000-8000-000000000001' });
  verifier(avecAvance.statut === 201 && avecAvance.corps.data.remboursement_ids.length === 2 && avecAvance.corps.data.surplus > 0, 'avec surplus en avance : deux lignes (remboursement + avance), un seul envoi', avecAvance.corps);
  e = await ech();
  verifier(e[0].statut === 'payee' && e[1].statut === 'payee', 'échéances 1 et 2 soldées');
  const imput = await prisma.imputationRemboursement.findMany({ where: { remboursementId: { in: avecAvance.corps.data.remboursement_ids } } });
  verifier(imput.length === 2 && imput.every((i) => Number(i.montant) > 0), 'une imputation par échéance touchée', imput.length);
  const rejeu = await api(r09.token, 'POST', `/credits/${did}/remboursements`, { montant: mensualite * 2, mode: 'especes', imputer_surplus_en_avance: true, client_uid: 'c0a80101-0000-4000-8000-000000000001' });
  verifier(rejeu.statut === 201 && rejeu.corps.data.deja_enregistre === true && (await prisma.remboursement.count({ where: { demandeId: did } })) === 2, 'rejeu du même client_uid : rien de nouveau');
  const typeAvance = await prisma.remboursement.findFirst({ where: { demandeId: did, type: 'avance' } });
  verifier(!!typeAvance && typeAvance.clientUid?.endsWith('-avance'), 'la ligne d\'avance porte le type et un client_uid dérivé', typeAvance?.clientUid);

  titre('Avance sur 3 échéances à venir : payées, sans rappel ni retard');
  const av = await api(r09.token, 'POST', `/credits/${did}/remboursements`, { montant: mensualite * 3, mode: 'especes', type: 'avance' });
  verifier(av.statut === 201 && av.corps.data.type === 'avance' && av.corps.data.echeances_soldees.length === 3, 'avance de 3 mensualités : 3 échéances soldées', av.corps);
  e = await ech();
  verifier(e.filter((x) => x.statut === 'payee').length === 5, '5 échéances payées sur 6');
  await prisma.echeance.update({ where: { id: e[2].id }, data: { dateEcheance: (() => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + 3); return d; })() } });
  const rappels = await rappelsEcheance();
  const rappelPour3 = await prisma.evenementMetier.count({ where: { code: 'credit.rappel_echeance', entiteId: e[2].id } });
  verifier(rappelPour3 === 0, `aucun rappel J-3 pour une échéance payée d'avance (${rappels.envoyes} rappel(s) au total)`);

  titre('Recouvrement : échéance 6 en retard, encaissement par l\'agent R11');
  await prisma.echeance.update({ where: { id: e[5].id }, data: { dateEcheance: new Date(Date.now() - 20 * 86400000) } });
  const detect = await detecterImpayes();
  const dos = await prisma.dossierRecouvrement.findFirstOrThrow({ where: { demandeId: did, statut: { notIn: ['regularise', 'irrecouvrable'] } } });
  verifier(detect.ouverts >= 1 && dos.nbEcheancesImpayees === 1, 'dossier ouvert sur l\'échéance 6', dos);
  await prisma.dossierRecouvrement.update({ where: { id: dos.id }, data: { agentId: r11.id } });
  // Dû du dossier = impayé (hors pénalités) + pénalités calculées par la détection.
  const echu = Number(dos.montantImpaye) + Number(dos.penalites);
  const avanceRefusee = await api(r11.token, 'POST', `/recouvrement/${dos.id}/encaissements`, { montant: 1000, mode: 'especes', type: 'avance' });
  verifier(avanceRefusee.statut === 422 && avanceRefusee.corps.code === 'ECHU_NON_SOLDE', 'avance refusée tant qu\'un échu reste dû (422 ECHU_NON_SOLDE)', avanceRefusee.corps);
  verifier((await api(r11b.token, 'POST', `/recouvrement/${dos.id}/encaissements`, { montant: 1000, mode: 'especes' })).statut === 404, 'un agent d\'une autre agence ne voit pas le dossier (404)');
  const prom = await api(r11.token, 'POST', `/recouvrement/${dos.id}/promesses`, { montant: Math.floor(echu), date_promise: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });
  verifier(prom.statut === 201, 'promesse enregistrée pour l\'échu', prom.corps);
  const moitie = Math.round((echu / 2) * 100) / 100;
  const simR11 = await api(r11.token, 'POST', `/recouvrement/${dos.id}/encaissements?simuler=true`, { montant: moitie, mode: 'especes' });
  verifier(simR11.statut === 200 && simR11.corps.data.lignes?.[0]?.numero === 6, 'aperçu : imputé sur l\'échéance 6', simR11.corps);
  const uid = 'c0a80101-0000-4000-8000-000000000002';
  const enc1 = await api(r11.token, 'POST', `/recouvrement/${dos.id}/encaissements`, { montant: moitie, mode: 'especes', client_uid: uid, latitude: 4.05, longitude: 9.7 });
  verifier(enc1.statut === 201 && enc1.corps.data.imputations?.[0]?.echeance === 6, 'R11 encaisse la moitié de l\'échu', enc1.corps);
  const promApres = await prisma.promessePaiement.findFirstOrThrow({ where: { dossierId: dos.id }, orderBy: { createdAt: 'desc' } });
  verifier(promApres.statut === 'partielle' && Math.abs(Number(promApres.montantRecu) - moitie) < 0.01, 'promesse partielle, montant reçu cumulé', promApres);
  const dosApres = await prisma.dossierRecouvrement.findUniqueOrThrow({ where: { id: dos.id } });
  verifier(Math.abs(Number(dosApres.montantRecouvre) - moitie) < 0.01 && dosApres.statut === 'promesse', 'montant recouvré vivant, statut promesse conservé', dosApres);
  const encRejeu = await api(r11.token, 'POST', `/recouvrement/${dos.id}/encaissements`, { montant: moitie, mode: 'especes', client_uid: uid });
  verifier(encRejeu.statut === 201 && encRejeu.corps.data.deja_enregistre === true, 'rejeu hors ligne du même encaissement : ignoré');
  const lie = await prisma.remboursement.findFirst({ where: { clientUid: uid } });
  verifier(lie?.dossierRecouvrementId === dos.id && Number(lie?.latitude) === 4.05, 'l\'encaissement est rattaché au dossier et géolocalisé');

  titre('Solde du dossier, clôture du crédit, comptabilité');
  const dossierEch = await prisma.echeance.findUniqueOrThrow({ where: { id: e[5].id } });
  const dossierDos = await prisma.dossierRecouvrement.findUniqueOrThrow({ where: { id: dos.id } });
  const reste = Math.round((du(dossierEch) + 0) * 100) / 100;
  void dossierDos;
  const enc2 = await api(r11.token, 'POST', `/recouvrement/${dos.id}/encaissements`, { montant: reste, mode: 'especes' });
  verifier(enc2.statut === 201 && enc2.corps.data.cloture === true, 'le reste de l\'échu solde le crédit', enc2.corps);
  verifier((await prisma.demandeCredit.findUniqueOrThrow({ where: { id: did } })).statut === 'cloturee', 'crédit clôturé');
  verifier((await prisma.dossierRecouvrement.findUniqueOrThrow({ where: { id: dos.id } })).statut === 'regularise', 'dossier régularisé');
  const promFin = await prisma.promessePaiement.findUniqueOrThrow({ where: { id: promApres.id } });
  verifier(promFin.statut === 'tenue', 'promesse tenue', { statut: promFin.statut, montant: promFin.montant, recu: promFin.montantRecu });
  const ecritures = await prisma.ecritureComptable.findMany({ where: { evenement: 'credit.remboursement', entiteId: { in: (await prisma.remboursement.findMany({ where: { demandeId: did }, select: { id: true } })).map((r) => r.id) } }, include: { lignes: { include: { compte: true } } } });
  verifier(ecritures.length >= 5 && ecritures.every((x) => verifierEquilibre(x.lignes.map((l) => ({ compte: l.compte.numero, sens: l.sens, montant: Number(l.montant) }))).equilibre), `chaque encaissement a son écriture équilibrée (${ecritures.length})`);

  titre('Suivi des encaissements et historique');
  const liste = await api(r04.token, 'GET', '/recouvrement/encaissements?recouvrement=true');
  verifier(liste.statut === 200 && liste.corps.data.length === 2 && liste.corps.meta.total_montant > 0, 'liste des encaissements du recouvrement avec total', liste.corps?.meta);
  const listeR11 = await api(r11.token, 'GET', '/recouvrement/encaissements');
  verifier(listeR11.statut === 200 && listeR11.corps.data.every((x: { dossierRecouvrement: { id: number } | null }) => x.dossierRecouvrement?.id === dos.id), 'l\'agent ne voit que les encaissements de ses dossiers');
  const histo = await api(r11.token, 'GET', `/recouvrement/${dos.id}/historique`);
  const types = (histo.corps.data as { type: string; date: string }[]).map((x) => x.type);
  verifier(histo.statut === 200 && types.includes('encaissement') && types.includes('promesse') && types.includes('dossier') && types.includes('acte'), 'historique fusionné : encaissements, promesses, dossier, actes', [...new Set(types)]);
  const dates = (histo.corps.data as { date: string }[]).map((x) => new Date(x.date).getTime());
  verifier(dates.every((d, i) => i === 0 || d <= dates[i - 1]), 'ordre antichronologique');
  const seulementEnc = await api(r11.token, 'GET', `/recouvrement/${dos.id}/historique?types=encaissement`);
  verifier((seulementEnc.corps.data as { type: string }[]).every((x) => x.type === 'encaissement') && seulementEnc.corps.data.length === 5, 'filtre par type : 5 encaissements sur le crédit', seulementEnc.corps.data.length);
  const histoCredit = await api(r09.token, 'GET', `/credits/${did}/historique`);
  verifier(histoCredit.statut === 200 && histoCredit.corps.data.length >= seulementEnc.corps.data.length, 'historique du crédit accessible à la caisse', { statut: histoCredit.statut, corps: histoCredit.corps, nb: histoCredit.corps?.data?.length });

  await arreter();
})().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
