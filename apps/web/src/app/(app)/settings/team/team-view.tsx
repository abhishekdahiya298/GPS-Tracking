"use client";
import { useTime } from "@/components/app/time-context";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, KeyRound, MoreHorizontal, ShieldCheck, ShieldOff, UserMinus, UserPlus, Users } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { DataTable, type ColumnMeta } from "@/components/app/data-table";
import { SegmentedFilter } from "@/components/app/filter-bar";
import { PageHeader } from "@/components/app/page-header";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { useListParams } from "@/components/app/use-list-params";
import { Alert } from "@/components/ui/alert";
import { Button, IconButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, errorMessage } from "@/lib/client/api";
import type { MemberDto } from "@/lib/team";
import type { TeamListQuery, TeamPage } from "@/lib/team-list";

const ROLES = ["ORG_ADMIN", "FLEET_MANAGER", "DISPATCHER", "VIEWER"] as const;
type Role = (typeof ROLES)[number];
const ROLE_LABEL: Record<string, string> = { ORG_ADMIN: "Org Admin", FLEET_MANAGER: "Fleet Manager", DISPATCHER: "Dispatcher", VIEWER: "Viewer" };
const ROLE_HELP: Record<Role, string> = {
  ORG_ADMIN: "Everything, including team, billing and devices.",
  FLEET_MANAGER: "Vehicles, device assignment, zones, alerts, reports, maintenance.",
  DISPATCHER: "Sees the fleet and history; manages alert rules.",
  VIEWER: "Read-only: live map, vehicles, history, alerts."
};

const ROLE_COLOR: Record<Role, string> = { ORG_ADMIN: "#c42121", FLEET_MANAGER: "#1d4ed8", DISPATCHER: "#7c3aed", VIEWER: "#64748b" };
const AVATAR_BG = ["#1d4ed8", "#0f766e", "#7c3aed", "#b45309", "#be123c", "#0369a1"];
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
const avatarColor = (key: string) => AVATAR_BG[[...key].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_BG.length]!;

function Avatar({ name, id }: { name: string; id: string }) {
  return (
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold text-white" style={{ background: `linear-gradient(150deg, color-mix(in srgb, ${avatarColor(id)} 80%, #fff), ${avatarColor(id)})` }}>
      {initials(name)}
    </span>
  );
}

function RoleChip({ role }: { role: string }) {
  const c = ROLE_COLOR[role as Role] ?? "#64748b";
  return (
    <span className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold" style={{ color: `color-mix(in srgb, ${c} 85%, var(--color-foreground))`, background: `color-mix(in srgb, ${c} 10%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${c} 30%, transparent)` }}>
      <ShieldCheck className="size-3.5" aria-hidden="true" />
      {ROLE_LABEL[role] ?? role}
    </span>
  );
}

/** Calendar days in the viewer's zone ("Yesterday" = the previous local date, not 24 h ago). */
function LastActive({ iso }: { iso: string | null }) {
  const time = useTime();
  if (!iso) return <>Never signed in</>;
  const today = time.dayKey(Date.now());
  const day = time.dayKey(iso);
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000);
  return (
    <time dateTime={iso} title={time.full(iso)} suppressHydrationWarning>
      {days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`}
    </time>
  );
}

export function TeamView({ data, query, you, canManage }: { data: TeamPage; query: TeamListQuery; you: string; canManage: boolean }) {
  const { set, refresh, pending } = useListParams();
  const [adding, setAdding] = useState(false);
  const [roleFor, setRoleFor] = useState<MemberDto | null>(null);
  const [resetting, setResetting] = useState<MemberDto | null>(null);
  const [removing, setRemoving] = useState<MemberDto | null>(null);
  const [twoStepFor, setTwoStepFor] = useState<MemberDto | null>(null);
  // One-time secret; kept only in memory until dismissed.
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const filtered = query.search !== "" || query.role !== "all";

  const columns = useMemo<ColumnDef<MemberDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Member",
        // Takes the room left (column widths follow the content, 2026-12-19).
        meta: { sortKey: "name" } as ColumnMeta,
        cell: ({ row }) => {
          const m = row.original;
          return (
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={m.name} id={m.userId} />
              <div className="min-w-0">
                <div className="font-medium">
                  {m.name} {m.userId === you && <span className="font-normal text-muted-foreground">(you)</span>}
                </div>
                <div className="break-all text-xs text-muted-foreground">{m.email}</div>
              </div>
            </div>
          );
        }
      },
      {
        id: "role",
        header: "Role",
        meta: { sortKey: "role", width: "180px" } as ColumnMeta,
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <RoleChip role={row.original.role} />
            {row.original.isSuperAdmin && <StatusBadge tone="primary" label="Platform admin" />}
          </span>
        )
      },
      { id: "lastActive", header: "Last active", meta: { sortKey: "lastActive", width: "150px", hideBelow: 640 } as ColumnMeta, cell: ({ row }) => <LastActive iso={row.original.lastSignInAt} /> },
      {
        id: "status",
        header: "Status",
        meta: { width: "130px" } as ColumnMeta,
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {row.original.lastSignInAt ? <StatusBadge tone="success" label="Active" /> : <StatusBadge tone="warning" label="Invited" />}
            {row.original.twoStep && <StatusBadge tone="info" label="Two-step on" />}
          </span>
        )
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        meta: { className: "text-right", width: "56px" } as ColumnMeta,
        cell: ({ row }) => (canManage && row.original.userId !== you ? <RowMenu m={row.original} /> : null)
      }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [you, canManage]
  );

  function RowMenu({ m }: { m: MemberDto }) {
    return (
      <div onClick={(e) => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={`Actions for ${m.name}`} size="icon-sm" variant="ghost">
              <MoreHorizontal aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setRoleFor(m)}>
              <ShieldCheck aria-hidden="true" /> Change role
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setResetting(m)}>
              <KeyRound aria-hidden="true" /> Reset password
            </DropdownMenuItem>
            {m.twoStep && (
              <DropdownMenuItem onSelect={() => setTwoStepFor(m)}>
                <ShieldOff aria-hidden="true" /> Reset two-step verification
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => setRemoving(m)}>
              <UserMinus aria-hidden="true" /> Remove from team
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Team"
        description="People who can sign in to your organization and what each role can do."
        breadcrumbs={[{ label: "Settings" }, { label: "Team" }]}
        actions={
          canManage && (
            <Button onClick={() => setAdding(true)}>
              <UserPlus /> Add member
            </Button>
          )
        }
      />
      <Card>
        <DataTable<MemberDto>
          fit
          columns={columns}
          data={data.items}
          getRowId={(m) => m.userId}
          total={data.total}
          page={data.page}
          pageSize={data.pageSize}
          sort={query.sort}
          direction={query.direction}
          onSort={(k, d) => set({ sort: k, direction: d })}
          onPage={(p) => set({ page: p })}
          loading={pending}
          toolbar={
            <>
              <SearchInput value={query.search} onChange={(v) => set({ search: v })} placeholder="Search name or email…" label="Search team" className="sm:w-64" />
              <SegmentedFilter
                label="Filter by role"
                value={query.role}
                onChange={(v) => set({ role: v === "all" ? null : v })}
                options={[{ value: "all", label: "All", count: data.counts.all ?? 0 }, ...ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r]!, count: data.counts[r] ?? 0 }))]}
              />
            </>
          }
          mobileRow={(m) => (
            <div className="flex items-start justify-between gap-3">
              <Avatar name={m.name} id={m.userId} />
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-medium">
                  {m.name} {m.userId === you && <span className="font-normal text-muted-foreground">(you)</span>}
                </div>
                <div className="break-all text-xs text-muted-foreground">{m.email}</div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <RoleChip role={m.role} /> <LastActive iso={m.lastSignInAt} />
                </div>
              </div>
              {canManage && m.userId !== you && <RowMenu m={m} />}
            </div>
          )}
          empty={filtered ? <EmptyState icon={Users} title="No members match" /> : <EmptyState icon={Users} title="No team members yet" />}
        />
      </Card>

      <Card className="mt-4 overflow-hidden">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span className="grid size-8 place-items-center rounded-lg bg-success-soft text-success">
            <ShieldCheck className="size-4" aria-hidden="true" />
          </span>
          <h2 className="m-0 text-base font-semibold text-navy dark:text-foreground">What each role can do</h2>
        </div>
        <ul className="m-0 grid list-none gap-2 p-3 sm:grid-cols-2">
          {ROLES.map((r) => (
            <li
              key={r}
              className="relative flex items-center gap-3 overflow-hidden rounded-xl border py-2.5 pl-4 pr-3"
              style={{ borderColor: `color-mix(in srgb, ${ROLE_COLOR[r]} 22%, var(--color-border))`, backgroundImage: `linear-gradient(110deg, var(--color-background) 45%, color-mix(in srgb, ${ROLE_COLOR[r]} 9%, var(--color-background)) 100%)` }}
            >
              <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1" style={{ background: ROLE_COLOR[r] }} />
              <span className="grid size-9 shrink-0 place-items-center rounded-lg text-white" style={{ background: `linear-gradient(150deg, color-mix(in srgb, ${ROLE_COLOR[r]} 75%, #fff), ${ROLE_COLOR[r]})` }}>
                <ShieldCheck className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">
                  {ROLE_LABEL[r]} <span className="font-normal text-muted-foreground">· {data.counts[r] ?? 0}</span>
                </span>
                <span className="block text-xs text-muted-foreground">{ROLE_HELP[r]}</span>
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {canManage && (
        <>
          <AddMemberDialog
            open={adding}
            onOpenChange={setAdding}
            onAdded={(email, out) => {
              if (out.temporaryPassword) setSecret({ email, password: out.temporaryPassword });
              else toast.success(out.emailed ? `Invitation sent to ${email}.` : `${email} added.`);
              refresh();
            }}
          />
          <RoleDialog
            member={roleFor}
            onClose={() => setRoleFor(null)}
            onSaved={(m, r) => {
              toast.success(`${m.name} is now ${ROLE_LABEL[r]}.`);
              refresh();
            }}
          />
          <ConfirmDialog
            open={resetting !== null}
            onOpenChange={(o) => !o && setResetting(null)}
            title={`Reset ${resetting?.name ?? ""}'s password?`}
            description="Their current password stops working and they are signed out everywhere. They get an email link to choose a new one."
            confirmLabel="Reset password"
            onConfirm={async () => {
              if (!resetting) return;
              try {
                const out = await api<{ temporaryPassword: string | null; emailed: boolean }>(`/api/team/${resetting.userId}/reset-password`, { method: "POST" });
                if (out.temporaryPassword) setSecret({ email: resetting.email, password: out.temporaryPassword });
                else toast.success(`Password reset email sent to ${resetting.email}.`);
                setResetting(null);
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          />
          <ConfirmDialog
            open={twoStepFor !== null}
            onOpenChange={(o) => !o && setTwoStepFor(null)}
            title={`Reset two-step verification for ${twoStepFor?.name ?? ""}?`}
            description="Use this when they have lost their phone and backup codes. Two-step verification is turned off and they are signed out everywhere. Their password stays the same, and they can turn it on again under My account."
            confirmLabel="Reset two-step"
            destructive
            onConfirm={async () => {
              if (!twoStepFor) return;
              try {
                await api(`/api/team/${twoStepFor.userId}/reset-two-step`, { method: "POST" });
                toast.success(`Two-step verification reset for ${twoStepFor.name}.`);
                setTwoStepFor(null);
                refresh();
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          />
          <ConfirmDialog
            open={removing !== null}
            onOpenChange={(o) => !o && setRemoving(null)}
            title={`Remove ${removing?.name ?? ""} from the team?`}
            description="They lose access to this organization immediately. Their account isn't deleted."
            confirmLabel="Remove"
            destructive
            onConfirm={async () => {
              if (!removing) return;
              try {
                await api(`/api/team/${removing.userId}`, { method: "DELETE" });
                toast.success(`${removing.name} removed.`);
                setRemoving(null);
                refresh();
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          />
        </>
      )}

      <Dialog open={secret !== null} onOpenChange={(o) => !o && setSecret(null)}>
        {secret && (
          <DialogContent title="One-time temporary password" description={`For ${secret.email}. Email couldn't be sent, so share this privately. It's shown only once; ask them to change it under My account.`}>
            <code className="block select-all break-all rounded-md border border-border bg-canvas px-3 py-2 text-lg">{secret.password}</code>
            <DialogFooter>
              <Button
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard?.writeText(secret.password);
                  toast.success("Copied.");
                }}
              >
                <Copy /> Copy
              </Button>
              <Button onClick={() => setSecret(null)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function AddMemberDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; onAdded: (email: string, out: { temporaryPassword: string | null; emailed: boolean }) => void }) {
  const [role, setRole] = useState<Role>("VIEWER");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      const out = await api<{ temporaryPassword: string | null; emailed: boolean }>("/api/team", { method: "POST", json: { name: f.get("name"), email, role } });
      onOpenChange(false);
      onAdded(email, out);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent title="Add a team member" description="They get an email with a link to set their password.">
        {/* A message goes once the person changes the form (bugs-matrix F-2). */}
        <form method="post" onSubmit={submit} onChange={() => error && setError(null)} className="grid gap-4">
          <Field id="tm-name" label="Full name" required>
            <Input id="tm-name" name="name" required maxLength={200} autoComplete="off" />
          </Field>
          <Field id="tm-email" label="Email" required>
            <Input id="tm-email" name="email" type="email" required maxLength={254} autoComplete="off" />
          </Field>
          <Field id="tm-role" label="Role" description={ROLE_HELP[role]}>
            <Select id="tm-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <DialogFooter>
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Add member
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RoleDialog({ member, onClose, onSaved }: { member: MemberDto | null; onClose: () => void; onSaved: (m: MemberDto, r: Role) => void }) {
  const [role, setRole] = useState<Role>("VIEWER");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastId, setLastId] = useState<string | null>(null);
  if (member && member.userId !== lastId) {
    setLastId(member.userId);
    setRole(member.role as Role);
    setError(null);
  }
  return (
    <Dialog open={member !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      {member && (
        <DialogContent title={`Change role for ${member.name}`}>
          <form
            method="post"
            className="grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api(`/api/team/${member.userId}`, { method: "PATCH", json: { role } });
                onClose();
                onSaved(member, role);
              } catch (err) {
                // e.g. "An organization must keep at least one Org Admin"
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset className="m-0 grid gap-2 border-0 p-0">
              <legend className="sr-only">Role</legend>
              {ROLES.map((r) => (
                <label key={r} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
                  <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="mt-0.5 accent-primary" />
                  <span>
                    <span className="block text-sm font-medium">{ROLE_LABEL[r]}</span>
                    <span className="block text-xs text-muted-foreground">{ROLE_HELP[r]}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {error && <Alert tone="danger">{error}</Alert>}
            <DialogFooter>
              <Button variant="secondary" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" loading={busy} disabled={role === member.role}>
                Save role
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
