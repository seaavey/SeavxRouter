/**
 * Browser tab title for an admin page: `Seavx - <page>` or, on a provider
 * detail route, `Seavx - Providers - <provider>`. The provider name shown
 * here is already formatted for display (see formatProviderName).
 */
export default function documentTitle(page: string, providerName?: string): string {
  return providerName ? `Seavx - ${page} - ${providerName}` : `Seavx - ${page}`
}
