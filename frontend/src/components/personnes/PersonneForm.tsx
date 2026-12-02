'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { toast } from 'sonner';
import { ArrowLeft, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LocationPicker } from '@/components/ui/location-picker';
import { AttachmentsInput, type PieceJointe } from '@/components/ui/attachments-input';
import { SelectAgence, SelectMarche, SelectMetier, SelectSecteur, SelectUtilisateur } from '@/components/selecteurs';
import { produitService } from '@/services/produitService';
import { campagnesApi } from '@/services/metierService';
import { usePermissionsStore } from '@/stores/usePermissionsStore';
import { cn } from '@/lib/utils';
import { FORMES_JURIDIQUES, SECTEURS_ACTIVITE, STATUT_CLIENT, STATUT_PROSPECT, TRANCHES_CA, TRANCHES_REVENUS, VILLES_CAMEROUN } from '@/lib/personneLabels';
import type { GenrePersonne, SituationFamiliale, StatutClient, StatutProspect, TypePersonne } from '@/types/personne';

/**
 * Formulaire unique des personnes : un prospect et un client partagent la même fiche (identité, contact,
 * adresse, activité, famille, référent, position, pièces). Seul le bloc « suivi » diffère : statut de
 * prospection, produit d'intérêt et campagne pour un prospect ; agence, statut et rattachements
 * (marché, secteur, métier) pour un client. `versPayload` produit le corps attendu par l'API.
 */

export type ModePersonne = 'prospect' | 'client';

export type PersonneFormData = {
  typePersonne: TypePersonne;
  prenom: string; nom: string; genre: GenrePersonne;
  dateNaissance: string; lieuNaissance: string; nationalite: string; numeroCNI: string; nui: string;
  sigle: string; formeJuridique: string; rccm: string; capitalSocial: string;
  telephone: string; telephoneSecondaire: string; email: string;
  adresse: string; quartier: string; ville: string;
  profession: string; employeur: string; secteurActivite: string; revenuMensuel: string;
  /** Montant exact (FCFA) ; prime sur la tranche s'il est renseigné. */
  revenuMontant: string;
  situationFamiliale: SituationFamiliale; nombreEnfants: number;
  referentNom: string; referentTelephone: string; referentRelation: string;
  /** Référentiels d'intelligence terrain. */
  marcheId: string; secteurId: string; metierId: string;
  commercialId: string; notes: string;
  latitude: number | null; longitude: number | null;
  piecesJointes: PieceJointe[];
  // Client
  agenceId: string; statutClient: StatutClient;
  // Prospect
  statutProspect: StatutProspect; produitInteretId: string; campagneId: string;
};

export const PERSONNE_VIDE: PersonneFormData = {
  typePersonne: 'physique',
  prenom: '', nom: '', genre: '', dateNaissance: '', lieuNaissance: '', nationalite: 'Camerounaise', numeroCNI: '', nui: '',
  sigle: '', formeJuridique: '', rccm: '', capitalSocial: '',
  telephone: '', telephoneSecondaire: '', email: '',
  adresse: '', quartier: '', ville: '',
  profession: '', employeur: '', secteurActivite: '', revenuMensuel: '', revenuMontant: '',
  situationFamiliale: '', nombreEnfants: 0,
  referentNom: '', referentTelephone: '', referentRelation: '',
  marcheId: '', secteurId: '', metierId: '',
  commercialId: '', notes: '',
  latitude: null, longitude: null,
  piecesJointes: [],
  agenceId: '', statutClient: 'actif',
  statutProspect: 'nouveau', produitInteretId: '', campagneId: '',
};

/* eslint-disable @typescript-eslint/no-explicit-any -- fiches renvoyées par l'API, typées à l'usage */
/** Valeurs du formulaire à partir d'une fiche API (client ou prospect) : une seule conversion pour les quatre écrans. */
export function depuisFiche(p: any, mode: ModePersonne): Partial<PersonneFormData> {
  return {
    typePersonne: p.typePersonne ?? 'physique',
    prenom: p.prenom ?? '', nom: p.nom ?? '',
    genre: p.genre && p.genre !== 'VIDE' ? p.genre : '',
    // Le serveur renvoie un horodatage ISO ; un champ date n'affiche que AAAA-MM-JJ.
    dateNaissance: p.dateNaissance ? String(p.dateNaissance).slice(0, 10) : '',
    lieuNaissance: p.lieuNaissance ?? '', nationalite: p.nationalite ?? 'Camerounaise',
    numeroCNI: p.numeroCni ?? p.numeroCNI ?? '', nui: p.nui ?? '',
    sigle: p.sigle ?? '', formeJuridique: p.formeJuridique ?? '', rccm: p.rccm ?? '', capitalSocial: p.capitalSocial ?? '',
    telephone: p.telephone ?? '', telephoneSecondaire: p.telephoneSecondaire ?? '', email: p.email ?? '',
    adresse: p.adresse ?? '', quartier: p.quartier ?? '', ville: p.ville ?? '',
    profession: p.profession ?? '', employeur: p.employeur ?? '', secteurActivite: p.secteurActivite ?? '',
    revenuMensuel: p.revenuMensuel ?? '', revenuMontant: p.revenusMensuels != null && /^\d/.test(String(p.revenuMensuel ?? '')) ? String(Number(p.revenusMensuels)) : '',
    situationFamiliale: p.situationFamiliale && p.situationFamiliale !== 'VIDE' ? p.situationFamiliale : '',
    nombreEnfants: p.nombreEnfants ?? 0,
    referentNom: p.referentNom ?? '', referentTelephone: p.referentTelephone ?? '', referentRelation: p.referentRelation ?? '',
    marcheId: p.marcheId ? String(p.marcheId) : p.marche?.id ? String(p.marche.id) : '',
    secteurId: p.secteurId ? String(p.secteurId) : p.secteur?.id ? String(p.secteur.id) : '',
    metierId: p.metierId ? String(p.metierId) : p.metier?.id ? String(p.metier.id) : '',
    commercialId: p.commercialId ? String(p.commercialId) : p.commercial?.id ? String(p.commercial.id) : '',
    notes: p.notes ?? '',
    latitude: p.latitude != null ? Number(p.latitude) : null, longitude: p.longitude != null ? Number(p.longitude) : null,
    piecesJointes: [],
    agenceId: p.agenceId ? String(p.agenceId) : p.agence?.id ? String(p.agence.id) : '',
    statutClient: mode === 'client' && p.statut ? p.statut : 'actif',
    statutProspect: mode === 'prospect' && p.statut ? p.statut : 'nouveau',
    produitInteretId: p.produitInteretId ? String(p.produitInteretId) : '',
    campagneId: p.campagneId ? String(p.campagneId) : '',
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const nombreOuNull = (v: string) => (v ? Number(v) : null);

/** Corps `snake_case` attendu par `POST/PUT /clients`, `/prospects` et par la conversion (`PATCH /prospects/:id/statut`). */
export function versPayload(d: PersonneFormData, mode: ModePersonne, opts: { commercialId?: string | null; inclureStatut?: boolean } = {}): Record<string, unknown> {
  const commercialId = opts.commercialId ?? d.commercialId;
  const corps: Record<string, unknown> = {
    type_personne: d.typePersonne,
    nom: d.nom, prenom: d.prenom || undefined,
    genre: d.genre, date_naissance: d.dateNaissance || undefined,
    lieu_naissance: d.lieuNaissance || undefined, nationalite: d.nationalite || undefined,
    numero_cni: d.numeroCNI || undefined, nui: d.nui || undefined,
    forme_juridique: d.formeJuridique || undefined, sigle: d.sigle || undefined,
    rccm: d.rccm || undefined, capital_social: d.capitalSocial || undefined,
    telephone: d.telephone, telephone_secondaire: d.telephoneSecondaire || undefined,
    email: d.email || undefined,
    adresse: d.adresse || undefined, quartier: d.quartier || undefined, ville: d.ville || undefined,
    profession: d.profession || undefined, employeur: d.employeur || undefined,
    secteur_activite: d.secteurActivite || undefined,
    // Le montant exact prime : `revenusMensuels` est déduit côté serveur (parseMontant) ; la tranche reste lisible.
    revenu_mensuel: d.revenuMontant || d.revenuMensuel || undefined,
    situation_familiale: d.situationFamiliale, nombre_enfants: d.nombreEnfants,
    referent_nom: d.referentNom || undefined, referent_telephone: d.referentTelephone || undefined,
    referent_relation: d.referentRelation || undefined,
    marche_id: nombreOuNull(d.marcheId), secteur_id: nombreOuNull(d.secteurId), metier_id: nombreOuNull(d.metierId),
    commercial_id: commercialId ? Number(commercialId) : undefined,
    notes: d.notes || undefined,
    latitude: d.latitude ?? undefined, longitude: d.longitude ?? undefined,
  };
  if (mode === 'client') {
    corps.agence_id = d.agenceId ? Number(d.agenceId) : undefined;
    if (opts.inclureStatut !== false) corps.statut = d.statutClient;
  } else {
    if (opts.inclureStatut !== false) corps.statut = d.statutProspect;
    corps.produit_interet_id = nombreOuNull(d.produitInteretId);
    corps.campagne_id = nombreOuNull(d.campagneId);
  }
  return corps;
}

const schema = z.object({
  typePersonne: z.enum(['physique', 'morale']),
  nom: z.string().trim().min(1, 'Nom / raison sociale requis').max(100, 'Maximum 100 caractères'),
  prenom: z.string().trim().max(100, 'Maximum 100 caractères').optional(),
  telephone: z.string().trim().min(8, 'Numéro de téléphone invalide').max(30, 'Maximum 30 caractères'),
  telephoneSecondaire: z.string().trim().max(30).optional().or(z.literal('')),
  email: z.string().trim().email('Email invalide').optional().or(z.literal('')),
  numeroCNI: z.string().trim().max(50).optional(), nui: z.string().trim().max(50).optional(),
  sigle: z.string().trim().max(100).optional(), formeJuridique: z.string().trim().max(100).optional(),
  rccm: z.string().trim().max(50).optional(), capitalSocial: z.string().trim().max(50).optional(),
  lieuNaissance: z.string().trim().max(150).optional(), nationalite: z.string().trim().max(100).optional(),
  quartier: z.string().trim().max(100).optional(), ville: z.string().trim().max(100).optional(),
  profession: z.string().trim().max(150).optional(), employeur: z.string().trim().max(200).optional(),
  revenuMontant: z.string().trim().regex(/^\d*$/, 'Montant en chiffres uniquement').optional(),
  nombreEnfants: z.number().int().min(0, 'Doit être positif').max(30, 'Valeur trop élevée'),
  referentNom: z.string().trim().max(200).optional(), referentTelephone: z.string().trim().max(30).optional().or(z.literal('')), referentRelation: z.string().trim().max(100).optional(),
  agenceId: z.string(),
}).superRefine((data, ctx) => {
  if (data.typePersonne === 'physique' && !data.prenom?.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['prenom'], message: 'Prénom requis pour une personne physique' });
  if (data.typePersonne === 'morale' && !data.formeJuridique?.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['formeJuridique'], message: 'Forme juridique requise pour une personne morale' });
});

function Section({ title, accent, children, note }: { title: string; accent?: string; children: React.ReactNode; note?: string }) {
  return (
    <div className="rounded-xl border bg-white overflow-hidden">
      <div className={cn('px-4 py-3 border-b', accent ?? 'bg-muted/30')}>
        <h3 className="text-sm font-bold uppercase tracking-wider text-foreground/70">{title} {note && <span className="normal-case font-normal text-muted-foreground">({note})</span>}</h3>
      </div>
      <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">{children}</div>
    </div>
  );
}

function Field({ label, required, full, children, error }: { label: string; required?: boolean; full?: boolean; children: React.ReactNode; error?: string }) {
  return (
    <div className={cn('space-y-1.5', full && 'sm:col-span-2 lg:col-span-3')}>
      <Label className="text-[13px] font-medium">{label} {required && <span className="text-red-500">*</span>}</Label>
      {children}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}

const AUCUN = '__none__';
function SelectSimple({ value, onChange, options, placeholder = 'Choisir', vide = '—' }: { value: string; onChange: (v: string) => void; options: string[]; placeholder?: string; vide?: string }) {
  return (
    <Select value={value || AUCUN} onValueChange={(v) => onChange(v === AUCUN ? '' : v)}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent><SelectItem value={AUCUN}>{vide}</SelectItem>{options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
    </Select>
  );
}

interface Props {
  mode: ModePersonne;
  title: string;
  subtitle?: string;
  defaultValues?: Partial<PersonneFormData>;
  onSubmit: (data: PersonneFormData) => void | Promise<void>;
  isSubmitting?: boolean;
  /** Agent de terrain : le commercial est l'utilisateur lui-même, non modifiable. */
  lockedCommercialId?: string;
  /** Commercial déjà rattaché (édition) : reste proposé même s'il n'est plus dans la liste. */
  commercialActuel?: { id: number; prenom: string; nom: string } | null;
  /** Le statut n'est pas modifiable ici (prospect : il change par le pipeline ; conversion : il est imposé). */
  statutFige?: boolean;
}

export default function PersonneForm({ mode, title, subtitle, defaultValues, onSubmit, isSubmitting, lockedCommercialId, commercialActuel, statutFige }: Props) {
  const router = useRouter();
  const { agenceId: agenceUtilisateur, estGlobal, loaded } = usePermissionsStore();
  const [produits, setProduits] = React.useState<{ id: number; nom: string; actif: boolean }[]>([]);
  const [campagnes, setCampagnes] = React.useState<{ id: number; nom: string; statut: string }[]>([]);
  const [form, setForm] = React.useState<PersonneFormData>({ ...PERSONNE_VIDE, ...defaultValues });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const set = (patch: Partial<PersonneFormData>) => setForm((prev) => ({ ...prev, ...patch }));

  React.useEffect(() => {
    if (mode !== 'prospect') return;
    produitService.getProduits().then((r) => setProduits(r.data ?? [])).catch(() => {});
    // Seules les campagnes lancées ont pu toucher un contact ; sans droit `communication:VIEW`, le champ reste masqué.
    campagnesApi.lister().then((rows) => setCampagnes(rows.filter((c: { statut: string }) => c.statut === 'en_cours' || c.statut === 'terminee'))).catch(() => {});
  }, [mode]);

  // Hors niveau global, l'agence est celle de l'utilisateur : pas de choix à faire.
  React.useEffect(() => {
    if (mode === 'client' && loaded && !estGlobal && agenceUtilisateur && !form.agenceId) set({ agenceId: String(agenceUtilisateur) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, loaded, estGlobal, agenceUtilisateur]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const result = schema.safeParse(form);
    const fieldErrors: Record<string, string> = {};
    if (!result.success) result.error.issues.forEach((i) => { fieldErrors[String(i.path[0])] = i.message; });
    if (mode === 'client' && !form.agenceId) fieldErrors.agenceId = 'Agence requise';
    if (Object.keys(fieldErrors).length) { setErrors(fieldErrors); toast.error(Object.values(fieldErrors)[0]); return; }
    setErrors({});
    void onSubmit(form);
  };

  const physique = form.typePersonne === 'physique';
  const libelleEntite = mode === 'client' ? 'client' : 'prospect';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => router.back()}><ArrowLeft className="h-4 w-4" /></Button>
          <div>
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="text-sm text-muted-foreground mt-0.5">{subtitle ?? `Fiche KYC complète du ${libelleEntite}.`}</p>
          </div>
        </div>
        <div className="flex flex-col gap-2 w-full sm:w-auto sm:flex-row">
          <Button variant="outline" type="button" onClick={() => router.back()}>Annuler</Button>
          <Button variant="brand" type="submit" form="personne-form" disabled={isSubmitting} loading={isSubmitting}><Save className="mr-2 h-4 w-4" /> Enregistrer</Button>
        </div>
      </div>

      <form id="personne-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Section title="Type de personne" accent="bg-brand-50 border-brand-100">
          <Field label="Type" required full>
            <div className="flex rounded-lg border overflow-hidden w-fit">
              {(['physique', 'morale'] as const).map((t) => (
                <button key={t} type="button" onClick={() => set({ typePersonne: t })} className={cn('px-5 py-2 text-sm font-semibold transition-colors', form.typePersonne === t ? 'bg-brand-600 text-white' : 'bg-muted text-muted-foreground hover:bg-muted/80')}>
                  {t === 'physique' ? 'Personne physique' : 'Personne morale (entreprise)'}
                </button>
              ))}
            </div>
          </Field>
        </Section>

        {physique ? (
          <Section title="Identité" accent="bg-brand-50 border-brand-100">
            <Field label="Prénom" required error={errors.prenom}><Input value={form.prenom} onChange={(e) => set({ prenom: e.target.value })} placeholder="Jean" /></Field>
            <Field label="Nom" required error={errors.nom}><Input value={form.nom} onChange={(e) => set({ nom: e.target.value })} placeholder="MVONDO" /></Field>
            <Field label="Genre">
              <Select value={form.genre || AUCUN} onValueChange={(v) => set({ genre: v === AUCUN ? '' : (v as GenrePersonne) })}>
                <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent><SelectItem value={AUCUN}>—</SelectItem><SelectItem value="M">Masculin</SelectItem><SelectItem value="F">Féminin</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label="Date de naissance"><Input type="date" value={form.dateNaissance} onChange={(e) => set({ dateNaissance: e.target.value })} /></Field>
            <Field label="Lieu de naissance" error={errors.lieuNaissance}><Input value={form.lieuNaissance} onChange={(e) => set({ lieuNaissance: e.target.value })} placeholder="Douala" /></Field>
            <Field label="Nationalité" error={errors.nationalite}><Input value={form.nationalite} onChange={(e) => set({ nationalite: e.target.value })} /></Field>
            <Field label="N° CNI" error={errors.numeroCNI}><Input value={form.numeroCNI} onChange={(e) => set({ numeroCNI: e.target.value })} placeholder="123456789" /></Field>
            <Field label="NUI (N° d'Identifiant Unique)" error={errors.nui}><Input value={form.nui} onChange={(e) => set({ nui: e.target.value })} placeholder="Ex : P123456789012A" /></Field>
          </Section>
        ) : (
          <Section title="Identité de l'entreprise" accent="bg-brand-50 border-brand-100">
            <Field label="Raison sociale" required error={errors.nom}><Input value={form.nom} onChange={(e) => set({ nom: e.target.value })} placeholder="CECAW SARL" /></Field>
            <Field label="Sigle" error={errors.sigle}><Input value={form.sigle} onChange={(e) => set({ sigle: e.target.value })} /></Field>
            <Field label="Forme juridique" required error={errors.formeJuridique}><SelectSimple value={form.formeJuridique} onChange={(v) => set({ formeJuridique: v })} options={FORMES_JURIDIQUES} /></Field>
            <Field label="N° RCCM" error={errors.rccm}><Input value={form.rccm} onChange={(e) => set({ rccm: e.target.value })} placeholder="Ex : RC/DLA/2020/B/1234" /></Field>
            <Field label="NUI (N° d'Identifiant Unique)" error={errors.nui}><Input value={form.nui} onChange={(e) => set({ nui: e.target.value })} placeholder="Ex : M123456789012A" /></Field>
            <Field label="Date de création"><Input type="date" value={form.dateNaissance} onChange={(e) => set({ dateNaissance: e.target.value })} /></Field>
            <Field label="Capital social (FCFA)" error={errors.capitalSocial}><Input value={form.capitalSocial} onChange={(e) => set({ capitalSocial: e.target.value })} placeholder="Ex : 1 000 000" /></Field>
          </Section>
        )}

        <Section title="Contact" accent="bg-blue-50 border-blue-100">
          <Field label="Téléphone principal" required error={errors.telephone}><Input value={form.telephone} onChange={(e) => set({ telephone: e.target.value })} placeholder="6xx xxx xxx" /></Field>
          <Field label="Téléphone secondaire" error={errors.telephoneSecondaire}><Input value={form.telephoneSecondaire} onChange={(e) => set({ telephoneSecondaire: e.target.value })} placeholder="6xx xxx xxx" /></Field>
          <Field label="Email" error={errors.email}><Input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="exemple@mail.com" /></Field>
        </Section>

        <Section title="Adresse de résidence" accent="bg-emerald-50 border-emerald-100">
          <Field label="Adresse"><Input value={form.adresse} onChange={(e) => set({ adresse: e.target.value })} placeholder="Rue, numéro…" /></Field>
          <Field label="Quartier" error={errors.quartier}><Input value={form.quartier} onChange={(e) => set({ quartier: e.target.value })} placeholder="Bonanjo, Akwa…" /></Field>
          <Field label="Ville"><SelectSimple value={form.ville} onChange={(v) => set({ ville: v })} options={VILLES_CAMEROUN} /></Field>
        </Section>

        <Section title={physique ? 'Situation professionnelle' : "Activité de l'entreprise"} accent="bg-amber-50 border-amber-100">
          {physique && (
            <>
              <Field label="Profession" error={errors.profession}><Input value={form.profession} onChange={(e) => set({ profession: e.target.value })} placeholder="Commerçant, Agriculteur…" /></Field>
              <Field label="Employeur / Entreprise" error={errors.employeur}><Input value={form.employeur} onChange={(e) => set({ employeur: e.target.value })} /></Field>
            </>
          )}
          <Field label="Secteur d'activité (libre)"><SelectSimple value={form.secteurActivite} onChange={(v) => set({ secteurActivite: v })} options={SECTEURS_ACTIVITE} /></Field>
          <Field label={physique ? 'Revenu mensuel (tranche)' : "Chiffre d'affaires annuel (tranche)"}><SelectSimple value={form.revenuMensuel} onChange={(v) => set({ revenuMensuel: v })} options={physique ? TRANCHES_REVENUS : TRANCHES_CA} placeholder="Tranche" /></Field>
          <Field label={physique ? 'Revenu mensuel exact (FCFA)' : "Chiffre d'affaires exact (FCFA)"} error={errors.revenuMontant}><Input inputMode="numeric" value={form.revenuMontant} onChange={(e) => set({ revenuMontant: e.target.value.replace(/\D/g, '') })} placeholder="Ex : 150000" /></Field>
          {/* Référentiels terrain : le marché où la personne exerce, son secteur et son métier (Paramètres › Organisation). */}
          <Field label="Marché"><SelectMarche value={form.marcheId} onChange={(v) => set({ marcheId: v })} agenceId={form.agenceId || agenceUtilisateur} vide="Aucun marché" /></Field>
          <Field label="Secteur (référentiel)"><SelectSecteur value={form.secteurId} onChange={(v) => set({ secteurId: v, metierId: '' })} vide="Aucun secteur" /></Field>
          <Field label="Métier"><SelectMetier value={form.metierId} onChange={(v) => set({ metierId: v })} secteurId={form.secteurId} vide="Aucun métier" /></Field>
        </Section>

        {physique && (
          <Section title="Situation familiale" accent="bg-violet-50 border-violet-100">
            <Field label="Situation matrimoniale">
              <Select value={form.situationFamiliale || AUCUN} onValueChange={(v) => set({ situationFamiliale: v === AUCUN ? '' : (v as SituationFamiliale) })}>
                <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
                <SelectContent><SelectItem value={AUCUN}>—</SelectItem><SelectItem value="celibataire">Célibataire</SelectItem><SelectItem value="marie">Marié(e)</SelectItem><SelectItem value="divorce">Divorcé(e)</SelectItem><SelectItem value="veuf">Veuf / Veuve</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label="Nombre d'enfants" error={errors.nombreEnfants}><Input type="number" min="0" max="20" value={form.nombreEnfants} onChange={(e) => set({ nombreEnfants: parseInt(e.target.value) || 0 })} /></Field>
          </Section>
        )}

        <Section title={physique ? 'Personne de référence / Garant' : 'Représentant légal'} accent="bg-slate-50 border-slate-100">
          <Field label={physique ? 'Nom complet du référent' : 'Nom du représentant légal'} error={errors.referentNom}><Input value={form.referentNom} onChange={(e) => set({ referentNom: e.target.value })} placeholder="Prénom NOM" /></Field>
          <Field label="Téléphone" error={errors.referentTelephone}><Input value={form.referentTelephone} onChange={(e) => set({ referentTelephone: e.target.value })} placeholder="6xx xxx xxx" /></Field>
          <Field label={physique ? 'Relation' : 'Fonction'} error={errors.referentRelation}><Input value={form.referentRelation} onChange={(e) => set({ referentRelation: e.target.value })} placeholder={physique ? 'Époux/se, Parent…' : 'Gérant, Directeur Général…'} /></Field>
        </Section>

        <Section title={mode === 'client' ? 'Rattachement' : 'Suivi commercial'} accent="bg-brand-50 border-brand-100">
          {mode === 'client' && (
            <Field label="Agence" required error={errors.agenceId}>
              {estGlobal
                ? <SelectAgence value={form.agenceId} onChange={(v) => set({ agenceId: v, marcheId: '' })} vide="Choisir une agence" />
                : <div className="h-10 px-3 flex items-center rounded-lg border bg-muted text-sm text-muted-foreground">Votre agence</div>}
            </Field>
          )}
          {mode === 'prospect' && !statutFige && (
            <Field label="Statut">
              <Select value={form.statutProspect} onValueChange={(v) => set({ statutProspect: v as StatutProspect })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(STATUT_PROSPECT) as StatutProspect[]).filter((s) => s !== 'converti').map((s) => <SelectItem key={s} value={s}>{STATUT_PROSPECT[s].label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          {mode === 'client' && !statutFige && (
            <Field label="Statut">
              <Select value={form.statutClient} onValueChange={(v) => set({ statutClient: v as StatutClient })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(STATUT_CLIENT) as StatutClient[]).map((s) => <SelectItem key={s} value={s}>{STATUT_CLIENT[s].label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          {mode === 'prospect' && (
            <Field label="Produit d'intérêt">
              <Select value={form.produitInteretId || AUCUN} onValueChange={(v) => set({ produitInteretId: v === AUCUN ? '' : v })}>
                <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
                <SelectContent><SelectItem value={AUCUN}>Aucun</SelectItem>{produits.filter((p) => p.actif).map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.nom}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          {mode === 'prospect' && (campagnes.length > 0 || form.campagneId) && (
            <Field label="Campagne d'origine">
              <Select value={form.campagneId || AUCUN} onValueChange={(v) => set({ campagneId: v === AUCUN ? '' : v })}>
                <SelectTrigger><SelectValue placeholder="Aucune" /></SelectTrigger>
                <SelectContent><SelectItem value={AUCUN}>Aucune (contact spontané)</SelectItem>{campagnes.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.nom}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Commercial assigné">
            {lockedCommercialId
              ? <SelectUtilisateur value={lockedCommercialId} onChange={() => undefined} disabled vide={null} supplementaire={commercialActuel} roles={['agent', 'manager']} />
              : <SelectUtilisateur value={form.commercialId} onChange={(v) => set({ commercialId: v })} agenceId={mode === 'client' ? form.agenceId || undefined : undefined} roles={['agent', 'manager']} supplementaire={commercialActuel} vide="Non assigné" />}
          </Field>
          <Field label="Notes / Observations" full><Textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Historique des échanges, besoins, remarques…" rows={3} /></Field>
        </Section>

        <Section title="Localisation GPS" accent="bg-teal-50 border-teal-100" note="optionnel · d'autres lieux — activité, garanties — s'ajoutent depuis la fiche">
          <div className="sm:col-span-2 lg:col-span-3">
            <LocationPicker value={form.latitude != null && form.longitude != null ? { lat: form.latitude, lng: form.longitude } : null} onChange={(c) => set({ latitude: c?.lat ?? null, longitude: c?.lng ?? null })} />
          </div>
        </Section>

        <Section title="Pièces jointes" accent="bg-slate-50 border-slate-100" note="optionnel">
          <div className="sm:col-span-2 lg:col-span-3"><AttachmentsInput value={form.piecesJointes} onChange={(pj) => set({ piecesJointes: pj })} /></div>
        </Section>

        <div className="flex justify-end gap-2 pb-4">
          <Button variant="outline" type="button" onClick={() => router.back()}>Annuler</Button>
          <Button variant="brand" type="submit" disabled={isSubmitting} loading={isSubmitting}><Save className="mr-2 h-4 w-4" /> Enregistrer le {libelleEntite}</Button>
        </div>
      </form>
    </div>
  );
}

/** Toast d'erreur commun : refus de doublon exact (409 `DOUBLON_EXACT`) avec lien vers la fiche existante, sinon message serveur. */
export function signalerErreurPersonne(err: unknown, router: { push: (href: string) => void }, defaut: string) {
  const e = err as { response?: { data?: { code?: string; message?: string; data?: { candidats?: { entite: string; id: number; telephone: string; numeroCni?: string | null }[] } } } };
  if (e?.response?.data?.code === 'DOUBLON_EXACT') {
    const c = e.response.data.data?.candidats?.[0];
    toast.error(e.response.data.message ?? defaut, {
      duration: 12000,
      description: c ? `${c.entite === 'client' ? 'Client' : 'Prospect'} n°${c.id} · ${c.telephone}${c.numeroCni ? ` · CNI ${c.numeroCni}` : ''}` : undefined,
      action: c ? { label: 'Ouvrir la fiche', onClick: () => router.push(c.entite === 'client' ? `/dashboard/marketing/clients/${c.id}` : `/dashboard/marketing/prospects/${c.id}`) } : undefined,
    });
  } else toast.error(e?.response?.data?.message ?? defaut);
}
