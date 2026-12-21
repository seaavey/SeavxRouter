import { useEffect, useId, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button, Input, Label, ResponsiveDialog } from "@/components/ui";
import { ApiError } from "@/lib/apiClient";
import type { AddedProviderAccount } from "@/lib/apiTypes";
import { formatProviderName, type ProviderRow } from "@/lib/providers";
import useAddProviderAccount from "@/hooks/useAddProviderAccount";

/**
 * Form that adds one API-key account to an existing provider: an upstream
 * built-in vendor (nvidia, groq, cloudflare, ccode) or a custom provider.
 * The server verifies the key against the provider endpoint before storing
 * it. OAuth providers do not use this dialog; they go through sign-in.
 */
export default function AddAccountDialog({
  provider,
  onClose,
  onAdded,
}: {
  /** Target provider; null means the dialog is closed. */
  provider: ProviderRow | null;
  onClose: () => void;
  onAdded?: () => void;
}) {
  const add = useAddProviderAccount();
  const [apiKey, setApiKey] = useState("");
  const [accountId, setAccountId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [touched, setTouched] = useState(false);
  const [result, setResult] = useState<AddedProviderAccount | null>(null);
  const keyId = useId();
  const accountIdId = useId();
  const baseUrlId = useId();

  const name = provider?.name ?? "";
  const isCustom = provider?.type === "custom";
  const needsAccountId = name === "cloudflare";
  // Only a provider without a stored endpoint may set one; moving an
  // existing endpoint silently is never allowed.
  const baseUrlLocked = Boolean(provider?.baseUrl);
  const baseUrlValue = baseUrlLocked ? (provider?.baseUrl ?? "") : baseUrl;

  useEffect(() => {
    if (!provider) return;
    setApiKey("");
    setAccountId("");
    setBaseUrl(provider.baseUrl ?? "");
    setTouched(false);
    setResult(null);
    add.reset();
    // Reset only when the target changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider?.name]);

  const errors = {
    apiKey: apiKey.trim() ? "" : "API key is required.",
    accountId: needsAccountId && !accountId.trim() ? "Account ID is required for Cloudflare." : "",
    baseUrl:
      isCustom && !baseUrlValue.trim() ? "Base URL is required for this provider." : "",
  };
  const hasErrors = Object.values(errors).some(Boolean);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!provider || hasErrors || add.isPending) return;
    add.mutate(
      {
        name: provider.name,
        api_key: apiKey.trim(),
        account_id: needsAccountId ? accountId.trim() : undefined,
        base_url: isCustom ? baseUrlValue.trim() : undefined,
      },
      {
        onSuccess: (res) => {
          setResult(res);
          onAdded?.();
        },
      },
    );
  };

  const footer = result ? (
    <Button onClick={onClose}>Done</Button>
  ) : (
    <>
      <Button variant="ghost" onClick={onClose} disabled={add.isPending}>
        Cancel
      </Button>
      <Button type="submit" form="add-account-form" disabled={add.isPending}>
        {add.isPending ? "Verifying…" : "Verify & add"}
      </Button>
    </>
  );

  return (
    <ResponsiveDialog
      open={provider !== null}
      onClose={onClose}
      title={result ? "Account added" : `Add account to ${formatProviderName(name)}`}
      description={
        result
          ? result.restart_required
            ? "API key verified and saved. The provider is active after the server restarts."
            : "API key verified. The provider is active now."
          : "The key is verified against the provider before it is stored."
      }
      size="md"
      footer={footer}
    >
      {result ? (
        <div className="space-y-3">
          <p className="flex items-start gap-2 rounded-lg border border-success/25 bg-success-soft px-3 py-2.5 text-[12.5px] text-success">
            <CheckCircle2 size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span className="min-w-0">
              Account{" "}
              <span className="font-medium break-all text-ink">{result.label || "saved"}</span>{" "}
              is stored.
            </span>
          </p>
          {result.note && <p className="text-[12px] text-muted">{result.note}</p>}
        </div>
      ) : (
        <form id="add-account-form" onSubmit={submit} noValidate className="space-y-3">
          <div>
            <Label htmlFor={keyId}>API key</Label>
            <Input
              id={keyId}
              data-autofocus
              name="api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-…"
              aria-invalid={touched && !!errors.apiKey}
              aria-describedby={touched && errors.apiKey ? `${keyId}-err` : undefined}
            />
            {touched && errors.apiKey && (
              <p id={`${keyId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
                {errors.apiKey}
              </p>
            )}
          </div>

          {needsAccountId && (
            <div>
              <Label htmlFor={accountIdId}>Cloudflare account ID</Label>
              <Input
                id={accountIdId}
                name="account-id"
                autoComplete="off"
                spellCheck={false}
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="32-character account ID…"
                aria-invalid={touched && !!errors.accountId}
                aria-describedby={touched && errors.accountId ? `${accountIdId}-err` : undefined}
              />
              {touched && errors.accountId ? (
                <p id={`${accountIdId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
                  {errors.accountId}
                </p>
              ) : (
                <p className="mt-1 text-[11.5px] text-faint">
                  Cloudflare requests are scoped to this account.
                </p>
              )}
            </div>
          )}

          {isCustom && (
            <div>
              <Label htmlFor={baseUrlId}>Base URL</Label>
              <Input
                id={baseUrlId}
                name="base-url"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={baseUrlValue}
                readOnly={baseUrlLocked}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.example.com/v1…"
                aria-invalid={touched && !!errors.baseUrl}
                aria-describedby={touched && errors.baseUrl ? `${baseUrlId}-err` : undefined}
              />
              {touched && errors.baseUrl ? (
                <p id={`${baseUrlId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
                  {errors.baseUrl}
                </p>
              ) : baseUrlLocked ? (
                <p className="mt-1 text-[11.5px] text-faint">
                  This provider's endpoint is fixed; delete the provider to change it.
                </p>
              ) : null}
            </div>
          )}

          {add.isError && (
            <p className="text-[12px] text-danger" role="alert">
              {add.error instanceof ApiError
                ? add.error.message
                : "Something went wrong while verifying the API key."}
            </p>
          )}
        </form>
      )}
    </ResponsiveDialog>
  );
}
