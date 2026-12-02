'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { clientService } from '@/services/clientService';
import { prospectService } from '@/services/prospectService';
import PersonneForm, { depuisFiche, signalerErreurPersonne, versPayload, type PersonneFormData } from '@/components/personnes/PersonneForm';
import { useAuth } from '@/hooks/useAuth';
import { envoyerPiecesJointes } from '@/lib/piecesJointes';

/** Création d'un client, ou conversion d'un prospect (`?prospectId=`) : le serveur crée alors le client et y rattache pièces, KYC et interactions. */
function NouveauClientContent() {
  const router = useRouter();
  const prospectId = useSearchParams().get('prospectId');
  const { isAgent, utilisateurId } = useAuth();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [defaultValues, setDefaultValues] = useState<Partial<PersonneFormData> | null>(prospectId ? null : {});

  useEffect(() => {
    if (!prospectId) return;
    prospectService.getProspect(prospectId)
      .then((p) => setDefaultValues({ ...depuisFiche(p, 'client'), statutClient: 'actif' }))
      .catch(() => { toast.error('Impossible de charger le prospect'); setDefaultValues({}); });
  }, [prospectId]);

  if (!defaultValues) return <div className="py-32 text-center text-muted-foreground text-sm">Chargement…</div>;
  const lockedCommercialId = isAgent && utilisateurId ? utilisateurId : undefined;

  const handleSubmit = async (data: PersonneFormData) => {
    setIsSubmitting(true);
    try {
      const donnees = versPayload(data, 'client', { commercialId: lockedCommercialId });
      const client = prospectId
        ? (await prospectService.updateStatut(Number(prospectId), 'converti', donnees)).client_cree
        : await clientService.create(donnees);
      const pj = await envoyerPiecesJointes(data.piecesJointes, (f, i) => clientService.uploadPJ(client.id, f, i));
      if (pj.echecs.length) toast.warning(`Client créé, mais ${pj.echecs.length} pièce(s) non envoyée(s) : ${pj.echecs.join(', ')}`);
      if (client.doublons_potentiels?.length) toast.warning(`Attention : ${client.doublons_potentiels.length} fiche(s) ressemblante(s) (même nom et date de naissance). Vérifiez dans Clients › Doublons.`, { duration: 10000 });
      toast.success(`Client ${data.prenom} ${data.nom} créé`);
      router.push(`/dashboard/marketing/clients/${client.id}`);
    } catch (err) {
      signalerErreurPersonne(err, router, 'Erreur lors de la création');
      setIsSubmitting(false);
    }
  };

  return (
    <PersonneForm
      mode="client"
      title={prospectId ? 'Convertir en client' : 'Nouveau client'}
      subtitle={prospectId ? 'Données pré-remplies depuis la fiche prospect. Vérifiez et complétez.' : undefined}
      defaultValues={lockedCommercialId ? { ...defaultValues, commercialId: lockedCommercialId } : defaultValues}
      onSubmit={handleSubmit}
      isSubmitting={isSubmitting}
      lockedCommercialId={lockedCommercialId}
      statutFige={!!prospectId}
    />
  );
}

export default function NouveauClientPage() {
  return <Suspense fallback={null}><NouveauClientContent /></Suspense>;
}
