'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { prospectService } from '@/services/prospectService';
import PersonneForm, { depuisFiche, signalerErreurPersonne, versPayload, type PersonneFormData } from '@/components/personnes/PersonneForm';
import { useAuth } from '@/hooks/useAuth';
import { envoyerPiecesJointes } from '@/lib/piecesJointes';

export default function ModifierProspectPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { isAgent, utilisateurId } = useAuth();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [defaultValues, setDefaultValues] = useState<Partial<PersonneFormData> | null>(null);
  const [commercialActuel, setCommercialActuel] = useState<{ id: number; prenom: string; nom: string } | null>(null);
  const [erreur, setErreur] = useState(false);

  useEffect(() => {
    prospectService.getProspect(id)
      .then((p) => { setDefaultValues(depuisFiche(p, 'prospect')); setCommercialActuel(p.commercial ?? null); })
      .catch(() => { toast.error('Prospect introuvable'); setErreur(true); });
  }, [id]);

  if (erreur) return <div className="flex flex-col items-center justify-center py-32 gap-4"><p className="text-muted-foreground">Prospect introuvable.</p><button className="text-sm underline text-brand-600" onClick={() => router.back()}>Retour</button></div>;
  if (!defaultValues) return <div className="py-32 text-center text-muted-foreground text-sm">Chargement…</div>;

  const handleSubmit = async (data: PersonneFormData) => {
    setIsSubmitting(true);
    try {
      // Le statut change par le pipeline de la fiche (PATCH /statut), pas par la modification de la fiche.
      await prospectService.update(id, versPayload(data, 'prospect', { inclureStatut: false }));
      const pj = await envoyerPiecesJointes(data.piecesJointes, (f, i) => prospectService.uploadPJ(id, f, i));
      if (pj.echecs.length) toast.warning(`${pj.echecs.length} pièce(s) non envoyée(s) : ${pj.echecs.join(', ')}`);
      toast.success('Prospect mis à jour');
      router.push(`/dashboard/marketing/prospects/${id}`);
    } catch (err) {
      signalerErreurPersonne(err, router, 'Erreur lors de la mise à jour');
      setIsSubmitting(false);
    }
  };

  return (
    <PersonneForm
      mode="prospect"
      title={`Modifier — ${defaultValues.prenom ?? ''} ${defaultValues.nom ?? ''}`.trim()}
      defaultValues={defaultValues}
      onSubmit={handleSubmit}
      isSubmitting={isSubmitting}
      lockedCommercialId={isAgent && utilisateurId ? utilisateurId : undefined}
      commercialActuel={commercialActuel}
      statutFige
    />
  );
}
