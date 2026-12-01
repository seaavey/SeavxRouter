import { Model, Plugin, Provider } from "@opencode/plugin"

import { fetchModels } from "./models.mjs"

const providerID = Provider.ID.make("seavxrouter")
const baseURL = (process.env.SEAVXROUTER_BASE_URL || "http://127.0.0.1:20128/v1").replace(/\/+$/, "")
const apiKey = process.env.SEAVXROUTER_API_KEY || ""

function modelInfo(id: string) {
  return {
    ...Model.Info.default(providerID, Model.ID.make(id)),
    name: id,
  }
}

export default Plugin.define({
  id: "seavxrouter",
  async setup(ctx) {
    const source = { models: [] as ReturnType<typeof modelInfo>[] }

    await ctx.provider.transform((editor) => {
      editor.add({
        info: {
          ...Provider.Info.empty(providerID),
          name: "SeavxRouter",
          activation: "enabled",
          package: "@opencode/ai/providers/openai-compatible",
          settings: {
            baseURL,
            ...(apiKey ? { apiKey } : {}),
          },
        },
        models: source.models,
      })
    })

    const refresh = async () => {
      try {
        source.models = (await fetchModels(baseURL, apiKey)).map(modelInfo)
        await ctx.provider.reload()
      } catch (error) {
        console.warn("SeavxRouter model sync failed; keeping the last model list", error)
      }
    }

    await refresh()
    const timer = setInterval(() => void refresh(), 30_000)
    return () => clearInterval(timer)
  },
})
