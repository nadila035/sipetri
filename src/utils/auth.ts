import type {
  AppNotification,
  AuthAccountSummary,
  AuthSession,
  HistoryRecord,
  LoginResult,
} from "../types/index.ts"
import {
  getDescendantUnitIds,
  getHierarchyPath,
  getOrganizationNode,
  isLeaderUnit,
  ORGANIZATION_NODES,
  resolveOrganization,
} from "./organizations.ts"

export const AUTH_STORAGE_KEY = "sipetri-auth-session-v1"

const ADMIN_ACCOUNTS: Record<string, AuthAccountSummary> = {
  admin: {
    userId: "admin",
    username: "admin",
    displayName: "Admin",
    role: "admin",
    parentUnit: "",
    subUnit: "",
    unitCode: "ADM",
    tier: 2,
    tierLabel: "Admin",
    positionTitle: "Admin",
    hierarchyPath: ["Admin"],
    monitoredSubUnits: ORGANIZATION_NODES.map((n) => n.id),
  },
  renbang: {
    userId: "renbang",
    username: "renbang",
    displayName: "Admin",
    role: "admin",
    parentUnit: "",
    subUnit: "",
    unitCode: "ADM",
    tier: 2,
    tierLabel: "Admin",
    positionTitle: "Admin",
    hierarchyPath: ["Admin"],
    monitoredSubUnits: ORGANIZATION_NODES.map((n) => n.id),
  },
  "admin.prp": {
    userId: "admin",
    username: "admin",
    displayName: "Admin",
    role: "admin",
    parentUnit: "",
    subUnit: "",
    unitCode: "ADM",
    tier: 2,
    tierLabel: "Admin",
    positionTitle: "Admin",
    hierarchyPath: ["Admin"],
    monitoredSubUnits: ORGANIZATION_NODES.map((n) => n.id),
  },
}

function formatAccountDisplayName(
  node: (typeof ORGANIZATION_NODES)[number],
  isLeader: boolean,
): string {
  if (!isLeader) return node.id
  if (node.id === "Rektor") return "Rektor"
  if (/^WR\s+(I|II|III|IV)$/i.test(node.id)) return node.positionTitle
  return `${node.positionTitle} ${node.id}`
}

export const UNIT_ACCOUNTS: AuthAccountSummary[] = ORGANIZATION_NODES.map(
  (node) => {
    const monitoredSubUnits = getDescendantUnitIds(node.id)
    const isLeader = isLeaderUnit(node.id)
    const parentUnit = node.parentId ?? node.id
    return {
      userId: `${isLeader ? "pimpinan" : "unit"}-${node.username}`,
      username: node.username,
      displayName: formatAccountDisplayName(node, isLeader),
      role: isLeader ? "pimpinan" : "staff",
      parentUnit,
      subUnit: node.id,
      unitCode: node.officialCode,
      tier: node.tier,
      tierLabel: node.tierLabel,
      positionTitle: node.positionTitle,
      hierarchyPath: getHierarchyPath(node.id),
      monitoredSubUnits,
    }
  },
)

const UNIT_ACCOUNT_BY_USERNAME = new Map<string, AuthAccountSummary>()
for (const acc of UNIT_ACCOUNTS) {
  const node = getOrganizationNode(acc.subUnit)
  const keys = new Set<string>([
    acc.username,
    acc.subUnit.toLowerCase(),
    `unit.${acc.username}`,
    `staf.${acc.username}`,
    `unit-${acc.username}`,
    `pimpinan.${acc.username}`,
    `pimpinan-${acc.username}`,
    ...(node?.aliases ?? []).flatMap((a) => [
      a.toLowerCase(),
      `unit.${a.toLowerCase()}`,
      `pimpinan.${a.toLowerCase()}`,
    ]),
  ])
  for (const key of keys) {
    if (!UNIT_ACCOUNT_BY_USERNAME.has(key)) {
      UNIT_ACCOUNT_BY_USERNAME.set(key, acc)
    }
  }
}

export function listUnitAccounts(): AuthAccountSummary[] {
  return UNIT_ACCOUNTS
}

export function listLeaderAccounts(): AuthAccountSummary[] {
  return UNIT_ACCOUNTS.filter((acc) => acc.role === "pimpinan")
}

export function listStaffUnitAccounts(): AuthAccountSummary[] {
  return UNIT_ACCOUNTS.filter((acc) => acc.role === "staff")
}

export function resolveAccountPreview(
  rawUsername: string,
): AuthAccountSummary | null {
  const cleaned = rawUsername.trim().toLowerCase()
  if (!cleaned) return null
  if (ADMIN_ACCOUNTS[cleaned]) return ADMIN_ACCOUNTS[cleaned]
  return UNIT_ACCOUNT_BY_USERNAME.get(cleaned) ?? null
}

export function resolveUnitAccountByCode(
  rawUsername: string,
): AuthAccountSummary | null {
  const cleaned = rawUsername.trim().toLowerCase()
  if (!cleaned) return null
  return UNIT_ACCOUNT_BY_USERNAME.get(cleaned) ?? null
}

export function getRoleDisplayLabel(
  role: AuthSession["role"],
  hasSubordinates = true,
): string {
  if (role === "admin") return "Admin"
  if (role === "pimpinan") {
    return hasSubordinates
      ? "Pimpinan / Induk Unit (Isi & Pantau Bawahan)"
      : "Pimpinan Unit Mandiri"
  }
  return "Unit Kerja / Pelaksana"
}

export function formatSessionUnitLabel(session: AuthSession | null): string {
  if (!session) return "Belum masuk"
  if (session.role === "admin") return "Admin"
  if (session.hierarchyPath && session.hierarchyPath.length > 1) {
    return session.hierarchyPath.join(" > ")
  }
  if (session.parentUnit && session.subUnit) {
    return session.parentUnit === session.subUnit
      ? session.subUnit
      : `${session.parentUnit} · ${session.subUnit}`
  }
  return session.subUnit || session.parentUnit || session.displayName
}

export interface AuthAdapter {
  login(username: string, password: string): Promise<LoginResult> | LoginResult
  getSession(): AuthSession | null
  saveSession(session: AuthSession): boolean
  clearSession(options?: { skipServerCall?: boolean }): void
}

export function authenticateCredentials(
  usernameInput: string,
  passwordInput: string,
  nowIso = new Date().toISOString(),
): LoginResult {
  const normalizedUser = usernameInput.trim().toLowerCase()
  if (!normalizedUser || !passwordInput) {
    return {
      ok: false,
      error: "Masukkan username dan kata sandi terlebih dahulu.",
    }
  }

  const adminMatch = ADMIN_ACCOUNTS[normalizedUser]
  if (adminMatch) {
    return {
      ok: true,
      session: {
        ...adminMatch,
        loggedInAt: nowIso,
      },
    }
  }

  if (
    normalizedUser === "unit" ||
    normalizedUser === "staff" ||
    normalizedUser === "staf" ||
    normalizedUser === "pimpinan"
  ) {
    return {
      ok: false,
      error:
        "Pilih atau ketik kode akun spesifik sesuai unit atau jabatan Anda (contoh Pimpinan: rektor, wr1, pma, fket; Unit & Prodi: bpk, baum, bpti, s1-ti).",
    }
  }

  const matchedUnit = UNIT_ACCOUNT_BY_USERNAME.get(normalizedUser)
  if (matchedUnit) {
    return {
      ok: true,
      session: {
        ...matchedUnit,
        loggedInAt: nowIso,
      },
    }
  }

  return {
    ok: false,
    error: "Username atau kata sandi tidak sesuai.",
  }
}

export function parseStoredSession(raw: string | null): AuthSession | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<AuthSession> | null
    if (!parsed || typeof parsed !== "object") return null
    if (
      typeof parsed.userId !== "string" ||
      !parsed.userId.trim() ||
      typeof parsed.username !== "string" ||
      !parsed.username.trim() ||
      typeof parsed.displayName !== "string" ||
      !parsed.displayName.trim() ||
      typeof parsed.parentUnit !== "string" ||
      typeof parsed.subUnit !== "string" ||
      typeof parsed.loggedInAt !== "string"
    ) {
      return null
    }

    const uname = parsed.username.trim().toLowerCase()
    const rawMeta = parsed as Record<string, unknown>
    const preservedServerAuth = Boolean(rawMeta.serverAuthenticated)
    const preservedTokenVersion =
      typeof rawMeta.tokenVersion === "number" ? rawMeta.tokenVersion : undefined
    const preservedCreatedAt =
      typeof rawMeta.createdAt === "string" && rawMeta.createdAt.trim()
        ? rawMeta.createdAt
        : undefined
    const preservedUserId =
      typeof parsed.userId === "string" && parsed.userId.trim()
        ? parsed.userId.trim()
        : uname

    const adminMatch = ADMIN_ACCOUNTS[uname]
    if (adminMatch) {
      if (parsed.role !== "admin") return null
      return {
        ...adminMatch,
        userId: preservedUserId || adminMatch.userId,
        displayName: parsed.displayName || adminMatch.displayName,
        loggedInAt: parsed.loggedInAt,
        ...(preservedTokenVersion !== undefined
          ? { tokenVersion: preservedTokenVersion }
          : {}),
        ...(preservedCreatedAt ? { createdAt: preservedCreatedAt } : {}),
        ...(preservedServerAuth ? { serverAuthenticated: true } : {}),
      }
    }

    const unitMatch = UNIT_ACCOUNT_BY_USERNAME.get(uname)
    if (unitMatch) {
      if (parsed.role !== "staff" && parsed.role !== "pimpinan") return null
      const parsedSub = parsed.subUnit.trim().toLowerCase()
      const parsedParent = parsed.parentUnit.trim().toLowerCase()
      const expectedSub = unitMatch.subUnit.toLowerCase()
      const expectedParent = unitMatch.parentUnit.toLowerCase()
      if (parsedSub !== expectedSub) return null
      if (parsedParent !== expectedParent && parsedParent !== expectedSub) {
        return null
      }
      return {
        ...unitMatch,
        userId: preservedUserId || unitMatch.userId,
        displayName: parsed.displayName || unitMatch.displayName,
        ...(Array.isArray(parsed.monitoredSubUnits) &&
        parsed.monitoredSubUnits.length > 0
          ? { monitoredSubUnits: parsed.monitoredSubUnits }
          : {}),
        loggedInAt: parsed.loggedInAt,
        ...(preservedTokenVersion !== undefined
          ? { tokenVersion: preservedTokenVersion }
          : {}),
        ...(preservedCreatedAt ? { createdAt: preservedCreatedAt } : {}),
        ...(preservedServerAuth ? { serverAuthenticated: true } : {}),
      }
    }

    if (
      parsed.role === "admin" ||
      parsed.role === "pimpinan" ||
      parsed.role === "staff"
    ) {
      const reservedGeneric = new Set(["unit", "staff", "staf", "pimpinan"])
      const isServerCustom = Boolean(
        (parsed as Record<string, unknown>).serverAuthenticated,
      )
      if (
        isServerCustom &&
        !reservedGeneric.has(uname) &&
        (parsed.role === "admin" || Boolean(parsed.subUnit.trim()))
      ) {
        return {
          userId: parsed.userId,
          username: uname,
          displayName: parsed.displayName,
          role: parsed.role,
          parentUnit: parsed.parentUnit || parsed.subUnit || "ITPLN",
          subUnit: parsed.subUnit,
          unitCode: parsed.unitCode,
          tier: parsed.tier,
          tierLabel: parsed.tierLabel,
          positionTitle: parsed.positionTitle,
          hierarchyPath: parsed.hierarchyPath,
          monitoredSubUnits: parsed.monitoredSubUnits,
          loggedInAt: parsed.loggedInAt,
          ...(preservedTokenVersion !== undefined
            ? { tokenVersion: preservedTokenVersion }
            : {}),
          ...(preservedCreatedAt ? { createdAt: preservedCreatedAt } : {}),
          serverAuthenticated: true,
        }
      }
    }

    return null
  } catch {
    return null
  }
}

const AUTH_REQUEST_TIMEOUT_MS = 12_000

function translateAuthFetchError(error: unknown): string {
  if (error instanceof Error && error.name === "AbortError") {
    return "Koneksi ke server melebihi batas waktu (12 detik). Periksa jaringan lalu coba masuk lagi."
  }
  return "Tidak dapat terhubung ke server autentikasi. Pastikan koneksi internet aktif lalu coba lagi."
}

export const browserAuthAdapter: AuthAdapter = {
  async login(username: string, password: string): Promise<LoginResult> {
    if (!username.trim() || !password) {
      return {
        ok: false,
        error: "Masukkan username dan kata sandi terlebih dahulu.",
      }
    }
    if (typeof fetch === "function") {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), AUTH_REQUEST_TIMEOUT_MS)
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ username, password }),
          signal: controller.signal,
        })
        clearTimeout(timer)
        if (res.ok) {
          const body = (await res.json()) as {
            ok?: boolean
            session?: AuthSession
          }
          if (body?.ok && body.session) {
            const enrichedSession = {
              ...body.session,
              serverAuthenticated: true,
            } as AuthSession
            if (!this.saveSession(enrichedSession)) {
              return {
                ok: false,
                error:
                  "Sesi tidak dapat disimpan karena penyimpanan browser tidak tersedia.",
              }
            }
            return { ok: true, session: enrichedSession }
          }
          return {
            ok: false,
            error: "Respons server masuk tidak valid. Silakan coba lagi.",
          }
        }
        if (
          res.status === 400 ||
          res.status === 401 ||
          res.status === 403 ||
          res.status === 429
        ) {
          const body = (await res.json().catch(() => null)) as {
            error?: string
          } | null
          return {
            ok: false,
            error: body?.error || "Username atau kata sandi tidak sesuai.",
          }
        }
        if (res.status >= 500) {
          const body = (await res.json().catch(() => null)) as {
            error?: string
            detail?: string
          } | null
          return {
            ok: false,
            error:
              body?.error ||
              "Server database sedang mengalami gangguan sementara. Silakan coba beberapa detik lagi.",
          }
        }
        // Only fall back to offline demo auth when backend API endpoint is absent (404 static preview).
        if (res.status !== 404) {
          return {
            ok: false,
            error: `Gagal masuk ke server (kode ${res.status}). Silakan coba lagi.`,
          }
        }
      } catch (err: unknown) {
        clearTimeout(timer)
        if (err instanceof Error && err.name === "AbortError") {
          return { ok: false, error: translateAuthFetchError(err) }
        }
        const isLocalDevHost =
          typeof window !== "undefined" &&
          (window.location.hostname === "localhost" ||
            window.location.hostname === "127.0.0.1")
        if (!isLocalDevHost) {
          return { ok: false, error: translateAuthFetchError(err) }
        }
      }
    }

    const result = authenticateCredentials(username, password)
    if (!result.ok) return result
    if (!this.saveSession(result.session)) {
      return {
        ok: false,
        error:
          "Sesi tidak dapat disimpan karena penyimpanan browser tidak tersedia.",
      }
    }
    return result
  },
  getSession(): AuthSession | null {
    try {
      if (typeof sessionStorage !== "undefined") {
        const tabSession = parseStoredSession(
          sessionStorage.getItem(AUTH_STORAGE_KEY),
        )
        if (tabSession) return tabSession
      }
    } catch {
      // Abaikan jika sessionStorage tidak tersedia.
    }
    try {
      const localSession = parseStoredSession(
        localStorage.getItem(AUTH_STORAGE_KEY),
      )
      if (localSession && typeof sessionStorage !== "undefined") {
        try {
          sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(localSession))
        } catch {
          // Abaikan jika sessionStorage dibatasi.
        }
      }
      return localSession
    } catch {
      return null
    }
  },
  saveSession(session: AuthSession): boolean {
    const serialized = JSON.stringify(session)
    let savedAny = false
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(AUTH_STORAGE_KEY, serialized)
        savedAny = true
      }
    } catch {
      // Abaikan jika sessionStorage tidak tersedia.
    }
    try {
      localStorage.setItem(AUTH_STORAGE_KEY, serialized)
      savedAny = true
    } catch {
      // Abaikan jika localStorage tidak tersedia.
    }
    return savedAny
  },
  clearSession(options?: { skipServerCall?: boolean }): void {
    if (!options?.skipServerCall && typeof fetch === "function") {
      fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      }).catch(() => {})
    }
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(AUTH_STORAGE_KEY)
      }
    } catch {
      // Abaikan jika sessionStorage dinonaktifkan.
    }
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY)
    } catch {
      // Abaikan jika localStorage dinonaktifkan.
    }
  },
}

export function getSessionLockedOrganization(session: AuthSession | null): {
  unit: string
  subUnit: string
  unitLabel: string
} {
  if (!session || session.role === "admin") {
    return { unit: "", subUnit: "", unitLabel: "Admin" }
  }
  const unit = session.parentUnit
  const subUnit = session.subUnit || session.parentUnit
  const unitLabel =
    unit && subUnit && unit !== subUnit ? `${unit} · ${subUnit}` : subUnit || unit
  return { unit, subUnit, unitLabel }
}

function resolveCanonicalRecordSubUnit(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit">,
): string {
  const resolved = resolveOrganization(record)
  if (resolved) return resolved.subUnit.toLowerCase()
  return (record.subUnit || record.unit || "").trim().toLowerCase()
}

export function recordBelongsToSession(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit">,
  session: AuthSession | null,
): boolean {
  if (!session) return false
  if (session.role === "admin") return true
  if (!session.subUnit?.trim()) return false
  const canonicalSession =
    getOrganizationNode(session.subUnit)?.id.toLowerCase() ??
    session.subUnit.trim().toLowerCase()
  return resolveCanonicalRecordSubUnit(record) === canonicalSession
}

export function recordBelongsToMonitoredChild(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit" | "status">,
  session: AuthSession | null,
): boolean {
  if (!session || session.role !== "pimpinan") return false
  if (record.status === "Draf") return false
  const canonicalSession =
    getOrganizationNode(session.subUnit)?.id.toLowerCase() ??
    (session.subUnit || "").trim().toLowerCase()
  const recSub = resolveCanonicalRecordSubUnit(record)
  if (!recSub || recSub === canonicalSession) return false
  if (canonicalSession === "rektor") return true

  const monitored = Array.from(
    new Set([
      ...(session.monitoredSubUnits ?? []),
      ...getDescendantUnitIds(session.subUnit),
    ]),
  )
  if (monitored.length === 0) return false
  const monitoredLower = new Set(
    monitored.map((childId) =>
      (getOrganizationNode(childId)?.id ?? childId).trim().toLowerCase(),
    ),
  )
  if (monitoredLower.has(recSub)) return true
  if (record.parentUnit?.trim()) {
    const recParent = (
      getOrganizationNode(record.parentUnit)?.id ?? record.parentUnit
    )
      .trim()
      .toLowerCase()
    if (recParent === canonicalSession || monitoredLower.has(recParent)) {
      return true
    }
  }
  return false
}

export function canEditRecordForSession(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit">,
  session: AuthSession | null,
): boolean {
  return recordBelongsToSession(record, session)
}

export function canViewRecordForSession(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit" | "status">,
  session: AuthSession | null,
): boolean {
  if (!session) return false
  if (session.role === "admin") return true
  if (recordBelongsToSession(record, session)) return true
  return recordBelongsToMonitoredChild(record, session)
}

export function filterRecordsForSession(
  records: HistoryRecord[],
  session: AuthSession | null,
): HistoryRecord[] {
  if (!session) return []
  if (session.role === "admin") return records
  return records.filter((record) => recordBelongsToSession(record, session))
}

export function filterVisibleRecordsForSession(
  records: HistoryRecord[],
  session: AuthSession | null,
): HistoryRecord[] {
  if (!session) return []
  if (session.role === "admin") return records
  return records.filter((record) => canViewRecordForSession(record, session))
}

export function canNotificationReachSession(
  notification: AppNotification,
  session: AuthSession | null,
): boolean {
  if (!session) return false
  const effectiveChannel = session.role === "admin" ? "admin" : "staff"
  if (notification.recipient !== effectiveChannel) return false
  if (session.role === "admin") return true

  const subUnitUpper = (
    getOrganizationNode(session.subUnit)?.id || session.subUnit
  )
    .trim()
    .toUpperCase()
  if (!subUnitUpper) return false

  if (notification.targetUnit?.trim()) {
    const targetCanonical = (
      getOrganizationNode(notification.targetUnit)?.id ||
      notification.targetUnit
    )
      .trim()
      .toUpperCase()
    return targetCanonical === subUnitUpper
  }

  if (
    notification.targetScope &&
    notification.targetScope !== "all" &&
    Array.isArray(notification.targetUnits)
  ) {
    if (notification.targetUnits.length === 0) return false
    return notification.targetUnits.some((unitCode) => {
      const targetCanonical = (
        getOrganizationNode(unitCode)?.id || unitCode
      )
        .trim()
        .toUpperCase()
      return targetCanonical === subUnitUpper
    })
  }

  return true
}

export function getUserReadStorageKey(session: AuthSession | null): string {
  const key = (session?.username || session?.userId || "guest")
    .trim()
    .toLowerCase()
  return `sipetri-user-read-notifications-v1:${key}`
}

export function getSessionRoleSubtitle(
  session: Pick<AuthSession, "role" | "subUnit" | "positionTitle">,
): string {
  if (session.role === "admin") return "Admin"
  if (session.role === "pimpinan") {
    const subUnit = session.subUnit.trim()
    if (subUnit === "Rektor") return "Pimpinan Institusi"
    if (/^WR\s+(I|II|III|IV)$/i.test(subUnit)) return "Pimpinan Bidang"
    if (session.positionTitle === "Dekan") return "Pimpinan Fakultas"
    return "Pimpinan Unit"
  }
  return "Unit Pelapor"
}

const ROMAN_WR_MAP: Record<string, string> = {
  I: "1",
  II: "2",
  III: "3",
  IV: "4",
}

export function getUserInitials(
  input: string | Pick<AuthSession, "role" | "subUnit" | "displayName">,
): string {
  if (typeof input !== "string") {
    const subUnit = input.subUnit.trim()
    if (subUnit === "Rektor") return "RK"
    const wrMatch = subUnit.match(/^WR\s+(I|II|III|IV)$/i)
    if (wrMatch) {
      return `W${ROMAN_WR_MAP[wrMatch[1].toUpperCase()] ?? "R"}`
    }
    const prodiMatch = subUnit.match(/^PRODI\s+(?:S[123]|D[34])-(.+)$/i)
    if (prodiMatch) {
      const code = prodiMatch[1].replace(/[^a-z0-9]/gi, "").slice(0, 2)
      if (code) return code.toUpperCase()
    }
    if (subUnit) {
      const code = subUnit.replace(/[^a-z0-9]/gi, "").slice(0, 2)
      if (code) return code.toUpperCase()
    }
    return getUserInitials(input.displayName)
  }

  const trimmed = input.trim()
  if (/^rektor(?:\s+rektor)?$/i.test(trimmed)) return "RK"
  const wrNameMatch = trimmed.match(/^Wakil Rektor\s+(I|II|III|IV)\b/i)
  if (wrNameMatch) {
    return `W${ROMAN_WR_MAP[wrNameMatch[1].toUpperCase()] ?? "R"}`
  }

  const words = trimmed
    .replace(/[()/.-]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(
      (w) =>
        ![
          "unit",
          "direktur",
          "dekan",
          "kepala",
          "manajer",
          "prodi",
          "s1",
          "s2",
          "s3",
          "d3",
          "d4",
        ].includes(w.toLowerCase()),
    )
  if (words.length === 0) return "UN"
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return `${words[0][0]}${words[1][0]}`.toUpperCase()
}
