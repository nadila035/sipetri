// Netlify-only adapter for the temporary SIPETRI deployment.
//
// The application itself stays platform-neutral: Vite serves the frontend and
// api/index.mjs (generated from server/vercelEntry.ts) exposes the existing
// Node.js IncomingMessage/ServerResponse handler. This file only translates
// Netlify Functions' Web Request/Response objects to that handler and back.
// It is intentionally kept on the netlify-sementara branch and is not needed
// by BPTI's own Node.js server deployment.

import { EventEmitter } from "node:events"
import { Readable } from "node:stream"

let handlerPromise = null

function setEnvDefault(name, value) {
  if (!process.env[name] || !String(process.env[name]).trim()) {
    process.env[name] = value
  }
}

function prepareEnvironment(requestUrl) {
  // The existing config uses this flag to select serverless behaviour,
  // including SSE snapshots that end instead of holding a function open.
  process.env.SIPETRI_SERVERLESS = "true"
  setEnvDefault("NODE_ENV", "production")

  // Netlify serves the site over HTTPS. Without this, the existing config
  // only enables Secure cookies automatically on Vercel.
  setEnvDefault("COOKIE_SECURE", "true")

  // Same-origin requests are already accepted by the API. These defaults
  // also make the public origin explicit for integration/webhook helpers.
  setEnvDefault("PUBLIC_APP_URL", requestUrl.origin)
  const origins = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
  if (!origins.includes(requestUrl.origin)) {
    origins.push(requestUrl.origin)
    process.env.ALLOWED_ORIGINS = origins.join(",")
  }
}

async function loadApplicationHandler(requestUrl) {
  prepareEnvironment(requestUrl)
  if (!handlerPromise) {
    handlerPromise = import("../../api/index.mjs").then((module) => {
      if (typeof module.default !== "function") {
        throw new Error("api/index.mjs tidak mengekspor handler default")
      }
      return module.default
    })
  }
  return handlerPromise
}

function normalizeApiPath(url) {
  const pathname = url.pathname
  const functionPrefix = "/.netlify/functions/api"

  if (pathname === functionPrefix || pathname === `${functionPrefix}/`) {
    return "/api"
  }
  if (pathname.startsWith(`${functionPrefix}/`)) {
    return `/api/${pathname.slice(functionPrefix.length + 1)}`
  }
  return pathname
}

function headersToNodeObject(headers, url, context) {
  const result = {}
  for (const [name, value] of headers.entries()) {
    result[name.toLowerCase()] = value
  }

  // Headers.entries() may combine Cookie values. getSetCookie is not a
  // request API, but preserving the raw cookie header is important for auth.
  const cookie = headers.get("cookie")
  if (cookie) result.cookie = cookie

  result.host = url.host
  result["x-forwarded-host"] = url.host
  result["x-forwarded-proto"] = url.protocol.replace(/:$/, "")
  if (context?.ip && !result["x-forwarded-for"]) {
    result["x-forwarded-for"] = context.ip
  }
  return result
}

function createNodeRequest(request, context) {
  const url = new URL(request.url)
  const method = (request.method || "GET").toUpperCase()
  const hasBody = method !== "GET" && method !== "HEAD" && request.body
  const stream = hasBody ? Readable.fromWeb(request.body) : Readable.from([])

  stream.method = method
  stream.url = `${normalizeApiPath(url)}${url.search}`
  stream.headers = headersToNodeObject(request.headers, url, context)
  stream.httpVersion = "1.1"
  stream.httpVersionMajor = 1
  stream.httpVersionMinor = 1
  stream.socket = {
    remoteAddress: context?.ip || "unknown",
    encrypted: url.protocol === "https:",
  }
  stream.connection = stream.socket
  stream.complete = !hasBody
  return { req: stream, url }
}

function chunkToUint8Array(chunk, encoding) {
  if (chunk === undefined || chunk === null) return null
  if (typeof chunk === "string") {
    return new TextEncoder().encode(
      encoding && encoding !== "utf8" && encoding !== "utf-8"
        ? Buffer.from(chunk, encoding).toString("utf8")
        : chunk,
    )
  }
  if (Buffer.isBuffer(chunk)) return new Uint8Array(chunk)
  if (chunk instanceof Uint8Array) return chunk
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk)
  return new TextEncoder().encode(String(chunk))
}

class NodeResponseAdapter extends EventEmitter {
  constructor(onHeadersReady) {
    super()
    this.statusCode = 200
    this.statusMessage = undefined
    this.headersSent = false
    this.writableEnded = false
    this.writableFinished = false
    this.destroyed = false
    this._headers = new Map()
    this._onHeadersReady = onHeadersReady
    this._controller = null
    this._queuedChunks = []
    this._streamClosed = false

    this.body = new ReadableStream({
      start: (controller) => {
        this._controller = controller
        for (const chunk of this._queuedChunks) controller.enqueue(chunk)
        this._queuedChunks.length = 0
        if (this._streamClosed) controller.close()
      },
      cancel: () => {
        this.destroyed = true
        this.emit("close")
      },
    })
  }

  _markHeadersReady() {
    if (this.headersSent) return
    this.headersSent = true
    this._onHeadersReady()
  }

  setHeader(name, value) {
    const key = String(name).toLowerCase()
    const values = (Array.isArray(value) ? value : [value]).map(String)
    this._headers.set(key, { name: String(name), values })
    return this
  }

  appendHeader(name, value) {
    const key = String(name).toLowerCase()
    const existing = this._headers.get(key)
    const values = (Array.isArray(value) ? value : [value]).map(String)
    if (existing) existing.values.push(...values)
    else this._headers.set(key, { name: String(name), values })
    return this
  }

  getHeader(name) {
    const entry = this._headers.get(String(name).toLowerCase())
    if (!entry) return undefined
    return entry.values.length === 1 ? entry.values[0] : [...entry.values]
  }

  getHeaders() {
    const result = {}
    for (const [key, entry] of this._headers) {
      result[key] = entry.values.length === 1 ? entry.values[0] : [...entry.values]
    }
    return result
  }

  getHeaderNames() {
    return [...this._headers.keys()]
  }

  hasHeader(name) {
    return this._headers.has(String(name).toLowerCase())
  }

  removeHeader(name) {
    this._headers.delete(String(name).toLowerCase())
    return this
  }

  writeHead(statusCode, statusMessageOrHeaders, maybeHeaders) {
    this.statusCode = statusCode
    let headers = maybeHeaders
    if (typeof statusMessageOrHeaders === "string") {
      this.statusMessage = statusMessageOrHeaders
    } else if (statusMessageOrHeaders) {
      headers = statusMessageOrHeaders
    }

    if (Array.isArray(headers)) {
      for (let i = 0; i + 1 < headers.length; i += 2) {
        this.appendHeader(headers[i], headers[i + 1])
      }
    } else if (headers && typeof headers === "object") {
      for (const [name, value] of Object.entries(headers)) {
        if (value !== undefined) this.setHeader(name, value)
      }
    }
    this._markHeadersReady()
    return this
  }

  flushHeaders() {
    this._markHeadersReady()
  }

  write(chunk, encoding, callback) {
    let enc = encoding
    let cb = callback
    if (typeof encoding === "function") {
      cb = encoding
      enc = undefined
    }
    if (this.writableEnded || this.destroyed) {
      const error = new Error("write after end")
      if (cb) cb(error)
      else this.emit("error", error)
      return false
    }

    this._markHeadersReady()
    const bytes = chunkToUint8Array(chunk, enc)
    if (bytes && bytes.byteLength > 0) {
      if (this._controller) this._controller.enqueue(bytes)
      else this._queuedChunks.push(bytes)
    }
    if (cb) queueMicrotask(() => cb())
    return true
  }

  end(chunk, encoding, callback) {
    let data = chunk
    let enc = encoding
    let cb = callback
    if (typeof chunk === "function") {
      cb = chunk
      data = undefined
    } else if (typeof encoding === "function") {
      cb = encoding
      enc = undefined
    }

    if (!this.writableEnded) {
      if (data !== undefined && data !== null) this.write(data, enc)
      this._markHeadersReady()
      this.writableEnded = true
      this.writableFinished = true
      this._streamClosed = true
      if (this._controller) {
        try {
          this._controller.close()
        } catch {
          // The client may already have cancelled the response stream.
        }
      }
      this.emit("finish")
      this.emit("close")
    }
    if (cb) queueMicrotask(() => cb())
    return this
  }

  destroy(error) {
    if (this.destroyed) return this
    this.destroyed = true
    this.writableEnded = true
    this._streamClosed = true
    if (this._controller) {
      try {
        if (error) this._controller.error(error)
        else this._controller.close()
      } catch {
        // Ignore an already-cancelled stream.
      }
    }
    if (error) this.emit("error", error)
    this.emit("close")
    return this
  }

  cork() {}
  uncork() {}
  setTimeout() { return this }
  addTrailers() {}
}

function toWebResponse(nodeResponse, method) {
  const headers = new Headers()
  for (const [key, entry] of nodeResponse._headers) {
    // Hop-by-hop headers are owned by Netlify's HTTP layer.
    if (key === "connection" || key === "transfer-encoding") continue
    for (const value of entry.values) headers.append(entry.name, value)
  }

  const noBody =
    method === "HEAD" ||
    nodeResponse.statusCode === 204 ||
    nodeResponse.statusCode === 304
  if (noBody) headers.delete("content-length")

  return new Response(noBody ? null : nodeResponse.body, {
    status: nodeResponse.statusCode,
    statusText: nodeResponse.statusMessage,
    headers,
  })
}

export function createNetlifyHandler(applicationHandler) {
  return async function netlifyHandler(request, context = {}) {
    const { req, url } = createNodeRequest(request, context)
    let resolveHeaders
    const headersReady = new Promise((resolve) => {
      resolveHeaders = resolve
    })
    const res = new NodeResponseAdapter(resolveHeaders)

    const abort = () => {
      req.emit("close")
      if (!res.writableEnded) res.destroy()
    }
    if (request.signal) {
      if (request.signal.aborted) abort()
      else request.signal.addEventListener("abort", abort, { once: true })
    }

    let handlerSettled = false
    const handlerPromise = Promise.resolve()
      .then(() => applicationHandler(req, res))
      .then(() => {
        handlerSettled = true
        // SSE handlers register a client, flush headers, then return while
        // keeping the response open. In serverless mode SIPETRI sends a
        // snapshot and ends, but this also avoids hanging if a stream is
        // intentionally left open.
        if (!res.headersSent && !res.writableEnded) {
          res.statusCode = 500
          res.setHeader("Content-Type", "application/json; charset=utf-8")
          res.end(JSON.stringify({
            ok: false,
            error: "Handler API selesai tanpa mengirim respons.",
          }))
        } else {
          resolveHeaders()
        }
      })
      .catch((error) => {
        handlerSettled = true
        console.error("[SIPETRI Netlify adapter] Handler error:", error)
        if (!res.headersSent && !res.writableEnded) {
          res.statusCode = 500
          res.setHeader("Content-Type", "application/json; charset=utf-8")
          res.setHeader("Cache-Control", "no-store")
          res.end(JSON.stringify({
            ok: false,
            error: "Terjadi kesalahan pada layanan API.",
          }))
        } else if (!res.writableEnded) {
          res.destroy(error instanceof Error ? error : new Error(String(error)))
        }
        resolveHeaders()
      })
      .finally(() => {
        if (request.signal) request.signal.removeEventListener("abort", abort)
      })

    // Return as soon as headers/first body chunk are ready. Waiting for the
    // handler promise here would break streaming/SSE responses.
    await Promise.race([headersReady, handlerPromise])
    void handlerSettled
    void url
    return toWebResponse(res, req.method)
  }
}

export default async function handler(request, context) {
  const url = new URL(request.url)
  const applicationHandler = await loadApplicationHandler(url)
  return createNetlifyHandler(applicationHandler)(request, context)
}
