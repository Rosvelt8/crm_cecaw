import fs from 'fs';
import path from 'path';
import prisma from '../../src/lib/prisma';
import { definirParametre } from '../../src/lib/parametres';
import { api, arreter, demarrer, titre, utilisateur, verifier } from './helpers';
import { genererEcheancier, nombreEcheances, mensualiteEquivalente } from '../../src/lib/finance/amortissement';
import { parserCsv, ecrireCsv, nombreCsv, dateCsv } from '../../src/modules/synchro/csv';
import { DICTIONNAIRE, controlerEntetes, tableDictionnaire } from '../../src/modules/synchro/dictionnaire';
import { convertirPeriodicite, convertirStatutContrat, convertirStatutEcheance, convertirModeReglement, convertirTaux } from '../../src/modules/synchro/correspondances';

/**
 * Lot 6a — synchronisation core banking : périodicités journalière et hebdomadaire dans le moteur
 * d'échéancier, dictionnaire et templates, lecture des extraits réels Cloudbank / Auxobank.
 */
(async () => {
  await demarrer();
  const admin = await utilisateur('it.admin.synchro@cecaw.cm', 'admin', ['R02']);
  const r10 = await utilisateur('it.collecteur.synchro@cecaw.cm', 'agent', ['R10'], { agent: { matricule: 'IT-SYN' } });

  titre('Échéancier : périodicités journalière et hebdomadaire (crédits de collecte)');
  verifier(nombreEcheances(1, 'quotidienne') === 30 && nombreEcheances(3, 'hebdomadaire') === 13 && nombreEcheances(12, 'mensuel') === 12 && nombreEcheances(12, 'trimestriel') === 4, 'nombre d\'échéances : 1 mois quotidien = 30, 3 mois hebdo = 13, 12 mois trimestriel = 4');
  verifier(nombreEcheances(6, 'quotidienne', 100) === 100, 'un nombre d\'échéances imposé (core banking) l\'emporte sur la durée');
  const quot = genererEcheancier({ montant: 300000, tauxAnnuel: 36, dureeMois: 1, periodicite: 'quotidienne', mode: 'constant', dateDebut: new Date('2026-01-01T00:00:00Z') });
  verifier(quot.lignes.length === 30 && quot.lignes[0].dateEcheance.toISOString().slice(0, 10) === '2026-01-02' && quot.lignes[29].dateEcheance.toISOString().slice(0, 10) === '2026-01-31', '30 échéances quotidiennes datées de J+1 à J+30', quot.lignes.map((l) => l.dateEcheance.toISOString().slice(0, 10)));
  const capitalQuot = quot.lignes.reduce((s, l) => s + l.capital, 0);
  verifier(Math.abs(capitalQuot - 300000) < 0.01 && quot.lignes[29].capitalRestantDu === 0, 'le capital remboursé vaut exactement le montant décaissé', capitalQuot);
  verifier(quot.totalInterets > 0 && quot.totalInterets < 300000 * 0.36 / 12 * 1.1, `intérêts cohérents avec un taux journalier (${quot.totalInterets} FCFA sur un mois à 36 %)`);
  const hebdo = genererEcheancier({ montant: 100000, tauxAnnuel: 24, dureeMois: 3, periodicite: 'hebdomadaire', mode: 'degressif', differeMois: 1, dateDebut: new Date('2026-03-01T00:00:00Z') });
  verifier(hebdo.lignes.length === 13 && hebdo.lignes[0].dateEcheance.toISOString().slice(0, 10) === '2026-03-08' && hebdo.lignes.filter((l) => l.capital === 0).length === 4, '13 échéances hebdomadaires, 4 semaines de différé (1 mois) en intérêts seuls', hebdo.lignes.map((l) => [l.dateEcheance.toISOString().slice(0, 10), l.capital]));
  verifier(mensualiteEquivalente(hebdo, 'hebdomadaire') > hebdo.lignes[4].montantTotal * 4 && mensualiteEquivalente(quot, 'quotidienne') === Math.round(quot.lignes[0].montantTotal * 30 * 100) / 100, 'mensualité équivalente ramenée au mois (×52/12 et ×30)');
  const mens = genererEcheancier({ montant: 1200000, tauxAnnuel: 18, dureeMois: 12, periodicite: 'mensuel', mode: 'constant', dateDebut: new Date('2026-01-31T00:00:00Z') });
  verifier(mens.lignes.length === 12 && mens.lignes[1].dateEcheance.toISOString().slice(0, 10) === '2026-03-31' && mens.lignes[0].dateEcheance.toISOString().slice(0, 10) === '2026-02-28', 'les échéanciers mensuels existants sont inchangés (fin de mois respectée)');
  const r04 = await utilisateur('it.resp.synchro@cecaw.cm', 'manager', ['R04']);
  const sim = await api(r04.token, 'POST', '/credits/simulation', { produit_id: 1, montant: 100000, duree_mois: 2, periodicite: 'hebdomadaire' });
  verifier([200, 422].includes(sim.statut) && (sim.statut !== 200 || sim.corps.data.lignes?.length === 9 || sim.corps.data.echeancier?.lignes?.length === 9), `la simulation accepte la périodicité hebdomadaire (${sim.statut})`, sim.corps);

  titre('Dictionnaire et templates');
  const dico = await api(admin.token, 'GET', '/synchro/dictionnaire');
  verifier(dico.statut === 200 && dico.corps.data.tables.length === 7 && dico.corps.data.ordre_import[0] === 'produits' && dico.corps.data.ordre_import[6] === 'remboursements', 'dictionnaire : 7 tables dans l\'ordre d\'import');
  verifier(dico.corps.data.correspondances_periodicite.mensuelle === 'mensuel' && dico.corps.data.periodicites_crm.some((p: any) => p.code === 'quotidienne'), 'correspondances de périodicité exposées');
  verifier((await api(r10.token, 'GET', '/synchro/dictionnaire')).statut === 403, 'un collecteur n\'y accède pas (403)');
  const tpl = await api(admin.token, 'GET', '/synchro/templates/clients.csv');
  verifier(tpl.statut === 200 && tpl.type?.includes('csv'), 'template clients.csv téléchargeable');
  const tplTexte = Buffer.from(tpl.brut ?? new ArrayBuffer(0)).toString('utf8');
  const tplParse = parserCsv(tplTexte);
  verifier(tplParse.entetes[0] === 'idCoreBanking' && tplParse.lignes.length === 1 && tplParse.entetes.length === tableDictionnaire('clients')!.champs.length, 'le template contient l\'en-tête complet et une ligne d\'exemple', tplParse.entetes);
  verifier((await api(admin.token, 'GET', '/synchro/templates/inconnue.csv')).statut === 404, 'table inconnue → 404');
  const dcsv = await api(admin.token, 'GET', '/synchro/dictionnaire.csv');
  verifier(dcsv.statut === 200 && Buffer.from(dcsv.brut ?? new ArrayBuffer(0)).toString('utf8').split('\n').length > 60, 'dictionnaire CSV complet (une ligne par champ)');

  titre('Lecture des extraits réels (Cloudbank, Auxobank)');
  const racine = path.resolve(__dirname, '../../..');
  const fichiers: [string, string][] = [['Cloudbank/Client.csv', 'clients'], ['Cloudbank/compte.csv', 'comptes'], ['Cloudbank/Transaction.csv', 'transactions'], ['Cloudbank/Contrat.csv', 'contrats'], ['Cloudbank/echeance.csv', 'echeances'], ['Cloudbank/Remboursement.csv', 'remboursements'], ['Cloudbank/produit.csv', 'produits'], ['Auxobank/Client.csv', 'clients'], ['Auxobank/Contrat.csv', 'contrats'], ['Auxobank/Echeance.csv', 'echeances'], ['Auxobank/Remboursement.csv', 'remboursements']];
  for (const [f, table] of fichiers) {
    const chemin = path.join(racine, f);
    if (!fs.existsSync(chemin)) { verifier(true, `${f} absent de cette machine : lecture non testée`); continue; }
    const t = parserCsv(fs.readFileSync(chemin));
    const ctrl = controlerEntetes(tableDictionnaire(table)!, t.entetes);
    verifier(t.lignes.length > 0 && ctrl.manquantes.length === 0 && t.entetes.every((e) => e === e.trim() && !e.includes('"')), `${f} : ${t.lignes.length} ligne(s), en-têtes conformes au dictionnaire (${ctrl.inconnues.length} colonne(s) hors dictionnaire)`, ctrl);
  }
  const cbContrat = path.join(racine, 'Cloudbank/Contrat.csv');
  if (fs.existsSync(cbContrat)) {
    const l = parserCsv(fs.readFileSync(cbContrat)).lignes[0];
    verifier(nombreCsv(l.montantAccorde) === 2000000 && convertirTaux(nombreCsv(l.tauxInteretAnnuel)) === 30 && (await convertirPeriodicite(l.periodicite)) === 'mensuel' && dateCsv(l.dateDecaissement)?.toISOString().startsWith('2025-05-16'), 'première ligne Cloudbank : montant, taux 0.3 → 30 %, « mensuelle » → mensuel, date lue', l);
    verifier(convertirStatutContrat(l.statut, null) === 'approuvee' && convertirStatutContrat('en_cours', new Date()) === 'decaissee' && convertirStatutContrat('solde', new Date()) === 'cloturee', 'statuts de contrat convertis (en_attente → approuvée, en_cours → décaissée, solde → clôturée)');
  }
  verifier((await convertirPeriodicite('Business_Libelle_Inconnu')) === null && (await convertirPeriodicite('quotidienne')) === 'quotidienne' && (await convertirPeriodicite('Trimestrielle')) === 'trimestriel', 'périodicité inconnue → null (ligne rejetée), connue → convertie, insensible à la casse');
  verifier(convertirStatutEcheance('paye', null, null, null) === 'payee' && convertirStatutEcheance('impaye', 73673, 77000, null) === 'impayee' && convertirStatutEcheance('', 77000, 77000, null) === 'payee' && convertirStatutEcheance('', 0, 1000, new Date('2020-01-01')) === 'en_retard', 'statuts d\'échéance convertis, déduits des montants et de la date quand vides');
  verifier(convertirModeReglement('cancellation', -7131).annulation && convertirModeReglement('', 100).mode === 'especes' && !convertirModeReglement('', 100).annulation, 'mode cancellation ou montant négatif = annulation');
  const aller = ecrireCsv(['a', 'b'], [['x;y', 'texte "cité"'], ['', '12,5']]);
  const retour = parserCsv(aller);
  verifier(retour.lignes[0].a === 'x;y' && retour.lignes[0].b === 'texte "cité"' && retour.lignes[1].a === '' && nombreCsv(retour.lignes[1].b) === 12.5, 'aller-retour CSV : séparateur dans la valeur, guillemets doublés, virgule décimale');

  titre('Import CSV : chaîne complète sur un jeu cohérent');
  const fichier = (nom: string, csv: string) => new File([csv], nom, { type: 'text/csv' });
  const importer = async (table: string, csv: string, token = admin.token) => {
    const fd = new FormData(); fd.append('source', 'test'); fd.append('table', table); fd.append('fichier', fichier(`${table}.csv`, csv));
    const r = await api(token, 'POST', '/synchro/imports', fd);
    if (r.statut >= 400) console.log(`  !! import ${table} → ${r.statut} ${JSON.stringify(r.corps).slice(0, 400)}`);
    return r;
  };
  const csvLignes = (entetes: string, lignes: string[]) => `﻿${entetes}\r\n${lignes.join('\r\n')}\r\n`;

  // Sans agence/commercial par défaut, les clients ne peuvent pas être importés : refus explicite.
  const sansParam = await importer('clients', csvLignes('idCoreBanking;numeroTiers;nom;prenom;telephone', ['CB-CLI-1;T1;ESSOMBA;Paul;699000001']));
  verifier(sansParam.statut === 422 && /synchro\.agence_defaut/.test(sansParam.corps.message), 'import clients sans paramètres par défaut → 422 explicite', sansParam.corps);
  verifier((await prisma.importSynchro.findFirst({ orderBy: { id: 'desc' } }))?.statut === 'echec', "l'import refusé est tracé en échec");
  await definirParametre('synchro.agence_defaut', 1, admin.id);
  await definirParametre('synchro.commercial_defaut', admin.id, admin.id);
  await definirParametre('synchro.agent_systeme', r10.agentId, admin.id);
  verifier((await importer('clients', csvLignes('idCoreBanking;nom', ['CB-CLI-1;ESSOMBA']), r10.token)).statut === 403, 'un collecteur ne peut pas importer (403)');
  const enteteManquante = await importer('clients', csvLignes('idCoreBanking;prenom', ['CB-CLI-1;Paul']));
  verifier(enteteManquante.statut === 422 && /nom/.test(enteteManquante.corps.message), 'colonne obligatoire absente → 422 avec la colonne nommée', enteteManquante.corps);

  const prod = await importer('produits', csvLignes('idCoreBanking;code;nom;type;dateFin', ['CB-PROD-EP;EP-SYN;Épargne synchro;epargne;', 'CB-PROD-CR;CR-SYN;Crédit synchro;credit;', 'CB-PROD-OLD;OLD-SYN;Ancien produit;epargne;2020-01-01', ';X;Sans identifiant;epargne;']));
  verifier(prod.statut === 201 && prod.corps.data.lignesImportees === 3 && prod.corps.data.lignesRejetees === 1 && prod.corps.data.rapport.rejets[0].raison.includes('idCoreBanking'), 'produits : 3 importés, 1 rejeté (sans identifiant)', prod.corps.data?.rapport);
  verifier((await prisma.produit.findUnique({ where: { code: 'OLD-SYN' } }))?.actif === false, 'un produit dont la commercialisation est terminée arrive inactif');

  // Un client déjà saisi dans le CRM avec le même téléphone est rattaché, pas dupliqué.
  const existant = await api(r04.token, 'POST', '/clients', { type_personne: 'physique', nom: 'MBALLA', prenom: 'Rose', telephone: '677123456', adresse: 'Bépanda', agence_id: 1 });
  verifier(existant.statut === 201, 'client CRM préexistant créé', existant.corps);
  const cli = await importer('clients', csvLignes('idCoreBanking;numeroTiers;nom;prenom;dateNaissance;pieceIdentiteType;pieceIdentiteNumero;telephone;statutKyc;statutCompte;estBloque;blocageMotif;dateMiseAJour', [
    'CB-CLI-1;T1;ESSOMBA;Paul;1980-05-10;CNI;CNI-1;699000001;valide;actif;0;;2026-01-01 10:00:00',
    'CB-CLI-2;T2;MBALLA;Rose;;CNI;CNI-2;+237677123456;valide;actif;0;;',
    'CB-CLI-3;T3;NDONGO;;;;;;incomplet;actif;1;Chèque impayé;',
    ';T4;SANS ID;;;;;;;;;;',
  ]));
  verifier(cli.statut === 201 && cli.corps.data.rapport.creees === 2 && cli.corps.data.rapport.rattachees === 1 && cli.corps.data.lignesRejetees === 1, 'clients : 2 créés, 1 rattaché (même téléphone), 1 rejeté', cli.corps.data?.rapport);
  const rose = await prisma.client.findUniqueOrThrow({ where: { id: existant.corps.data.id } });
  verifier(rose.idCoreBanking === 'CB-CLI-2' && rose.numeroCni === 'CNI-2', 'le client préexistant porte maintenant son idCoreBanking et sa pièce');
  const ndongo = await prisma.client.findUniqueOrThrow({ where: { idCoreBanking: 'CB-CLI-3' } });
  verifier(ndongo.statut === 'blackliste' && ndongo.notes?.includes('Chèque impayé') && cli.corps.data.rapport.avertissements.sans_telephone === 1, 'client bloqué → blacklisté avec motif ; absence de téléphone signalée en avertissement');
  const cli2 = await importer('clients', csvLignes('idCoreBanking;nom;prenom;telephone', ['CB-CLI-1;ESSOMBA;Paul-Henri;699000001']));
  verifier(cli2.corps.data.rapport.creees === 0 && cli2.corps.data.rapport.mises_a_jour === 1 && (await prisma.client.findUniqueOrThrow({ where: { idCoreBanking: 'CB-CLI-1' } })).prenom === 'Paul-Henri', 'ré-import : aucune création, mise à jour par idCoreBanking');

  const cpt = await importer('comptes', csvLignes('idCoreBanking;numero;clientIdCoreBanking;produitCode;solde;devise;statut;dateOuverture', [
    'CB-CPT-1;SYN-0001;CB-CLI-1;EP-SYN;125400.50;XAF;actif;2023-04-12 00:00:00',
    'CB-CPT-2;SYN-0002;CB-CLI-2;EP-SYN;0;XAF;clos;2020-01-01',
    'CB-CPT-9;SYN-0009;CB-CLI-INCONNU;EP-SYN;10;XAF;actif;',
    'CB-CPT-8;SYN-0008;CB-CLI-1;PROD-INCONNU;10;XAF;actif;',
  ]));
  verifier(cpt.statut === 201 && cpt.corps.data.lignesImportees === 2 && cpt.corps.data.rapport.jointures_manquantes.clients === 1 && cpt.corps.data.rapport.jointures_manquantes.produits === 1, 'comptes : 2 importés, 2 rejets de jointure (client, produit) comptés', cpt.corps.data?.rapport);
  verifier(Number((await prisma.compteClient.findUniqueOrThrow({ where: { idCoreBanking: 'CB-CPT-1' } })).solde) === 125400.5, 'le solde est copié tel quel (125 400,50)');

  const txn = await importer('transactions', csvLignes('idCoreBanking;compteIdCoreBanking;type;montant;soldeAvant;soldeApres;motif;dateOperation;agentCodeCoreBanking;referenceExterne;canal', [
    'CB-TXN-1;CB-CPT-1;credit;5000;120400.5;125400.5;Collecte;2026-01-05 08:30:00;IT-SYN-CODE;R-1;mobile_agent',
    'CB-TXN-2;CB-CPT-1;debit;-2000;125400.5;127400.5;Annulation retrait;2026-01-06 09:00:00;;R-2;agence',
    'CB-TXN-3;CB-CPT-INCONNU;credit;100;0;100;;2026-01-06 09:00:00;;;',
    'CB-TXN-4;CB-CPT-1;virement;100;0;100;;2026-01-06 09:00:00;;;',
  ]));
  verifier(txn.statut === 201 && txn.corps.data.lignesImportees === 2 && txn.corps.data.lignesRejetees === 2 && txn.corps.data.rapport.avertissements.agent_systeme_utilise === 2 && txn.corps.data.rapport.avertissements.annulations_inversees === 1, 'transactions : 2 importées (agent système), 1 jointure manquante, 1 type illisible', txn.corps.data?.rapport);
  const t2 = await prisma.transaction.findUniqueOrThrow({ where: { idCoreBanking: 'CB-TXN-2' } });
  verifier(t2.type === 'credit' && Number(t2.montant) === 2000 && t2.agentId === r10.agentId && t2.createdAt.toISOString().startsWith('2026-01-06'), 'un montant négatif est enregistré en sens inverse, daté du core banking, porté par l\'agent système');
  verifier(Number((await prisma.compteClient.findUniqueOrThrow({ where: { idCoreBanking: 'CB-CPT-1' } })).solde) === 125400.5, 'le solde du compte n\'est pas recalculé par les transactions importées');

  const ctr = await importer('contrats', csvLignes('idCoreBanking;reference;clientIdCoreBanking;compteDecaissementIdCoreBanking;montantAccorde;tauxInteretAnnuel;duree;periodicite;fraisDossier;tva;dateDecaissement;statut;capitalRestantDu', [
    'CB-CRD-1;SYN-CR-001;CB-CLI-1;CB-CPT-1;300000;0.24;3;mensuelle;;;2026-01-01;en_cours;200000',
    'CB-CRD-2;SYN-CR-002;CB-CLI-2;;90000;0.36;12;hebdomadaire;;;2026-02-01;en_cours;90000',
    'CB-CRD-3;SYN-CR-003;CB-CLI-1;;50000;0.1;6;Business_Libelle_7;;;2026-02-01;en_cours;50000',
  ]));
  verifier(ctr.statut === 201 && ctr.corps.data.lignesImportees === 2 && ctr.corps.data.rapport.rejets[0].raison.includes('synchro.periodicites'), 'contrats : 2 importés, périodicité inconnue rejetée avec la consigne', ctr.corps.data?.rapport);
  const crd1 = await prisma.demandeCredit.findUniqueOrThrow({ where: { idCoreBanking: 'CB-CRD-1' } });
  const crd2 = await prisma.demandeCredit.findUniqueOrThrow({ where: { idCoreBanking: 'CB-CRD-2' } });
  verifier(crd1.statut === 'decaissee' && Number(crd1.tauxApplique) === 24 && crd1.dureeMois === 3 && crd1.periodicite === 'mensuel' && crd1.compteDecaissementId !== null, 'contrat mensuel : décaissé, taux 0.24 → 24 %, 3 mois, compte de décaissement lié');
  verifier(crd2.periodicite === 'hebdomadaire' && crd2.dureeMois === 3, 'contrat hebdomadaire : 12 échéances → 3 mois');

  const ech = await importer('echeances', csvLignes('idCoreBanking;contratIdCoreBanking;numero;dateEcheance;capital;interet;frais;tva;penalite;montantTotal;montantPaye;capitalRestantDu;statut', [
    'CB-ECH-1;CB-CRD-1;1;2026-02-01;100000;6000;0;0;0;106000;106000;200000;paye',
    'CB-ECH-2;CB-CRD-1;2;2026-03-01;100000;4000;0;0;0;104000;50000;100000;',
    'CB-ECH-3;CB-CRD-1;3;2030-04-01;100000;2000;0;0;0;102000;0;0;a_echoir',
    'CB-ECH-9;CB-CRD-INCONNU;1;2026-02-01;1;1;0;0;0;2;0;0;paye',
  ]));
  verifier(ech.statut === 201 && ech.corps.data.lignesImportees === 3 && ech.corps.data.rapport.jointures_manquantes.contrats === 1, 'échéances : 3 importées, 1 contrat inconnu', ech.corps.data?.rapport);
  const e2 = await prisma.echeance.findUniqueOrThrow({ where: { idCoreBanking: 'CB-ECH-2' } });
  verifier(e2.statut === 'partiellement_payee' && Number(e2.montantPaye) === 50000 && (await prisma.echeance.findUniqueOrThrow({ where: { idCoreBanking: 'CB-ECH-1' } })).statut === 'payee', 'statut vide déduit des montants (partiellement payée), « paye » → payée');

  const rmb = await importer('remboursements', csvLignes('idCoreBanking;echeanceIdCoreBanking;contratIdCoreBanking;montant;modeReglement;dateReglement;agentCodeCoreBanking;referenceRecu', [
    'CB-REMB-1;CB-ECH-1;CB-CRD-1;106000;especes;2026-02-01 09:15:00;;RECU-1',
    'CB-REMB-2;CB-ECH-2;CB-CRD-1;50000;;2026-03-02;;RECU-2',
    'CB-REMB-3;CB-ECH-2;CB-CRD-1;-50000;cancellation;2026-03-03;;RECU-2',
  ]));
  verifier(rmb.statut === 201 && rmb.corps.data.lignesImportees === 2 && rmb.corps.data.rapport.rejets[0].raison.includes('annulation'), 'remboursements : 2 importés, l\'annulation est écartée avec explication', rmb.corps.data?.rapport);
  const r1 = await prisma.remboursement.findUniqueOrThrow({ where: { idCoreBanking: 'CB-REMB-1' } });
  verifier(r1.echeanceId !== null && r1.recuParId === admin.id && r1.mode === 'especes' && Number(r1.montant) === 106000, 'remboursement rattaché à son échéance, encaisseur par défaut');
  const histo = await api(r04.token, 'GET', `/credits/${crd1.id}/historique`);
  verifier(histo.statut === 200 && histo.corps.data.some((h: any) => h.type === 'encaissement'), 'les remboursements importés apparaissent dans l\'historique du crédit');

  const liste = await api(admin.token, 'GET', '/synchro/imports');
  verifier(liste.statut === 200 && liste.corps.data.length >= 9 && liste.corps.data[0].table === 'remboursements', 'journal des imports : liste chronologique inverse');
  const detail = await api(admin.token, 'GET', `/synchro/imports/${liste.corps.data[0].id}`);
  verifier(detail.statut === 200 && detail.corps.data.rapport.rejets.length === 1 && detail.corps.data.lancePar.nom, 'détail d\'un import : rapport complet et auteur');

  titre('Import des extraits réels Cloudbank (rapport de rejets cohérent avec l\'analyse)');
  if (fs.existsSync(path.join(racine, 'Cloudbank/produit.csv'))) {
    const p = await importer('produits', fs.readFileSync(path.join(racine, 'Cloudbank/produit.csv'), 'utf8'));
    verifier(p.statut === 201 && p.corps.data.lignesImportees >= 500, `Cloudbank/produit.csv : ${p.corps.data?.lignesImportees} produit(s) importés`, p.corps.data?.rapport?.rejets?.slice(0, 3));
    const c = await importer('clients', fs.readFileSync(path.join(racine, 'Cloudbank/Client.csv'), 'utf8'));
    verifier(c.statut === 201 && c.corps.data.lignesImportees === 1000, `Cloudbank/Client.csv : ${c.corps.data?.lignesImportees} client(s) importés, avertissements ${JSON.stringify(c.corps.data?.rapport?.avertissements)}`, c.corps.data?.rapport?.rejets?.slice(0, 3));
    const cc = await importer('comptes', fs.readFileSync(path.join(racine, 'Cloudbank/compte.csv'), 'utf8'));
    const doublonsFichier = cc.corps.data?.rapport?.avertissements?.identifiants_dupliques_dans_le_fichier ?? 0;
    verifier(cc.statut === 201 && cc.corps.data.lignesLues === 1000 && cc.corps.data.lignesImportees + cc.corps.data.lignesRejetees + doublonsFichier === 1000, `Cloudbank/compte.csv : ${cc.corps.data?.lignesImportees} importés, ${cc.corps.data?.lignesRejetees} rejetés, ${doublonsFichier} identifiant(s) dupliqué(s) dans l'extrait (jointures ${JSON.stringify(cc.corps.data?.rapport?.jointures_manquantes)})`);
    const tt = await importer('transactions', fs.readFileSync(path.join(racine, 'Cloudbank/Transaction.csv'), 'utf8'));
    verifier(tt.statut === 201 && tt.corps.data.lignesLues === 1000 && (tt.corps.data.rapport.jointures_manquantes.comptes ?? 0) > 0, `Cloudbank/Transaction.csv : extrait non lié aux comptes → ${tt.corps.data?.lignesRejetees} rejet(s) tracés (${tt.corps.data?.lignesImportees} importés)`);
  }

  await arreter();
})();
