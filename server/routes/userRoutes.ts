import type { IncomingMessage, ServerResponse } from "node:http"
import type { ManagedUserAccount, OrgTier, UserRole } from "../../src/types/index.ts"
import { ORGANIZATION_NODES } from "../../src/utils/organizations.ts"
import { formatSessionCookie, signSessionToken } from "../auth.ts"
import {
  appendAuditLog,
  changeOwnPassword,
  createManagedUser,
  deleteManagedUser,
  listAuditLogs,
  listManagedUsers,
  updateManagedUser,
} from "../db.ts"
import {
  readJsonBody,
  sendJson,
} from "../middleware/http.ts"
import { requireVerifiedSession } from "./authRoutes.ts"
import type { ApiContext } from "./types.ts"

export function computeDynamicDescendantMap(
  users: Pick<ManagedUserAccount, "role" | "subUnit" | "parentUnit" | "active">[],
): Map<string, string[]> {
  const childrenByParent = new Map<string, Set<string>>()
  const canonicalByLower = new Map<string, string>()

  for (const node of ORGANIZATION_NODES) {
    canonicalByLower.set(node.id.toLowerCase(), node.id)
    for (const alias of node.aliases ?? []) {
      canonicalByLower.set(alias.toLowerCase(), node.id)
    }
  }
  for (const u of users) {
    if (u.role === "admin" || !u.active) continue
    const sub = (u.subUnit || "").trim()
    if (sub && !canonicalByLower.has(sub.toLowerCase())) {
      canonicalByLower.set(sub.toLowerCase(), sub)
    }
  }

  const addEdge = (parentRaw: string | null | undefined, childRaw: string) => {
    const child = canonicalByLower.get(childRaw.trim().toLowerCase()) ?? childRaw.trim()
    const parent = parentRaw
      ? canonicalByLower.get(parentRaw.trim().toLowerCase()) ?? parentRaw.trim()
      : ""
    if (!child || !parent || parent.toLowerCase() === child.toLowerCase()) return
    const key = parent.toLowerCase()
    const set = childrenByParent.get(key) ?? new Set<string>()
    set.add(child)
    childrenByParent.set(key, set)
  }

  for (const node of ORGANIZATION_NODES) {
    addEdge(node.parentId, node.id)
  }
  for (const u of users) {
    if (u.role === "admin" || !u.active) continue
    const sub = (u.subUnit || "").trim()
    if (!sub) continue
    addEdge(u.parentUnit, sub)
  }

  const result = new Map<string, string[]>()
  const allParents = new Set<string>([
    ...childrenByParent.keys(),
    "rektor",
  ])
  for (const rootLower of allParents) {
    const visited = new Set<string>([rootLower])
    const queue: string[] = [rootLower]
    const descendants: string[] = []
    while (queue.length > 0) {
      const cur = queue.shift()!
      for (const child of childrenByParent.get(cur) ?? []) {
        const cLower = child.toLowerCase()
        if (visited.has(cLower)) continue
        visited.add(cLower)
        descendants.push(child)
        queue.push(cLower)
      }
    }
    if (rootLower === "rektor") {
      // Rektor always oversees every active non-admin mapped unit as well
      for (const u of users) {
        if (u.role === "admin" || !u.active) continue
        const sub = (u.subUnit || "").trim()
        const canonical = canonicalByLower.get(sub.toLowerCase()) ?? sub
        if (!canonical) continue
        const cLower = canonical.toLowerCase()
        if (!visited.has(cLower)) {
          visited.add(cLower)
          descendants.push(canonical)
        }
      }
    }
    result.set(rootLower, descendants)
  }
  return result
}

export function enrichUsersWithDynamicMonitored<T extends ManagedUserAccount>(
  users: T[],
): T[] {
  const descMap = computeDynamicDescendantMap(users)
  return users.map((u) => {
    if (u.role !== "pimpinan" || !u.subUnit?.trim()) return u
    const dynamicSubs = descMap.get(u.subUnit.trim().toLowerCase()) ?? []
    if (dynamicSubs.length === 0) return u
    const merged = Array.from(
      new Set([...dynamicSubs, ...(u.monitoredSubUnits ?? [])]),
    )
    return { ...u, monitoredSubUnits: merged }
  })
}

export async function handleUserRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  // Safe public active directory for Login page picker (never exposes password hashes)
  if (method === "GET" && pathname === "/api/users/directory") {
    await ctx.ensureReady()
    const rawUsers = await listManagedUsers(ctx.pool, { activeOnly: true })
    const users = enrichUsersWithDynamicMonitored(rawUsers)
    sendJson(res, 200, {
      ok: true,
      total: users.length,
      users: users.map((u) => ({
        userId: u.userId,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        parentUnit: u.parentUnit,
        subUnit: u.subUnit,
        unitCode: u.unitCode,
        tier: u.tier,
        tierLabel: u.tierLabel,
        positionTitle: u.positionTitle,
        hierarchyPath: u.hierarchyPath,
        monitoredSubUnits: u.monitoredSubUnits,
      })),
    })
    return true
  }

  // Self-service password change for any authenticated user (Unit, Pimpinan, Admin)
  if (method === "POST" && pathname === "/api/auth/change-password") {
    const session = await requireVerifiedSession(req, res, ctx, {
      unauthenticatedMessage:
        "Sesi login diperlukan untuk mengganti kata sandi.",
    })
    if (!session) return true

    const body = (await readJsonBody(req)) as {
      currentPassword?: unknown
      newPassword?: unknown
    }
    const currentPassword =
      typeof body?.currentPassword === "string" ? body.currentPassword : ""
    const newPassword =
      typeof body?.newPassword === "string" ? body.newPassword : ""

    const result = await changeOwnPassword(
      ctx.pool,
      session.username,
      currentPassword,
      newPassword,
    )
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error })
      return true
    }

    const rotatedSession = {
      ...session,
      tokenVersion: result.tokenVersion,
    }
    const rotatedToken = signSessionToken(
      rotatedSession,
      ctx.config.auth.sessionSecret,
      undefined,
      result.tokenVersion,
    )
    res.setHeader(
      "Set-Cookie",
      formatSessionCookie(rotatedToken, ctx.config.auth.cookieSecure),
    )

    await appendAuditLog(ctx.pool, {
      action: "password_changed",
      entityType: "user",
      entityId: session.username,
      actorUsername: session.username,
      actorName: session.displayName,
      actorRole: session.role,
      summary: `Akun @${session.username} (${session.displayName}) memperbarui kata sandi dan mencabut sesi perangkat lain.`,
      details: { revokedOtherSessions: true, tokenVersion: result.tokenVersion },
    }).catch(() => {})

    sendJson(res, 200, {
      ok: true,
      session: rotatedSession,
      token: rotatedToken,
      tokenVersion: result.tokenVersion,
      revokedOtherSessions: true,
      message:
        "Kata sandi berhasil diperbarui. Sesi login di perangkat atau browser lain telah dicabut.",
    })
    return true
  }

  // Admin Audit Logs
  if (pathname === "/api/admin/audit-logs") {
    const session = await requireVerifiedSession(req, res, ctx, {
      requireAdmin: true,
      forbiddenMessage: "Akses ditolak. Log audit hanya dapat diakses oleh Admin.",
    })
    if (!session) return true

    if (method === "GET") {
      const rawLimit = Number.parseInt(url.searchParams.get("limit") || "100", 10)
      const logs = await listAuditLogs(
        ctx.pool,
        Number.isFinite(rawLimit) ? rawLimit : 100,
      )
      sendJson(res, 200, { ok: true, total: logs.length, logs })
      return true
    }

    if (method === "POST") {
      const body = (await readJsonBody(req)) as {
        action?: unknown
        entityType?: unknown
        entityId?: unknown
        summary?: unknown
        details?: unknown
      }
      const action = typeof body?.action === "string" ? body.action.trim() : ""
      const entityType =
        typeof body?.entityType === "string" ? body.entityType.trim() : "system"
      const entityId =
        typeof body?.entityId === "string" ? body.entityId.trim() : ""
      const summary =
        typeof body?.summary === "string" ? body.summary.trim() : ""
      if (!action || !summary) {
        sendJson(res, 400, {
          ok: false,
          error: "Data audit tidak lengkap.",
        })
        return true
      }
      const log = await appendAuditLog(ctx.pool, {
        action,
        entityType,
        entityId,
        actorUsername: session.username,
        actorName: session.displayName,
        actorRole: session.role,
        summary,
        details:
          body?.details && typeof body.details === "object"
            ? (body.details as Record<string, unknown>)
            : {},
      })
      sendJson(res, 201, { ok: true, log })
      return true
    }
  }

  // Admin User Management CRUD
  if (
    pathname === "/api/admin/users" ||
    pathname.startsWith("/api/admin/users/")
  ) {
    const session = await requireVerifiedSession(req, res, ctx, {
      requireAdmin: true,
      forbiddenMessage:
        "Akses ditolak. Manajemen akun hanya dapat diakses oleh Admin.",
    })
    if (!session) return true

    if (method === "GET" && pathname === "/api/admin/users") {
      const rawUsers = await listManagedUsers(ctx.pool)
      const users = enrichUsersWithDynamicMonitored(rawUsers)
      sendJson(res, 200, { ok: true, total: users.length, users })
      return true
    }

    if (method === "POST" && pathname === "/api/admin/users") {
      const body = (await readJsonBody(req)) as Record<string, unknown>
      try {
        const created = await createManagedUser(ctx.pool, {
          username: typeof body?.username === "string" ? body.username : "",
          password: typeof body?.password === "string" ? body.password : "",
          role:
            body?.role === "admin" || body?.role === "pimpinan"
              ? (body.role as UserRole)
              : "staff",
          displayName:
            typeof body?.displayName === "string" ? body.displayName : "",
          parentUnit:
            typeof body?.parentUnit === "string" ? body.parentUnit : undefined,
          subUnit: typeof body?.subUnit === "string" ? body.subUnit : undefined,
          unitCode:
            typeof body?.unitCode === "string" ? body.unitCode : undefined,
          tier:
            body?.tier === 1 || body?.tier === 2 || body?.tier === 3
              ? (body.tier as OrgTier)
              : undefined,
          tierLabel:
            typeof body?.tierLabel === "string" ? body.tierLabel : undefined,
          positionTitle:
            typeof body?.positionTitle === "string"
              ? body.positionTitle
              : undefined,
          hierarchyPath: Array.isArray(body?.hierarchyPath)
            ? body.hierarchyPath.filter(
                (v): v is string => typeof v === "string",
              )
            : undefined,
          monitoredSubUnits: Array.isArray(body?.monitoredSubUnits)
            ? body.monitoredSubUnits.filter(
                (v): v is string => typeof v === "string",
              )
            : undefined,
          active: typeof body?.active === "boolean" ? body.active : true,
        })

        await appendAuditLog(ctx.pool, {
          action: "user_created",
          entityType: "user",
          entityId: created.username,
          actorUsername: session.username,
          actorName: session.displayName,
          actorRole: session.role,
          summary: `Admin membuat akun @${created.username} (${created.displayName}, peran ${created.role}, unit ${created.subUnit || "-"}).`,
          details: { role: created.role, subUnit: created.subUnit },
        }).catch(() => {})

        sendJson(res, 201, { ok: true, user: created })
      } catch (err: unknown) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
      return true
    }

    let decodedUsername = ""
    try {
      decodedUsername = decodeURIComponent(
        pathname.slice("/api/admin/users/".length),
      )
    } catch {
      sendJson(res, 400, { ok: false, error: "Username akun tidak valid." })
      return true
    }
    const targetUsername = decodedUsername.trim().toLowerCase()
    if (!targetUsername) {
      sendJson(res, 400, { ok: false, error: "Username akun tidak valid." })
      return true
    }

    if (method === "PUT") {
      const body = (await readJsonBody(req)) as Record<string, unknown>
      if (
        targetUsername === session.username.toLowerCase() &&
        body?.active === false
      ) {
        sendJson(res, 400, {
          ok: false,
          error: "Anda tidak dapat menonaktifkan akun Admin yang sedang digunakan.",
        })
        return true
      }

      try {
        const updated = await updateManagedUser(ctx.pool, targetUsername, {
          displayName:
            typeof body?.displayName === "string"
              ? body.displayName
              : undefined,
          role:
            body?.role === "admin" ||
            body?.role === "pimpinan" ||
            body?.role === "staff"
              ? (body.role as UserRole)
              : undefined,
          parentUnit:
            typeof body?.parentUnit === "string" ? body.parentUnit : undefined,
          subUnit: typeof body?.subUnit === "string" ? body.subUnit : undefined,
          unitCode:
            typeof body?.unitCode === "string" ? body.unitCode : undefined,
          tier:
            body?.tier === 1 || body?.tier === 2 || body?.tier === 3
              ? (body.tier as OrgTier)
              : undefined,
          tierLabel:
            typeof body?.tierLabel === "string" ? body.tierLabel : undefined,
          positionTitle:
            typeof body?.positionTitle === "string"
              ? body.positionTitle
              : undefined,
          hierarchyPath: Array.isArray(body?.hierarchyPath)
            ? body.hierarchyPath.filter(
                (v): v is string => typeof v === "string",
              )
            : undefined,
          monitoredSubUnits: Array.isArray(body?.monitoredSubUnits)
            ? body.monitoredSubUnits.filter(
                (v): v is string => typeof v === "string",
              )
            : undefined,
          active: typeof body?.active === "boolean" ? body.active : undefined,
          newPassword:
            typeof body?.newPassword === "string"
              ? body.newPassword
              : undefined,
        })

        const resetFlag =
          typeof body?.newPassword === "string" && body.newPassword.length >= 6
        await appendAuditLog(ctx.pool, {
          action: resetFlag ? "user_password_reset" : "user_updated",
          entityType: "user",
          entityId: updated.username,
          actorUsername: session.username,
          actorName: session.displayName,
          actorRole: session.role,
          summary: resetFlag
            ? `Admin mereset kata sandi dan memperbarui akun @${updated.username} (${updated.displayName}).`
            : `Admin memperbarui akun @${updated.username} (${updated.displayName}, status ${updated.active ? "Aktif" : "Nonaktif"}).`,
          details: { active: updated.active, role: updated.role },
        }).catch(() => {})

        sendJson(res, 200, { ok: true, user: updated })
      } catch (err: unknown) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
      return true
    }

    if (method === "DELETE") {
      if (targetUsername === session.username.toLowerCase()) {
        sendJson(res, 400, {
          ok: false,
          error: "Akun Admin yang sedang login tidak dapat dihapus.",
        })
        return true
      }

      const result = await deleteManagedUser(ctx.pool, targetUsername)
      if (!result.deleted) {
        sendJson(res, 404, {
          ok: false,
          error: `Akun "@${targetUsername}" tidak ditemukan.`,
        })
        return true
      }

      await appendAuditLog(ctx.pool, {
        action: "user_deleted",
        entityType: "user",
        entityId: targetUsername,
        actorUsername: session.username,
        actorName: session.displayName,
        actorRole: session.role,
        summary: `Admin menghapus akun @${targetUsername} (${result.account?.displayName || targetUsername}).`,
        details: {
          subUnit: result.account?.subUnit ?? "",
          role: result.account?.role ?? "",
        },
      }).catch(() => {})

      sendJson(res, 200, {
        ok: true,
        deleted: true,
        username: targetUsername,
      })
      return true
    }
  }

  return false
}
