import assert from "node:assert/strict"
import { createServer } from "node:http"
import { once } from "node:events"
import test from "node:test"

import { fetchModels } from "./models.mjs"

async function withServer(handler, run) {
  const server = createServer(handler)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const { port } = server.address()

  try {
    await run(`http://127.0.0.1:${port}/v1`)
  } finally {
    server.close()
    await once(server, "close")
  }
}

test("fetches unique model IDs from the authenticated OpenAI models endpoint", async () => {
  await withServer((req, res) => {
    assert.equal(req.url, "/v1/models")
    assert.equal(req.headers.authorization, "Bearer secret")
    res.setHeader("content-type", "application/json")
    res.end(JSON.stringify({
      data: [
        { id: "gpt-6-luna" },
        { id: "provider/model-with/slash" },
        { id: "gpt-6-luna" },
        { id: " " },
        {},
      ],
    }))
  }, async (baseURL) => {
    assert.deepEqual(await fetchModels(`${baseURL}/`, "secret"), [
      "gpt-6-luna",
      "provider/model-with/slash",
    ])
  })
})

test("rejects failed or malformed model catalog responses", async (t) => {
  await t.test("non-success status", async () => {
    await withServer((_req, res) => {
      res.writeHead(503).end()
    }, async (baseURL) => {
      await assert.rejects(fetchModels(baseURL), /503/)
    })
  })

  await t.test("missing data list", async () => {
    await withServer((_req, res) => {
      res.setHeader("content-type", "application/json")
      res.end(JSON.stringify({ object: "list" }))
    }, async (baseURL) => {
      await assert.rejects(fetchModels(baseURL), /invalid model list/)
    })
  })
})
