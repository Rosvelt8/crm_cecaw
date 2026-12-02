import type { PieceJointe } from '@/components/ui/attachments-input';

/**
 * Envoie une à une les pièces choisies dans un formulaire. Un échec n'annule pas
 * la fiche déjà enregistrée : les pièces en erreur sont renvoyées pour être signalées.
 */
export async function envoyerPiecesJointes(
  pieces: PieceJointe[],
  upload: (file: File, intitule?: string) => Promise<unknown>,
): Promise<{ envoyees: number; echecs: string[] }> {
  const resultat = { envoyees: 0, echecs: [] as string[] };
  for (const pj of pieces) {
    if (!pj.file) continue;
    try {
      await upload(pj.file, pj.intitule);
      resultat.envoyees += 1;
    } catch {
      resultat.echecs.push(pj.intitule || pj.nom);
    }
  }
  return resultat;
}
