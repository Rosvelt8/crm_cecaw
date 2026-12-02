'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { prospectService } from '@/services/prospectService';
import PersonneForm, { signalerErreurPersonne, versPayload, type PersonneFormData } from '@/components/personnes/PersonneForm';
import { useAuth } from '@/hooks/useAuth';
import { envoyerPiecesJointes } from '@/lib/piecesJointes';

export default function NouveauProspectPage() {
  const router = useRouter();
  const { isAgent, utilisateurId } = useAuth();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const lockedCommercialId = isAgent && utilisateurId ? utilisateurId : undefined;

  const handleSubmit = async (data: PersonneFormData) => {
    setIsSubmitting(true);
    try {
      const prospect = await prospectService.create(versPayload(data, 'prospect', { commercialId: lockedCommercialId }));
      const pj = await envoyerPiecesJointes(data.piecesJointes, (f, i) => prospectService.uploadPJ(prospect.id, f, i));
      if (pj.echecs.length) toast.warning(`Prospect créé, mais ${pj.echecs.length} pièce(s) non envoyée(s) : ${pj.echecs.join(', ')}`);
      toast.success(`Prospect ${data.prenom} ${data.nom} créé`);
      router.push(`/dashboard/marketing/prospects/${prospect.id}`);
    } catch (err) {
      signalerErreurPersonne(err, router, 'Erreur lors de la création');
      setIsSubmitting(false);
    }
  };

  return (
    <PersonneForm
      mode="prospect"
      title="Nouveau prospect"
      onSubmit={handleSubmit}
      isSubmitting={isSubmitting}
      defaultValues={lockedCommercialId ? { commercialId: lockedCommercialId } : undefined}
      lockedCommercialId={lockedCommercialId}
    />
  );
}
