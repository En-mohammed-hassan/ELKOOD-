import { cookies, headers } from "next/headers"
import { NextResponse } from "next/server"

import { STATS_UNLOCK_COOKIE, verifyStatsUnlockToken } from "@/lib/auth/stats-unlock"
import { getSession } from "@/lib/auth/session"

export async function isStatsUnlocked(): Promise<boolean> {
  const session = await getSession()
  if (!session || (session.role !== "ADMIN" && session.role !== "SECRETARY")) return false
  const requestHeaders = await headers()
  if (requestHeaders.has("authorization")) {
    const mobileToken = requestHeaders.get("x-stats-token")
    return mobileToken ? verifyStatsUnlockToken(mobileToken, session.sub) : false
  }
  const jar = await cookies()
  const token = jar.get(STATS_UNLOCK_COOKIE)?.value
  if (!token) return false
  return verifyStatsUnlockToken(token, session.sub)
}

export async function requireStatsUnlockApi(): Promise<NextResponse | null> {
  const unlocked = await isStatsUnlocked()
  if (!unlocked) {
    return NextResponse.json({ message: "Stats locked", code: "STATS_LOCKED" }, { status: 403 })
  }
  return null
}
