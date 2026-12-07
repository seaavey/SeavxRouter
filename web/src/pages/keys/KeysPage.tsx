import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api } from "@/lib/apiEndpoints"
import { type ApiError } from "@/lib/apiClient"
import { type TenantKey } from "@/lib/apiTypes";
import { keysQueryOptions, usageByUserMonthQueryOptions } from "@/lib/queries";
import useSonner from "@/hooks/useSonner";
import { TenantKeyDialog } from "@/components/dialogs";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBox,
  PageHeader,
  Progress,
  ResponsiveDialog,
  SearchInput,
  fmtNum,
  fmtTime,
  fmtUsd,
} from "@/components/ui";
import ListSkeleton from "@/components/skeletons/shared/ListSkeleton";
import cn from "@/lib/cn";

type KeyFilter = "all" | "active" | "revoked";
type DialogState = { mode: "create" } | { mode: "edit"; key: TenantKey } | null;

/** GET /v1/keys replies { keys: [...] }; older shapes used { data: [...] }. */
function normalizeKeys(
  res: { keys: TenantKey[] } | { data: TenantKey[] } | TenantKey[],
): TenantKey[] {
  if (Array.isArray(res)) return res;
  if ("keys" in res) return res.keys ?? [];
  return res.data ?? [];
}

export default function KeysPage() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const keysQ = useQuery(keysQueryOptions());
  // Month-to-date spend per tenant (`key:<name>` attribution), the same
  // window the server enforces budgets against. A 404 (usage DB off) just
  // leaves the usage lines hidden.
  const usageQ = useQuery(usageByUserMonthQueryOptions());
  const usageByKey = useMemo(() => {
    const map = new Map<string, { cost_usd: number; total_tokens: number; requests: number }>();
    for (const row of usageQ.data?.data ?? []) {
      map.set(row.key, row);
    }
    return map;
  }, [usageQ.data]);
  const keys = useMemo(
    () => (keysQ.data ? normalizeKeys(keysQ.data) : []),
    [keysQ.data],
  );

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<KeyFilter>("all");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [pendingDelete, setPendingDelete] = useState<TenantKey | null>(null);

  // 404 = keys-db off (route not registered); 403 = server runs without a
  // master key (or the panel session is not the master key). Both mean
  // "management unavailable", not a load failure, so they get an
  // explanation instead of the generic error box.
  const keysErrorStatus = keysQ.isError
    ? (keysQ.error as ApiError)?.status
    : undefined;
  const keysDisabled = keysErrorStatus === 404;
  const keysNeedsMaster = keysErrorStatus === 403;
  const managementDisabled = keysDisabled || keysNeedsMaster;

  const deleteKey = useMutation({
    mutationFn: ({ id }: { id: number }) => api.deleteKey(id),
    onSuccess: (_d, v) => {
      const name = keys.find((k) => k.id === v.id)?.name ?? "";
      toast.success(
        <>
          Key <strong>{name}</strong> direvoke.
        </>,
      );
      setPendingDelete(null);
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (e) =>
      toast.error(`Gagal me-revoke key: ${(e as Error).message}`),
  });

  const activeCount = keys.filter((k) => !k.revoked_at).length;
  const matching = keys.filter((k) => {
    if (filter === "active" && k.revoked_at) return false;
    if (filter === "revoked" && !k.revoked_at) return false;
    return k.name.toLowerCase().includes(search.trim().toLowerCase());
  });
  const filtersActive = search.trim() !== "" || filter !== "all";
  const resetFilters = () => {
    setSearch("");
    setFilter("all");
  };

  const filterOptions: { value: KeyFilter; label: string; count: number }[] = [
    { value: "all", label: "Semua", count: keys.length },
    { value: "active", label: "Aktif", count: activeCount },
    { value: "revoked", label: "Revoked", count: keys.length - activeCount },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="API Keys"
        description="Key tenant untuk memanggil endpoint inference. Aktif bila keys-db dinyalakan dan server memakai master key (-api-key)."
        actions={
          <Button
            onClick={() => setDialog({ mode: "create" })}
            disabled={keysQ.isPending || managementDisabled}
          >
            <Plus size={14} aria-hidden="true" />
            Buat key
          </Button>
        }
      />

      <Card
        title="Tenant keys"
        subtitle={
          managementDisabled
            ? "Manajemen key tidak tersedia di server ini"
            : `${keys.length} key terdaftar`
        }
      >
        {keysQ.isPending ? (
          <ListSkeleton rows={3} />
        ) : keysDisabled ? (
          <p className="text-sm text-muted">
            Keys-db tidak aktif di server ini — manajemen API key tenant
            tidak tersedia. Aktifkan dengan flag{" "}
            <span className="font-mono">-keys-db</span> di server untuk
            memakai fitur ini.
          </p>
        ) : keysNeedsMaster ? (
          <p className="text-sm text-muted">
            Manajemen API key tenant membutuhkan master key di server —
            server ini berjalan tanpa{" "}
            <span className="font-mono">-api-key</span>, jadi key tidak bisa
            dibuat atau direvoke dengan aman. Jalankan ulang server dengan{" "}
            <span className="font-mono">-api-key &lt;kunci&gt;</span> lalu
            masukkan kunci yang sama di layar kunci panel.
          </p>
        ) : keysQ.isError ? (
          <ErrorBox error={keysQ.error} onRetry={() => keysQ.refetch()} />
        ) : keys.length === 0 ? (
          <EmptyState
            title="Belum ada API key tenant"
            hint="Buat key pertama untuk memberi akses inference ke tenant."
            action={
              <Button onClick={() => setDialog({ mode: "create" })}>
                Buat key
              </Button>
            }
          />
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Cari nama key…"
                ariaLabel="Cari nama key"
                className="min-w-[10rem] max-w-sm flex-1"
              />
              <div
                className="ml-auto inline-flex items-center gap-0.5 rounded-lg border border-border p-0.5"
                role="group"
                aria-label="Filter status key"
              >
                {filterOptions.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    aria-pressed={filter === f.value}
                    onClick={() => setFilter(f.value)}
                    className={cn(
                      "h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                      filter === f.value
                        ? "bg-surface-2 text-ink"
                        : "text-muted hover:bg-surface-2/60 hover:text-ink",
                    )}
                  >
                    {f.label}{" "}
                    <span className="tabular-nums text-faint">{f.count}</span>
                  </button>
                ))}
              </div>
              {filtersActive && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  Bersihkan
                </button>
              )}
            </div>

            {matching.length === 0 ? (
              <EmptyState
                title="Tidak ada key yang cocok"
                hint="Coba kata kunci lain, atau bersihkan filter untuk melihat semua key."
                action={
                  <Button variant="ghost" onClick={resetFilters}>
                    Tampilkan semua key
                  </Button>
                }
              />
            ) : (
              <ul className="space-y-2">
                {matching.map((k) => {
                  const usage = usageByKey.get(`key:${k.name}`);
                  const budgetPct = k.budget_usd > 0 && usage ? (usage.cost_usd / k.budget_usd) * 100 : undefined;
                  const tokenPct = k.limit_token > 0 && usage ? (usage.total_tokens / k.limit_token) * 100 : undefined;
                  const pct = Math.max(budgetPct ?? 0, tokenPct ?? 0);
                  const hasLimit = budgetPct !== undefined || tokenPct !== undefined;
                  return (
                  <li
                    key={k.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3 py-2.5"
                  >
                    <div className="text-[13px]">
                      <span className="font-medium">{k.name}</span>{" "}
                      <span className="font-mono text-[11.5px] text-muted">
                        {k.prefix}…
                      </span>{" "}
                      {k.revoked_at ? (
                        <Badge tone="neutral">revoked</Badge>
                      ) : (
                        <Badge tone="success">aktif</Badge>
                      )}
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        Dibuat {fmtTime(k.created_at)} · budget{" "}
                        {k.budget_usd > 0 ? fmtUsd(k.budget_usd) : "tanpa batas"}
                        /bulan · limit{" "}
                        {k.limit_token > 0
                          ? `${fmtNum(k.limit_token)} token`
                          : "tanpa batas"}
                      </p>
                      {usage && (
                        <div className="mt-1 max-w-md">
                          <p className="text-[11.5px] text-muted">
                            Bulan ini: {fmtUsd(usage.cost_usd)} ·{" "}
                            {fmtNum(usage.total_tokens)} token ·{" "}
                            {fmtNum(usage.requests)} request
                            {budgetPct !== undefined && ` · ${Math.round(budgetPct)}% budget`}
                            {tokenPct !== undefined && ` · ${Math.round(tokenPct)}% limit token`}
                          </p>
                          {hasLimit && (
                            <Progress
                              value={pct}
                              className="mt-1"
                              indicatorClassName={cn(pct >= 90 && "bg-danger", pct >= 75 && pct < 90 && "bg-warning")}
                              aria-label={`Pemakaian ${k.name}`}
                            />
                          )}
                        </div>
                      )}
                    </div>
                    {!k.revoked_at && (
                      <div className="flex gap-2">
                        <Button
                          variant="ghost"
                          onClick={() =>
                            setDialog({ mode: "edit", key: k })
                          }
                        >
                          Edit
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() => setPendingDelete(k)}
                          disabled={deleteKey.isPending}
                        >
                          Revoke
                        </Button>
                      </div>
                    )}
                  </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </Card>

      {dialog && (
        <TenantKeyDialog
          initial={dialog.mode === "edit" ? dialog.key : null}
          onClose={() => setDialog(null)}
        />
      )}

      <ResponsiveDialog
        open={pendingDelete !== null}
        title={`Revoke key "${pendingDelete?.name ?? ""}"?`}
        description="Key tenant akan langsung tidak bisa dipakai. Tindakan ini tidak bisa dibatalkan."
        onClose={() => setPendingDelete(null)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setPendingDelete(null)}
            >
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={deleteKey.isPending}
              onClick={() =>
                pendingDelete && deleteKey.mutate({ id: pendingDelete.id })
              }
            >
              {deleteKey.isPending ? "Memproses…" : "Revoke"}
            </Button>
          </>
        }
      />
    </div>
  );
}
