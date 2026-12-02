import { getJson, setJson } from './storage';
import { sendPosition } from '../api/agents';
import { createTransaction } from '../api/comptes';
import { arriveeVisite, clotureVisite, demarrerTournee, photoVisite, terminerTournee } from '../api/tournees';
import { encaisser } from '../api/recouvrement';
import type { OperationTerrain, QueuedPosition, QueuedTransaction, QueuedTransactionRefusee } from '../types';

/**
 * Un agent de collecte travaille souvent hors couverture. Tout ce qui part vers
 * le serveur est donc mis en file en cas d'echec reseau, puis rejoue plus tard.
 * La file des positions est bornee : au-dela, les plus anciennes sont perimees.
 */
const MAX_POSITIONS = 500;

export async function queuePosition(item: QueuedPosition): Promise<void> {
  const queue = (await getJson<QueuedPosition[]>('queuePositions')) ?? [];
  queue.push(item);
  await setJson('queuePositions', queue.slice(-MAX_POSITIONS));
}

export async function queuedPositionCount(): Promise<number> {
  return ((await getJson<QueuedPosition[]>('queuePositions')) ?? []).length;
}

/**
 * Rejoue les positions en attente, de la plus ancienne a la plus recente.
 * On s'arrete au premier echec pour ne pas vider la file dans le vide.
 */
export async function flushPositions(agentId: number): Promise<number> {
  const queue = (await getJson<QueuedPosition[]>('queuePositions')) ?? [];
  if (queue.length === 0) return 0;

  let sent = 0;
  for (const item of queue) {
    try {
      await sendPosition(agentId, item.latitude, item.longitude, item.at);
      sent += 1;
    } catch (e) {
      // Une position refusée (agent inconnu, droit retiré) est périmée : on ne la rejoue pas.
      if (!estRefus(e)) break;
      sent += 1;
    }
  }

  await setJson('queuePositions', queue.slice(sent));
  return sent;
}

/** Une erreur 4xx (hors expiration de session, délai et limitation) est un refus métier ; le reste est un échec réseau ou serveur à rejouer. */
export const estRefus = (e: unknown): boolean => {
  const status = (e as { response?: { status?: number } })?.response?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && ![401, 408, 429].includes(status);
};

const messageRefus = (e: unknown): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Opération refusée par le serveur.';

export async function queueTransaction(item: QueuedTransaction): Promise<void> {
  const queue = (await getJson<QueuedTransaction[]>('queueTransactions')) ?? [];
  queue.push(item);
  await setJson('queueTransactions', queue);
}

export async function queuedTransactionCount(): Promise<number> {
  return ((await getJson<QueuedTransaction[]>('queueTransactions')) ?? []).length;
}

export async function transactionsRefusees(): Promise<QueuedTransactionRefusee[]> {
  return (await getJson<QueuedTransactionRefusee[]>('queueTransactionsRefusees')) ?? [];
}

export async function viderTransactionsRefusees(): Promise<void> {
  await setJson('queueTransactionsRefusees', []);
}

export interface BilanTransactions { envoyees: number; refusees: number; restantes: number }

/**
 * Rejoue les operations de collecte en attente. Contrairement aux positions,
 * une transaction perdue est un manque a gagner : on ne la retire de la file
 * qu'une fois acceptee par le serveur. Un refus du serveur (compte clos, solde
 * insuffisant, journee cloturee...) est mis de cote avec son motif pour que
 * l'agent le voie, sans bloquer les operations suivantes. Un echec reseau ou
 * serveur arrete le rejeu : l'ordre des operations compte pour les soldes.
 */
export async function flushTransactions(): Promise<BilanTransactions> {
  const queue = (await getJson<QueuedTransaction[]>('queueTransactions')) ?? [];
  const bilan: BilanTransactions = { envoyees: 0, refusees: 0, restantes: 0 };
  if (queue.length === 0) return bilan;

  const refusees = await transactionsRefusees();
  let i = 0;
  for (; i < queue.length; i++) {
    const item = queue[i];
    try {
      await createTransaction(item.compteId, {
        type: item.type,
        montant: item.montant,
        motif: item.motif,
        agent_id: item.agentId,
        client_uid: item.uid,
        effectue_le: item.uid ? item.at : undefined,
      });
      bilan.envoyees += 1;
    } catch (e) {
      if (!estRefus(e)) break;
      refusees.push({ ...item, message: messageRefus(e), statut: (e as { response?: { status?: number } }).response?.status ?? 0, refuseeLe: new Date().toISOString() });
      bilan.refusees += 1;
    }
  }

  const reste = queue.slice(i);
  bilan.restantes = reste.length;
  await setJson('queueTransactions', reste);
  if (bilan.refusees > 0) await setJson('queueTransactionsRefusees', refusees);
  return bilan;
}

// Operations de terrain (tournees) ---------------------------------------------------------------

/** Ajoute une operation de tournee a la file ; elles sont rejouees dans l'ordre de saisie. */
export async function queueTerrain(op: OperationTerrain): Promise<void> {
  const queue = (await getJson<OperationTerrain[]>('queueTerrain')) ?? [];
  queue.push(op);
  await setJson('queueTerrain', queue);
}

export async function queuedTerrainCount(): Promise<number> {
  return ((await getJson<OperationTerrain[]>('queueTerrain')) ?? []).length;
}

export async function executerOperation(op: OperationTerrain): Promise<{ conflit: boolean }> {
  switch (op.kind) {
    case 'demarrer': await demarrerTournee(op.tourneeId); return { conflit: false };
    case 'terminer': await terminerTournee(op.tourneeId); return { conflit: false };
    case 'arrivee': { const r = await arriveeVisite(op.visiteId, op.latitude, op.longitude, op.effectueLe); return { conflit: Boolean(r?.conflit) }; }
    case 'photo': await photoVisite(op.visiteId, op.uri, op.prisLe, op.latitude, op.longitude); return { conflit: false };
    case 'cloture': { const r = await clotureVisite(op.visiteId, op.corps); return { conflit: Boolean(r?.conflit) }; }
    case 'encaissement': await encaisser(op.dossierId, op.corps); return { conflit: false };
  }
}

export interface BilanSynchro { envoyees: number; conflits: number; refusees: number; restantes: number }

/**
 * Rejoue la file terrain. Arret au premier echec reseau (l'ordre compte : l'arrivee precede la cloture).
 * Un refus du serveur (visite annulee, droit retire...) retire l'operation, sinon elle bloquerait toute la
 * file a jamais ; le decompte `refusees` permet de l'afficher a l'agent. Un conflit est deja consigne cote
 * serveur pour arbitrage par le superviseur : l'operation est consideree comme livree.
 */
export async function flushTerrain(): Promise<BilanSynchro> {
  const queue = (await getJson<OperationTerrain[]>('queueTerrain')) ?? [];
  const bilan: BilanSynchro = { envoyees: 0, conflits: 0, refusees: 0, restantes: 0 };
  let i = 0;
  for (; i < queue.length; i++) {
    try {
      const r = await executerOperation(queue[i]);
      bilan.envoyees += 1;
      if (r.conflit) bilan.conflits += 1;
    } catch (e) {
      if (!estRefus(e)) break;
      bilan.refusees += 1;
    }
  }
  const reste = queue.slice(i);
  bilan.restantes = reste.length;
  await setJson('queueTerrain', reste);
  return bilan;
}
