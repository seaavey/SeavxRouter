export async function fetchModels(baseURL, apiKey = "") {
  const url = `${baseURL.replace(/\/+$/, "")}/models`
  const headers = apiKey ? { authorization: `Bearer ${apiKey}` } : {}
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) {
    throw new Error(`SeavxRouter model sync failed: HTTP ${response.status}`)
  }

  const body = await response.json()
  if (!Array.isArray(body?.data)) {
    throw new Error("SeavxRouter model sync failed: invalid model list")
  }

  return [...new Set(body.data
    .map((model) => typeof model?.id === "string" ? model.id.trim() : "")
    .filter(Boolean))]
}
