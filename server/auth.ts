import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto"
import type { AuthSession } from "../src/types/index.ts"

export const SESSION_COOKIE_NAME = "sipetri_session"
const SESSION_TTL_SECONDS = 12 * 60 * 60

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex")
  const derived = scryptSync(password, salt, 64).toString("hex")
  return `scrypt$${salt}$${derived}`
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$")
  if (parts.length !== 3 || parts[0] !== "scrypt") return false
  const [, salt, expectedHex] = parts
  if (!salt || !expectedHex) return false
  const expectedBuf = Buffer.from(expectedHex, "hex")
  const actualBuf = scryptSync(password, salt, expectedBuf.length)
  if (actualBuf.length !== expectedBuf.length) return false
  return timingSafeEqual(actualBuf, expectedBuf)
}

type SignedTokenPayload = {
  session: AuthSession
  iat: number
  exp: number
  tv?: number
}

export function signSessionToken(
  session: AuthSession,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  tokenVersion?: number,
): string {
  const tv =
    typeof tokenVersion === "number" && Number.isFinite(tokenVersion)
      ? tokenVersion
      : typeof session.tokenVersion === "number" && Number.isFinite(session.tokenVersion)
        ? session.tokenVersion
        : 1
  const normalizedSession: AuthSession = {
    ...session,
    tokenVersion: tv,
  }
  const payload: SignedTokenPayload = {
    session: normalizedSession,
    iat: nowSeconds,
    exp: nowSeconds + SESSION_TTL_SECONDS,
    tv,
  }
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  )
  const signature = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url")
  return `${encoded}.${signature}`
}

export function verifySessionToken(
  token: string | null | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): AuthSession | null {
  if (!token || !secret) return null
  const parts = token.split(".")
  if (parts.length !== 2) return null
  const [encoded, suppliedSig] = parts
  if (!encoded || !suppliedSig) return null

  const expectedSig = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url")
  const suppliedBuf = Buffer.from(suppliedSig, "utf8")
  const expectedBuf = Buffer.from(expectedSig, "utf8")
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return null
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<SignedTokenPayload>
    if (
      !parsed ||
      typeof parsed.exp !== "number" ||
      parsed.exp < nowSeconds ||
      !parsed.session ||
      typeof parsed.session.username !== "string"
    ) {
      return null
    }
    const tv =
      typeof parsed.tv === "number" && Number.isFinite(parsed.tv)
        ? parsed.tv
        : typeof parsed.session.tokenVersion === "number" &&
            Number.isFinite(parsed.session.tokenVersion)
          ? parsed.session.tokenVersion
          : 1
    return {
      ...parsed.session,
      tokenVersion: tv,
    }
  } catch {
    return null
  }
}

export function extractSessionToken(
  cookieHeader?: string,
  authHeader?: string,
): string | null {
  if (authHeader?.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim()
    if (bearer) return bearer
  }
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=")
    if (eqIndex < 0) continue
    const key = part.slice(0, eqIndex).trim()
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(eqIndex + 1).trim())
    }
  }
  return null
}

export function formatSessionCookie(
  token: string,
  secure: boolean,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): string {
  const flags = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, maxAgeSeconds)}`,
  ]
  if (secure) flags.push("Secure")
  return flags.join("; ")
}
