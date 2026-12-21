import type { QueryClient } from "@tanstack/react-query";
import { qk } from "@/lib/queryKeys";

/**
 * Refetch everything that reflects a provider's state: the provider list and
 * its badges, the admin and public model catalogs, quota, and server status.
 *
 * Every mutation that changes provider data (sign-in, add/delete account,
 * enable/disable, delete provider) calls this one helper, so the panel updates
 * in place without a manual reload and no screen is left on a stale slice.
 * Active queries refetch now; inactive ones are marked stale and refetch the
 * next time their page mounts.
 */
export function invalidateProviderData(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: qk.adminProviders }),
    qc.invalidateQueries({ queryKey: qk.adminModels }),
    qc.invalidateQueries({ queryKey: qk.models }),
    qc.invalidateQueries({ queryKey: qk.quota }),
    qc.invalidateQueries({ queryKey: qk.adminStatus }),
  ]).then(() => undefined);
}
