import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import type { AdminStatus } from "@/lib/apiTypes";
import type { ApiError } from "@/lib/apiClient";
import { api } from "@/lib/apiEndpoints";
import { adminStatusQueryOptions } from "@/lib/queries";
import useSonner from "@/hooks/useSonner";
import { Badge, Button, Input, Label } from "@/components/ui";

/**
 * Admin password row: rotate the password the panel logs in with.
 *
 * The server stores only the argon2id hash (app_secrets in seavx.db); this
 * form sends the new password once over POST /v1/admin/settings and never
 * keeps it. Existing sessions stay valid until they expire or log out.
 */
export default function AdminPasswordRow({
  status,
  pending,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
}) {
  const { toast } = useSonner();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const passwordSet = status?.admin_password_set;

  const mutation = useMutation({
    mutationFn: () => api.setAdminSettings({ admin_password: password }),
    onSuccess: () => {
      toast.success("Admin password diperbarui. Sesi lama tetap berlaku sampai kedaluwarsa.");
      setPassword("");
      setConfirm("");
      setOpen(false);
      void qc.invalidateQueries({ queryKey: adminStatusQueryOptions().queryKey });
    },
    onError: (e) => toast.error(`Gagal menyimpan password: ${(e as ApiError).message}`),
  });

  const mismatch = confirm !== "" && confirm !== password;
  const tooShort = password !== "" && password.length < 8;
  const canSubmit = password.length >= 8 && password === confirm && !mutation.isPending;

  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <LockKeyhole size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-ink">Admin password</p>
          {!pending && (
            <Badge tone={passwordSet ? "success" : "neutral"}>
              {passwordSet ? "aktif" : "belum diset"}
            </Badge>
          )}
        </div>
        <p className="mt-0.5 text-[12px] leading-5 text-muted">
          {pending
            ? "Memuat status server…"
            : passwordSet
              ? "Panel login dengan password ini. Hanya hash argon2id yang disimpan di seavx.db."
              : "Belum ada password. Buat sekarang, atau lewat `seavxrouter admin set-password`."}
        </p>

        {open ? (
          <form
            className="mt-2.5 space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) mutation.mutate();
            }}
          >
            <div>
              <Label htmlFor="admin-password-new" className="text-[12px]">
                Password baru
              </Label>
              <Input
                id="admin-password-new"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="minimal 8 karakter"
                autoComplete="new-password"
              />
            </div>
            <div>
              <Label htmlFor="admin-password-confirm" className="text-[12px]">
                Ulangi password
              </Label>
              <Input
                id="admin-password-confirm"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            {tooShort && <p className="text-[12px] text-danger">Minimal 8 karakter.</p>}
            {mismatch && <p className="text-[12px] text-danger">Konfirmasi belum sama.</p>}
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={!canSubmit}>
                {mutation.isPending ? "Menyimpan…" : "Simpan password"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  setPassword("");
                  setConfirm("");
                }}
              >
                Batal
              </Button>
            </div>
          </form>
        ) : (
          !pending && (
            <Button
              variant="ghost"
              className="mt-2"
              onClick={() => setOpen(true)}
            >
              {passwordSet ? "Ganti password" : "Buat password"}
            </Button>
          )
        )}
      </div>
    </div>
  );
}
