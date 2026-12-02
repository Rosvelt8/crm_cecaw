'use client';

import { Pictogramme } from '@/components/map/PinCarte';
import { ETATS_PAR_TYPE, TYPES, couleurPoint, definitionEtat, type TypePoint } from '@/lib/carte/marqueurs';

/**
 * Légende unique : pour chaque type affiché, le pictogramme et la couleur de chaque état possible.
 * Construite depuis le référentiel des marqueurs : ce qui est dessiné est exactement ce qui est expliqué.
 */
export default function LegendeCarte({ types, comptes, seuilActifMin, className = '' }: { types: TypePoint[]; comptes?: Record<string, number>; seuilActifMin?: number | null; className?: string }) {
  const visibles = TYPES.filter((t) => types.includes(t.id));
  if (visibles.length === 0) return null;
  return (
    <div className={`rounded-lg border bg-background/95 p-3 text-xs shadow-sm ${className}`}>
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {visibles.map((t) => {
          const etats = ETATS_PAR_TYPE[t.id];
          return (
            <div key={t.id} className="space-y-1">
              <div className="flex items-center gap-1.5 font-medium">
                <span className="grid h-5 w-5 place-items-center rounded-full border border-white shadow" style={{ background: t.couleur }}><Pictogramme icone={t.icone} size={11} strokeWidth={2.4} className="text-white" /></span>
                {t.label}
                {comptes && comptes[t.id] !== undefined && <span className="text-muted-foreground font-normal">· {comptes[t.id]}</span>}
              </div>
              {etats && (
                <ul className="ml-1 flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
                  {etats.map((e) => (
                    <li key={e} className="flex items-center gap-1">
                      <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: couleurPoint(t.id, e) }} />
                      {definitionEtat(e).label}
                      {t.id === 'agents' && e === 'en_ligne' && seuilActifMin ? ` (< ${seuilActifMin} min)` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
