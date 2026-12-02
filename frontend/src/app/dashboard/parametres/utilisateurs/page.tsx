'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { useCan } from '@/hooks/useCan';
import { usePagination } from '@/hooks/usePagination';
import { TablePagination } from '@/components/ui/table-pagination';
import { userService } from '@/services/userService';
import { agenceService } from '@/services/agenceService';
import { equipeService } from '@/services/equipeService';
import { adminService, type RoleRef } from '@/services/adminService';
import type { User, BackendRole } from '@/types/user';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Pencil, Trash2, X, Check, Search, KeyRound, ShieldCheck, Eye, Key } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

/** Aucun rôle RBAC affecté : les permissions retombent alors sur le rôle historique ci-dessous. */
const SANS_ROLE_RBAC = '__sans_role__';

// Rôle historique (repli de permissions, obligatoire à la création) : distinct des rôles RBAC réels
// (R01-R17, gérés dans Paramètres > Rôles et droits). Voir backend/src/lib/rbac.ts `droitsEffectifs`.
const ROLE_LABELS: Record<BackendRole, string> = {
  admin: 'Administrateur', manager: 'Manager', backoffice: "Chef d'équipe", agent: 'Agent terrain',
};
const ROLE_COLORS: Record<BackendRole, string> = {
  admin: 'bg-red-100 text-red-700', manager: 'bg-violet-100 text-violet-700',
  backoffice: 'bg-blue-100 text-blue-700', agent: 'bg-emerald-100 text-emerald-700',
};

type Form = { nom: string; prenom: string; email: string; role: BackendRole; roles: string[]; fonction: string; agenceId: string; equipeId: string; actif: boolean };
const EMPTY: Form = { nom: '', prenom: '', email: '', role: 'agent', roles: [], fonction: '', agenceId: '', equipeId: '', actif: true };

const userSchema = z.object({
  nom: z.string().trim().min(1, 'Nom requis').max(100, 'Maximum 100 caractères'),
  prenom: z.string().trim().min(1, 'Prénom requis').max(100, 'Maximum 100 caractères'),
  email: z.string().trim().email('Email invalide').max(255, 'Maximum 255 caractères'),
  fonction: z.string().trim().max(150, 'Maximum 150 caractères').optional(),
  agenceId: z.string().trim().min(1, 'Agence requise'),
});

function validateForm(form: Form): Record<string, string> | null {
  const result = userSchema.safeParse(form);
  if (result.success) return null;
  const errors: Record<string, string> = {};
  result.error.issues.forEach((issue) => { errors[String(issue.path[0])] = issue.message; });
  return errors;
}

function initials(p: string, n: string) { return `${p?.[0] ?? ''}${n?.[0] ?? ''}`.toUpperCase() || '?'; }
function roleSlug(u: User): BackendRole { return (u.roleString ?? u.role?.slug ?? 'agent') as BackendRole; }

/**
 * Rôles réels d'un utilisateur : les rôles RBAC affectés (R01-R17) s'ils existent, sinon le rôle
 * historique employé en repli (voir backend/src/lib/rbac.ts `droitsEffectifs`).
 */
function RolesUtilisateur({ u }: { u: User }) {
  const rbac = u.rolesRbac ?? [];
  if (rbac.length > 0) {
    return (
      <div className="flex flex-wrap gap-1">
        {rbac.map((r) => <Badge key={r.code} variant="info" title={r.code}>{r.nom}</Badge>)}
      </div>
    );
  }
  const slug = roleSlug(u);
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold', ROLE_COLORS[slug] ?? 'bg-muted text-muted-foreground')} title="Aucun rôle RBAC précis : permissions au repli du rôle historique">
      {ROLE_LABELS[slug] ?? slug} <span className="font-normal opacity-70">(repli)</span>
    </span>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button type="button" onClick={onChange}
      className={cn('h-5 w-9 rounded-full relative transition-colors', checked ? 'bg-brand-600' : 'bg-muted')}>
      <div className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-4' : 'translate-x-0.5')} />
    </button>
  );
}

export default function UtilisateursPage() {
  const router = useRouter();
  const { can } = useCan();
  // backend/src/modules/utilisateurs/utilisateurs.routes.ts : create/delete → socle:CREATE ;
  // update/toggle/mot de passe → socle:UPDATE ; réinitialisation admin → socle:EXECUTE.
  const canCreerUtilisateur = can('socle:CREATE');
  const canModifierUtilisateur = can('socle:UPDATE');
  const canResetUserPassword = can('socle:EXECUTE');
  const [utilisateurs, setUtilisateurs] = useState<User[]>([]);
  const [agences, setAgences] = useState<any[]>([]);
  const [equipes, setEquipes] = useState<any[]>([]);
  const [rolesRbac, setRolesRbac] = useState<RoleRef[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch]               = useState('');
  const [filterRole, setFilterRole]       = useState('all');
  const [filterAgence, setFilterAgence]   = useState('all');

  const [drawer, setDrawer]       = useState<User | null>(null);
  const [editMode, setEditMode]   = useState(false);
  const [form, setForm]           = useState<Form>(EMPTY);
  const [modal, setModal]         = useState<'create' | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [saving, setSaving]       = useState(false);
  const [pwdModal, setPwdModal]   = useState<User | null>(null);
  const [errors, setErrors]       = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [usrRows, agRes, eqRes, roles] = await Promise.all([
        userService.getAllUsers(),
        agenceService.getAgences({ per_page: 100 }),
        equipeService.getEquipes({ per_page: 100 }),
        adminService.roles().catch(() => [] as RoleRef[]),
      ]);
      setUtilisateurs(usrRows);
      setAgences(agRes.data ?? []);
      setEquipes(eqRes.data ?? []);
      setRolesRbac(roles.filter((r) => r.actif).sort((a, b) => a.code.localeCompare(b.code)));
    } catch {
      toast.error('Erreur lors du chargement');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const filtered = useMemo(() =>
    utilisateurs.filter((u) => {
      const q = search.toLowerCase();
      const codes = u.rolesRbac?.map((r) => r.code) ?? [];
      const matchRole = filterRole === 'all' || (filterRole === SANS_ROLE_RBAC ? codes.length === 0 : codes.includes(filterRole));
      return (!q || `${u.prenom} ${u.nom} ${u.email} ${u.fonction ?? ''}`.toLowerCase().includes(q))
        && matchRole
        && (filterAgence === 'all' || String(u.agence_id ?? u.agence?.id ?? '') === filterAgence);
    }),
    [utilisateurs, search, filterRole, filterAgence]
  );

  const { paginated, ...pagination } = usePagination(filtered, 10);

  const equipesForAgence = (agenceId: string) =>
    agenceId ? equipes.filter((e) => String(e.agence_id ?? e.agence?.id ?? '') === agenceId) : equipes;

  const getAgenceNom = (u: User) => u.agence?.nom ?? '—';
  const getEquipeNom = (u: User) => u.equipe?.nom ?? '';

  const openDrawer = (u: User) => {
    setDrawer(u);
    setEditMode(false);
    setErrors({});
    setForm({
      nom: u.nom, prenom: u.prenom, email: u.email, role: roleSlug(u), roles: [],
      fonction: u.fonction ?? '', actif: u.actif ?? true,
      agenceId: String(u.agence_id ?? u.agence?.id ?? ''),
      equipeId: String(u.equipe_id ?? u.equipe?.id ?? ''),
    });
  };
  const closeDrawer = () => { setDrawer(null); setEditMode(false); };

  const openCreate = () => { setForm(EMPTY); setErrors({}); setModal('create'); };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const fieldErrors = validateForm(form);
    if (fieldErrors) { setErrors(fieldErrors); toast.error(Object.values(fieldErrors)[0]); return; }
    if (form.roles.length === 0) { setErrors({ roles: 'Choisissez au moins un rôle' }); toast.error('Choisissez au moins un rôle'); return; }
    setErrors({});
    setSaving(true);
    try {
      await userService.create({
        nom: form.nom, prenom: form.prenom, email: form.email,
        roles: form.roles, fonction: form.fonction || undefined,
        agence_id: Number(form.agenceId) || 0,
        equipe_id: form.equipeId ? Number(form.equipeId) : undefined,
        actif: form.actif,
      });
      toast.success(`Utilisateur ${form.prenom} ${form.nom} créé`);
      setModal(null);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? 'Erreur lors de la création');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawer) return;
    const fieldErrors = validateForm(form);
    if (fieldErrors) { setErrors(fieldErrors); toast.error(Object.values(fieldErrors)[0]); return; }
    setErrors({});
    setSaving(true);
    try {
      const updated = await userService.update(drawer.id, {
        id: drawer.id,
        nom: form.nom, prenom: form.prenom, email: form.email,
        role: form.role, fonction: form.fonction || undefined,
        agence_id: Number(form.agenceId) || undefined,
        equipe_id: form.equipeId ? Number(form.equipeId) : undefined,
        actif: form.actif,
      });
      toast.success('Utilisateur mis à jour');
      setDrawer(updated);
      setEditMode(false);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? 'Erreur lors de la mise à jour');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await userService.remove(id);
      toast.success('Utilisateur supprimé');
      setConfirmId(null);
      if (drawer?.id === id) closeDrawer();
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? 'Erreur lors de la suppression');
    }
  };

  const toggleActif = async (u: User) => {
    try {
      await userService.toggle(u.id);
      toast.success(`Accès ${u.actif ? 'suspendu' : 'réactivé'}`);
      if (drawer?.id === u.id) setDrawer({ ...drawer, actif: !u.actif });
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? 'Erreur');
    }
  };

  const handleResetPwd = async (u: User) => {
    try {
      await userService.resetPassword(u.id);
      toast.success(`Mot de passe de ${u.prenom} ${u.nom} réinitialisé`);
      setPwdModal(null);
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? 'Erreur lors de la réinitialisation');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Utilisateurs</h1>
          <p className="text-sm text-muted-foreground">{utilisateurs.length} comptes enregistrés</p>
        </div>
        {canCreerUtilisateur && (
          <Button variant="brand" size="sm" onClick={openCreate} className="w-full sm:w-auto">
            <Plus className="mr-2 h-4 w-4" /> Nouvel utilisateur
          </Button>
        )}
      </div>

      {/* Filtres */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:flex-wrap">
        <div className="relative flex-1 w-full sm:min-w-[200px] sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Nom, email, fonction…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={filterAgence} onValueChange={setFilterAgence}>
          <SelectTrigger className="w-full sm:w-44"><SelectValue placeholder="Toutes les agences" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les agences</SelectItem>
            {agences.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.nom}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filterRole} onValueChange={setFilterRole}>
          <SelectTrigger className="w-full sm:w-56"><SelectValue placeholder="Tous les rôles" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les rôles</SelectItem>
            {rolesRbac.map((r) => (
              <SelectItem key={r.code} value={r.code}>{r.nom}</SelectItem>
            ))}
            <SelectItem value={SANS_ROLE_RBAC}>Sans rôle précis (repli historique)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading && <div className="py-16 text-center text-sm text-muted-foreground">Chargement…</div>}

      {/* Tableau */}
      {!loading && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40">
                  {['Utilisateur', 'Email', 'Rôle', 'Fonction', 'Agence / Équipe', 'Statut', 'Actions'].map((h) => (
                    <th key={h} className={cn('px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider',
                      h === 'Actions' ? 'text-right' : 'text-left')}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paginated.map((u) => {
                  return (
                    <tr key={u.id} className="hover:bg-muted/20 transition-colors cursor-pointer" onClick={() => openDrawer(u)}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="h-8 w-8 rounded-full bg-brand-100 flex items-center justify-center text-brand-700 font-bold text-xs shrink-0">
                            {initials(u.prenom, u.nom)}
                          </div>
                          <div>
                            <p className="font-semibold">{u.prenom} {u.nom}</p>
                            <p className="text-[10px] font-mono text-muted-foreground">#{u.id}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">{u.email}</td>
                      <td className="px-4 py-3"><RolesUtilisateur u={u} /></td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{u.fonction || '—'}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        <p>{getAgenceNom(u)}</p>
                        {u.equipe && <p className="text-[10px]">{getEquipeNom(u)}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold',
                          u.actif ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500')}>
                          {u.actif ? 'Actif' : 'Suspendu'}
                        </span>
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <Button size="icon" variant="ghost" className="h-7 w-7" title="Voir / Éditer" onClick={() => openDrawer(u)}>
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {canResetUserPassword && (
                            <Button size="icon" variant="ghost" className="h-7 w-7 text-amber-500 hover:text-amber-600 hover:bg-amber-50"
                              title="Réinitialiser MDP" onClick={() => setPwdModal(u)}>
                              <KeyRound className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canModifierUtilisateur && (
                            <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={() => toggleActif(u)}>
                              {u.actif ? 'Suspendre' : 'Activer'}
                            </Button>
                          )}
                          {canCreerUtilisateur && (
                            confirmId === u.id ? (
                              <>
                                <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => handleDelete(u.id)}>
                                  <Check className="mr-1 h-3 w-3" /> Confirmer
                                </Button>
                                <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setConfirmId(null)}><X className="h-3 w-3" /></Button>
                              </>
                            ) : (
                              <Button size="icon" variant="ghost" className="h-7 w-7 text-red-500 hover:text-red-600 hover:bg-red-50" onClick={() => setConfirmId(u.id)}>
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length === 0 && <div className="py-14 text-center text-sm text-muted-foreground">Aucun utilisateur trouvé.</div>}
          </div>
        </Card>
      )}
      <TablePagination {...pagination} />

      {/* ── Drawer visualisation / édition ── */}
      {drawer && (
        <div className="fixed inset-0 z-50 flex">
          <div className="flex-1 bg-black/40" onClick={closeDrawer} />
          <div className="w-full sm:w-[480px] bg-background shadow-2xl border-l flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b bg-muted/30">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-brand-100 flex items-center justify-center text-brand-700 font-bold text-sm shrink-0">
                  {initials(drawer.prenom, drawer.nom)}
                </div>
                <div>
                  <p className="font-bold leading-tight">{drawer.prenom} {drawer.nom}</p>
                  <div className="mt-0.5"><RolesUtilisateur u={drawer} /></div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {!editMode && canModifierUtilisateur && (
                  <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setEditMode(true)}>
                    <Pencil className="h-3 w-3" /> Éditer
                  </Button>
                )}
                <Button size="icon" variant="ghost" className="h-7 w-7" onClick={closeDrawer}><X className="h-4 w-4" /></Button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              {!editMode ? (
                <div className="p-5 space-y-5">
                  <section className="space-y-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Identité</p>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      {[
                        ['Prénom', drawer.prenom],
                        ['Nom', drawer.nom],
                        ['Email', drawer.email],
                        ['Fonction', drawer.fonction || '—'],
                        ['Rôle historique (repli)', ROLE_LABELS[roleSlug(drawer)] ?? roleSlug(drawer)],
                        ['Statut', drawer.actif ? 'Actif' : 'Suspendu'],
                      ].map(([l, v]) => (
                        <div key={l}>
                          <p className="text-[10px] text-muted-foreground font-medium uppercase">{l}</p>
                          <p className="font-semibold mt-0.5">{v}</p>
                        </div>
                      ))}
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground font-medium uppercase mb-1">Rôles RBAC précis</p>
                      <RolesUtilisateur u={drawer} />
                      {can('securite:CONFIGURE') && (
                        <Button size="sm" variant="outline" className="h-7 text-xs gap-1 mt-2" onClick={() => router.push(`/dashboard/parametres/roles?utilisateur=${drawer.id}`)}>
                          <Key className="h-3 w-3" /> Gérer les rôles précis
                        </Button>
                      )}
                    </div>
                  </section>
                  <div className="border-t" />
                  <section className="space-y-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Affectation</p>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      {[
                        ['Agence', getAgenceNom(drawer)],
                        ['Équipe', getEquipeNom(drawer) || '—'],
                      ].map(([l, v]) => (
                        <div key={l}>
                          <p className="text-[10px] text-muted-foreground font-medium uppercase">{l}</p>
                          <p className="font-semibold mt-0.5">{v}</p>
                        </div>
                      ))}
                    </div>
                  </section>
                  {(canModifierUtilisateur || canResetUserPassword) && (
                    <>
                      <div className="border-t" />
                      <section className="space-y-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Actions administrateur</p>
                        <div className="flex flex-wrap gap-2">
                          {canModifierUtilisateur && (
                            <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5"
                              onClick={() => toggleActif(drawer)}>
                              <ShieldCheck className="h-3.5 w-3.5" />
                              {drawer.actif ? "Suspendre l'accès" : "Réactiver l'accès"}
                            </Button>
                          )}
                          {canResetUserPassword && (
                            <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5 text-amber-600 border-amber-200 hover:bg-amber-50"
                              onClick={() => setPwdModal(drawer)}>
                              <KeyRound className="h-3.5 w-3.5" /> Réinitialiser MDP
                            </Button>
                          )}
                        </div>
                      </section>
                    </>
                  )}
                  <div className="border-t" />
                  <p className="text-[10px] text-muted-foreground">
                    Créé le {new Date(drawer.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleUpdate} className="p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Prénom *</Label>
                      <Input value={form.prenom} onChange={(e) => setForm({ ...form, prenom: e.target.value })} />
                      {errors.prenom && <p className="text-xs text-red-500">{errors.prenom}</p>}
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Nom *</Label>
                      <Input value={form.nom} onChange={(e) => setForm({ ...form, nom: e.target.value })} />
                      {errors.nom && <p className="text-xs text-red-500">{errors.nom}</p>}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Email *</Label>
                    <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                    {errors.email && <p className="text-xs text-red-500">{errors.email}</p>}
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Fonction</Label>
                    <Input value={form.fonction} onChange={(e) => setForm({ ...form, fonction: e.target.value })} placeholder="ex: Agent de collecte" />
                    {errors.fonction && <p className="text-xs text-red-500">{errors.fonction}</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Rôle historique (repli)</Label>
                      <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v as BackendRole })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {(Object.keys(ROLE_LABELS) as BackendRole[]).map((r) => (
                            <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-[10px] text-muted-foreground">Ne sert que si aucun rôle précis (R01-R17) n'est affecté ensuite depuis Paramètres &gt; Rôles et droits.</p>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Agence</Label>
                      <Select value={form.agenceId || '__none__'} onValueChange={(v) => setForm({ ...form, agenceId: v === '__none__' ? '' : v, equipeId: '' })}>
                        <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">Aucune</SelectItem>
                          {agences.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.nom}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      {errors.agenceId && <p className="text-xs text-red-500">{errors.agenceId}</p>}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Équipe</Label>
                    <Select value={form.equipeId || '__none__'} onValueChange={(v) => setForm({ ...form, equipeId: v === '__none__' ? '' : v })} disabled={!form.agenceId}>
                      <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Aucune</SelectItem>
                        {equipesForAgence(form.agenceId).map((eq) => <SelectItem key={eq.id} value={String(eq.id)}>{eq.nom}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-3">
                    <Label className="text-xs">Accès actif</Label>
                    <Toggle checked={form.actif} onChange={() => setForm({ ...form, actif: !form.actif })} />
                  </div>
                  <div className="flex justify-end gap-2 pt-2 border-t">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setEditMode(false)}>Annuler</Button>
                    <Button type="submit" variant="brand" size="sm" disabled={saving}>Enregistrer</Button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Modal création ── */}
      {modal === 'create' && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-background rounded-xl shadow-xl w-full max-w-[calc(100vw-2rem)] sm:max-w-lg my-4">
            <div className="flex items-center justify-between border-b p-4">
              <h2 className="font-bold">Nouvel utilisateur</h2>
              <Button variant="ghost" size="icon" onClick={() => setModal(null)}><X className="h-4 w-4" /></Button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs">Prénom *</Label>
                  <Input value={form.prenom} onChange={(e) => setForm({ ...form, prenom: e.target.value })} />
                  {errors.prenom && <p className="text-xs text-red-500">{errors.prenom}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Nom *</Label>
                  <Input value={form.nom} onChange={(e) => setForm({ ...form, nom: e.target.value })} />
                  {errors.nom && <p className="text-xs text-red-500">{errors.nom}</p>}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Email *</Label>
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                {errors.email && <p className="text-xs text-red-500">{errors.email}</p>}
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Fonction</Label>
                <Input value={form.fonction} onChange={(e) => setForm({ ...form, fonction: e.target.value })} placeholder="ex: Agent de collecte" />
                {errors.fonction && <p className="text-xs text-red-500">{errors.fonction}</p>}
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Rôles *</Label>
                <div className="max-h-44 overflow-y-auto rounded-lg border divide-y">
                  {rolesRbac.filter((r) => r.actif !== false).map((r) => {
                    const coche = form.roles.includes(r.code);
                    return (
                      <label key={r.code} className={cn('flex items-start gap-2 px-3 py-2 text-xs cursor-pointer', coche && 'bg-brand-50')}>
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={coche}
                          onChange={(e) => setForm({ ...form, roles: e.target.checked ? [...form.roles, r.code] : form.roles.filter((c) => c !== r.code) })}
                        />
                        <span><span className="font-mono font-semibold mr-1">{r.code}</span>{r.nom}</span>
                      </label>
                    );
                  })}
                  {rolesRbac.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">Référentiel des rôles indisponible.</p>}
                </div>
                {errors.roles && <p className="text-xs text-red-500">{errors.roles}</p>}
                <p className="text-[10px] text-muted-foreground">Les droits et le périmètre de l'utilisateur découlent de ces rôles ; modifiables ensuite dans Paramètres &gt; Rôles et droits.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs">Agence</Label>
                  <Select value={form.agenceId || '__none__'} onValueChange={(v) => setForm({ ...form, agenceId: v === '__none__' ? '' : v, equipeId: '' })}>
                    <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Aucune</SelectItem>
                      {agences.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.nom}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {errors.agenceId && <p className="text-xs text-red-500">{errors.agenceId}</p>}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Équipe</Label>
                <Select value={form.equipeId || '__none__'} onValueChange={(v) => setForm({ ...form, equipeId: v === '__none__' ? '' : v })} disabled={!form.agenceId}>
                  <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Aucune</SelectItem>
                    {equipesForAgence(form.agenceId).map((eq) => <SelectItem key={eq.id} value={String(eq.id)}>{eq.nom}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="p-3 bg-blue-50 rounded-lg border border-blue-200 text-xs text-blue-700">
                Un mot de passe temporaire sera envoyé à l'adresse email fournie.
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={() => setModal(null)}>Annuler</Button>
                <Button type="submit" variant="brand" disabled={saving}>Créer l'utilisateur</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal réinitialisation MDP ── */}
      {pwdModal && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-background rounded-xl shadow-xl w-full max-w-[calc(100vw-2rem)] sm:max-w-md my-4">
            <div className="flex items-center justify-between border-b p-4">
              <div>
                <h2 className="font-bold">Réinitialisation du mot de passe</h2>
                <p className="text-xs text-muted-foreground">{pwdModal.prenom} {pwdModal.nom}</p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setPwdModal(null)}><X className="h-4 w-4" /></Button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 bg-muted/50 rounded-lg border space-y-1">
                <p className="text-sm text-muted-foreground">
                  Un nouveau mot de passe temporaire sera généré et envoyé à l'adresse de l'utilisateur.
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setPwdModal(null)}>Annuler</Button>
                <Button variant="brand" onClick={() => handleResetPwd(pwdModal)}>
                  <KeyRound className="mr-2 h-3.5 w-3.5" /> Réinitialiser
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
