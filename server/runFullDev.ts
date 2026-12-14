import { spawn } from "node:child_process"
import { resolve } from "node:path"

const nodeBin = process.execPath
const viteCli = resolve(process.cwd(), "node_modules", "vite", "bin", "vite.js")
const apiEntry = resolve(process.cwd(), "server", "index.ts")

const apiProc = spawn(nodeBin, [apiEntry], {
  stdio: "inherit",
  env: process.env,
})

const webProc = spawn(nodeBin, [viteCli], {
  stdio: "inherit",
  env: process.env,
})

function shutdown() {
  if (!apiProc.killed) apiProc.kill()
  if (!webProc.killed) webProc.kill()
}

process.on("SIGINT", () => {
  shutdown()
  process.exit(0)
})

process.on("SIGTERM", () => {
  shutdown()
  process.exit(0)
})

apiProc.on("exit", (code) => {
  if (code && code !== 0) {
    console.error(`[SIPETRI] Server API berhenti dengan kode ${code}`)
  }
})

webProc.on("exit", (code) => {
  shutdown()
  process.exit(code ?? 0)
})
