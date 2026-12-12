import { Link, useCanGoBack, useRouter, useRouterState } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

/**
 * Router-level 404 for any /admin/* address that matches no route.
 *
 * The route-line motif is the product's own signature: SeavxRouter is a
 * gateway that routes addresses to providers, so a 404 is a road that
 * dead-ends. The requested address is echoed back in mono so a mistyped
 * URL can be spotted at a glance.
 */
export default function PageNotFound() {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  // Location pathname in router state is already stripped of the /admin
  // basepath (Layout relies on the same for its breadcrumb titles).
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <div aria-hidden="true" className="flex w-full max-w-52 items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-faint" />
        <span className="h-px flex-1 border-t border-dashed border-border-strong" />
        <span className="h-3 w-px shrink-0 bg-border-strong" />
        <span className="font-mono text-[11px] font-medium text-faint">404</span>
      </div>
      <h1 className="mt-5 text-[15px] font-semibold tracking-tight text-ink">
        Halaman tidak ditemukan
      </h1>
      <p className="mt-1 max-w-sm text-[13px] text-pretty text-muted">
        Alamat ini tidak ada di panel admin. Periksa kembali alamatnya, atau
        kembali ke dashboard.
      </p>
      <p className="mt-3 max-w-md font-mono text-[11.5px] text-faint break-all">
        /admin{pathname}
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <Link
          to="/"
          className="inline-flex h-8 items-center justify-center rounded-lg bg-accent px-3 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          Kembali ke dashboard
        </Link>
        {canGoBack && (
          <button
            type="button"
            onClick={() => router.history.back()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            Halaman sebelumnya
          </button>
        )}
      </div>
    </div>
  );
}
