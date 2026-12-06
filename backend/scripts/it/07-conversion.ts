import prisma from '../../src/lib/prisma';
import { api, arreter, demarrer, titre, utilisateur, verifier } from './helpers';
import { zoneDuPoint } from '../../src/lib/montants';

/**
 * Conversion prospect → client : une seule voie (PATCH /prospects/:id/statut), un seul client,
 * les pièces, dossiers KYC et interactions du prospect suivent le client, le statut ne se
 * contourne pas par PUT, et un prospect déjà converti ne redonne jamais un second client.
 */
(async () => {
  await demarrer();

  titre('Acteurs');
  const r05 = await utilisateur('it.conv.commercial@cecaw.cm', 'agent', ['R05']);
  const r04 = await utilisateur('it.conv.resp@cecaw.cm', 'manager', ['R04']);

  titre('Prospect avec pièces, dossier KYC et interaction');
  const pr = await api(r05.token, 'POST', '/prospects', {
    type_personne: 'physique', nom: 'Ekwalla', prenom: 'Berthe', telephone: '699000111', email: 'berthe@test.cm',
    adresse: 'Bépanda', quartier: 'Bépanda', ville: 'Douala', date_naissance: '1990-02-02', latitude: 4.07, longitude: 9.74, numero_cni: 'CNI-CONV-1',
  });
  verifier(pr.statut === 201, 'prospect créé', pr.corps);
  const prospectId = pr.corps.data.id as number;

  const pj = await prisma.pieceJointe.create({ data: { intitule: 'CNI recto', nomFichier: 'cni.jpg', typeMime: 'image/jpeg', taille: 10, url: '/uploads/cni.jpg', prospectId } });
  const kyc = await prisma.dossierKyc.create({ data: { reference: `KYC-IT-${prospectId}`, prospectId, creeParId: r05.id } });
  const inter = await prisma.interaction.create({ data: { prospectId, type: 'appel', resume: 'Premier contact', auteurId: r05.id } });

  titre('Le statut ne se contourne pas par PUT');
  const put = await api(r05.token, 'PUT', `/prospects/${prospectId}`, { statut: 'converti', ville: 'Douala 5' });
  const apresPut = await prisma.prospect.findUniqueOrThrow({ where: { id: prospectId }, select: { statut: true, ville: true } });
  verifier(put.statut === 200 && apresPut.statut === 'nouveau' && apresPut.ville === 'Douala 5', 'PUT modifie la fiche mais ignore le statut', apresPut);
  verifier((await prisma.client.count({ where: { prospectId } })) === 0, 'aucun client créé par le PUT');

  titre('Conversion avec données complétées');
  const conv = await api(r05.token, 'PATCH', `/prospects/${prospectId}/statut`, { statut: 'converti', agence_id: 1, profession: 'Commerçante', revenu_mensuel: '180 000' });
  verifier(conv.statut === 200 && conv.corps.data.client_cree?.id, 'conversion acceptée, client renvoyé', conv.corps);
  const clientId = conv.corps.data.client_cree.id as number;
  const clients = await prisma.client.findMany({ where: { prospectId } });
  verifier(clients.length === 1, 'un seul client pour ce prospect', clients.length);
  const client = clients[0];
  verifier(client.profession === 'Commerçante' && Number(client.revenusMensuels) === 180000, 'les données complétées à la conversion sont prises', { profession: client.profession, revenus: client.revenusMensuels });
  verifier(client.nom === 'Ekwalla' && client.telephone === '699000111' && client.numeroCni === 'CNI-CONV-1', 'les données du prospect sont reprises');
  verifier(client.commercialId === r05.id && client.agenceId === 1, 'commercial et agence renseignés', { commercialId: client.commercialId, agenceId: client.agenceId });
  const zoneAttendue = await zoneDuPoint(4.07, 9.74);
  verifier(client.zoneId === zoneAttendue, `zone calculée à la conversion (${zoneAttendue ?? 'aucune zone ne couvre le point'})`, client.zoneId);
  verifier((await prisma.prospect.findUniqueOrThrow({ where: { id: prospectId } })).statut === 'converti', 'prospect passé à converti');

  titre('Rattachement au client de ce qui appartenait au prospect');
  const pj2 = await prisma.pieceJointe.findUniqueOrThrow({ where: { id: pj.id } });
  const kyc2 = await prisma.dossierKyc.findUniqueOrThrow({ where: { id: kyc.id } });
  const inter2 = await prisma.interaction.findUniqueOrThrow({ where: { id: inter.id } });
  verifier(pj2.clientId === clientId && pj2.prospectId === null, 'pièce jointe rattachée au client', pj2);
  verifier(kyc2.clientId === clientId && kyc2.prospectId === null, 'dossier KYC rattaché au client', kyc2);
  verifier(inter2.clientId === clientId && inter2.prospectId === null, 'interaction rattachée au client', inter2);
  const fiche = await api(r05.token, 'GET', `/clients/${clientId}`);
  verifier(fiche.statut === 200 && fiche.corps.data.piecesJointes?.length === 1, 'la fiche client expose la pièce du prospect', fiche.corps?.data?.piecesJointes);

  titre('Pas de second client');
  verifier((await api(r05.token, 'PATCH', `/prospects/${prospectId}/statut`, { statut: 'converti' })).statut === 422, 'reconvertir un prospect converti est refusé (422)');
  const doublon = await api(r04.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Ekwalla', prenom: 'Berthe', telephone: '699000111', agence_id: 1, prospect_id: prospectId });
  verifier(doublon.statut === 409, 'créer un client avec un prospect_id déjà converti est refusé (409)', doublon.corps);
  verifier((await prisma.client.count({ where: { prospectId } })) === 1, 'toujours un seul client');

  titre('Doublons : blocage strict sur téléphone, pièce ou NUI ; avertissement sur ressemblance');
  const memeTel = await api(r04.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Autre', prenom: 'Personne', telephone: '+237699000111', agence_id: 1 });
  verifier(memeTel.statut === 409 && memeTel.corps.code === 'DOUBLON_EXACT' && memeTel.corps.data?.candidats?.[0]?.id === clientId, 'même téléphone (écrit autrement) : 409 DOUBLON_EXACT avec le client candidat', memeTel.corps);
  const memeCni = await api(r04.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Autre', prenom: 'Encore', telephone: '655000999', numero_cni: 'cni-conv-1', agence_id: 1 });
  verifier(memeCni.statut === 409 && memeCni.corps.data?.candidats?.[0]?.motifs?.includes('cni'), 'même numéro de pièce (casse différente) : 409', memeCni.corps);
  const prospectDoublon = await api(r05.token, 'POST', '/prospects', { type_personne: 'physique', nom: 'Ekwalla', prenom: 'Berthe', telephone: '699 00 01 11' });
  verifier(prospectDoublon.statut === 409, 'prospecter une personne déjà cliente (même téléphone) : 409', prospectDoublon.corps);
  const ressemblant = await api(r04.token, 'POST', '/clients', { type_personne: 'physique', nom: 'Ekwala', prenom: 'Berthe', telephone: '655000777', date_naissance: '1990-02-02', agence_id: 1 });
  verifier(ressemblant.statut === 201 && ressemblant.corps.data.doublons_potentiels?.some((d: { id: number; exact: boolean }) => d.id === clientId && !d.exact), 'nom proche + même date de naissance : créé, avec avertissement', ressemblant.corps?.data?.doublons_potentiels);
  const ressemblantId = ressemblant.corps.data.id as number;
  const recherche = await api(r05.token, 'GET', '/clients/doublons?nom=Ekwalla&prenom=Berthe&telephone=699000111');
  verifier(recherche.statut === 200 && recherche.corps.data.some((d: { id: number; exact: boolean }) => d.id === clientId && d.exact), 'la recherche à la volée renvoie le client exact', recherche.corps);

  titre('Fusion de doublons');
  const cpt = await api(r04.token, 'POST', `/clients/${ressemblantId}/comptes`, { produit_id: 4 });
  verifier(cpt.statut === 201, 'compte ouvert sur le doublon');
  // Cas rencontré en production : les deux fiches ont une appétence pour le même produit (contrainte client + produit).
  await prisma.appetenceProduit.createMany({ data: [{ clientId, produitId: 4, score: 70, detenu: false, eligible: true }, { clientId: ressemblantId, produitId: 4, score: 40, detenu: false, eligible: true }, { clientId: ressemblantId, produitId: 1, score: 55, detenu: false, eligible: true }] });
  verifier((await api(r05.token, 'POST', `/clients/${clientId}/fusionner`, { source_id: ressemblantId })).statut === 403, 'un commercial ne fusionne pas (droit crm:APPROVE absent)');
  const fusion = await api(r04.token, 'POST', `/clients/${clientId}/fusionner`, { source_id: ressemblantId });
  verifier(fusion.statut === 200, 'fusion par le responsable d\'agence', fusion.corps);
  const compteApres = await prisma.compteClient.findUniqueOrThrow({ where: { id: cpt.corps.data.id } });
  verifier(compteApres.clientId === clientId, 'le compte du doublon est re-pointé vers le client gardé');
  const trace = await prisma.client.findUniqueOrThrow({ where: { id: ressemblantId } });
  verifier(trace.fusionneDansId === clientId && trace.statut === 'inactif', 'le doublon devient une trace inactive qui désigne le client gardé', trace);
  const appetences = await prisma.appetenceProduit.findMany({ where: { clientId: { in: [clientId, ressemblantId] } }, orderBy: { produitId: 'asc' } });
  verifier(appetences.length === 2 && appetences.every((a) => a.clientId === clientId) && appetences.find((a) => a.produitId === 4)?.score === 70, 'appétences : celle du client gardé conservée pour le produit commun, l\'autre transférée, aucun conflit', appetences);
  verifier((await api(r04.token, 'GET', '/clients/doublons/rapport')).statut === 200, 'rapport des doublons accessible');

  titre('Tri des listes stable');
  const page1 = await api(r04.token, 'GET', '/clients?per_page=5&page=1');
  const page2 = await api(r04.token, 'GET', '/clients?per_page=5&page=2');
  const ids1 = (page1.corps.data as { id: number }[]).map((c) => c.id);
  const ids2 = (page2.corps.data as { id: number }[]).map((c) => c.id);
  verifier(ids1.every((id) => !ids2.includes(id)), 'aucun client présent sur deux pages consécutives', { ids1, ids2 });

  await arreter();
})().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
