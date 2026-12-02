/**
 * Lecture et écriture de CSV « à la française » : séparateur `;` (ou `,` détecté sur l'en-tête),
 * guillemets doublés, BOM UTF-8, fins de ligne `\r\n`. C'est le format des extraits Cloudbank et
 * Auxobank remis par la DSI de CECAW.
 */

export interface TableCsv { entetes: string[]; lignes: Record<string, string>[]; separateur: string }

function decouperLigne(ligne: string, sep: string): string[] {
  const cellules: string[] = [];
  let courante = '';
  let entreGuillemets = false;
  for (let i = 0; i < ligne.length; i++) {
    const c = ligne[i];
    if (entreGuillemets) {
      if (c === '"') {
        if (ligne[i + 1] === '"') { courante += '"'; i++; } else entreGuillemets = false;
      } else courante += c;
    } else if (c === '"') entreGuillemets = true;
    else if (c === sep) { cellules.push(courante); courante = ''; }
    else courante += c;
  }
  cellules.push(courante);
  return cellules.map((x) => x.trim());
}

/** Découpe en lignes physiques en respectant les retours à la ligne entre guillemets. */
function decouperLignes(texte: string): string[] {
  const lignes: string[] = [];
  let courante = '';
  let entreGuillemets = false;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (c === '"') entreGuillemets = !entreGuillemets;
    if (!entreGuillemets && (c === '\n' || c === '\r')) {
      if (c === '\r' && texte[i + 1] === '\n') i++;
      lignes.push(courante); courante = '';
    } else courante += c;
  }
  if (courante.length > 0) lignes.push(courante);
  return lignes.filter((l) => l.trim().length > 0);
}

export function detecterSeparateur(entete: string): string {
  const points = (entete.match(/;/g) ?? []).length;
  const virgules = (entete.match(/,/g) ?? []).length;
  const tab = (entete.match(/\t/g) ?? []).length;
  if (tab > points && tab > virgules) return '\t';
  return virgules > points ? ',' : ';';
}

export function parserCsv(brut: string | Buffer): TableCsv {
  const texte = (Buffer.isBuffer(brut) ? brut.toString('utf8') : brut).replace(/^﻿/, '');
  const lignes = decouperLignes(texte);
  if (lignes.length === 0) return { entetes: [], lignes: [], separateur: ';' };
  const separateur = detecterSeparateur(lignes[0]);
  const entetes = decouperLigne(lignes[0], separateur).map((e) => e.replace(/^"|"$/g, '').trim());
  const sortie: Record<string, string>[] = [];
  for (const l of lignes.slice(1)) {
    const cellules = decouperLigne(l, separateur);
    const ligne: Record<string, string> = {};
    entetes.forEach((e, i) => { ligne[e] = cellules[i] ?? ''; });
    sortie.push(ligne);
  }
  return { entetes, lignes: sortie, separateur };
}

const echapper = (v: unknown): string => {
  const t = v === null || v === undefined ? '' : String(v);
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** Sérialise en CSV `;` avec BOM, lisible directement dans Excel. */
export function ecrireCsv(entetes: string[], lignes: unknown[][]): string {
  return '﻿' + [entetes.map(echapper).join(';'), ...lignes.map((l) => l.map(echapper).join(';'))].join('\r\n') + '\r\n';
}

/** Nombre au format core banking (`2000000.0`, `1 250,50`, vide) → number ou null. */
export function nombreCsv(v: string | undefined | null): number | null {
  if (v === undefined || v === null) return null;
  const t = v.replace(/\s/g, '').replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Date `AAAA-MM-JJ` ou `AAAA-MM-JJ HH:MM:SS` → Date UTC, ou null. */
export function dateCsv(v: string | undefined | null): Date | null {
  if (!v) return null;
  const t = v.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(t);
  if (!m) { const d = new Date(t); return Number.isNaN(d.getTime()) ? null : d; }
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)));
}

/** Booléen `0/1`, `true/false`, `oui/non`. */
export function booleenCsv(v: string | undefined | null): boolean | null {
  if (v === undefined || v === null || v.trim() === '') return null;
  return ['1', 'true', 'oui', 'vrai', 'yes'].includes(v.trim().toLowerCase());
}
