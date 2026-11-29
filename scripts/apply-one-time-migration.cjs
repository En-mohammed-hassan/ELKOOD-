const crypto = require("node:crypto")
const fs = require("node:fs")
const { PrismaClient } = require("@prisma/client")

const migrationName = "20261124000000_one_time_reservation_patient"
const migrationPath = `prisma/migrations/${migrationName}/migration.sql`

function readEnvValue(name) {
  const envText = fs.readFileSync(".env", "utf8")
  const line = envText.split(/\r?\n/).find((entry) => entry.startsWith(`${name}=`))
  if (!line) throw new Error(`${name} is missing`)
  return line
    .slice(line.indexOf("=") + 1)
    .trim()
    .replace(/^["']|["']$/g, "")
}

const migrationBytes = fs.readFileSync(migrationPath)
const migrationSql = migrationBytes.toString("utf8")
const checksum = crypto.createHash("sha256").update(migrationBytes).digest("hex")
const prisma = new PrismaClient({
  datasources: { db: { url: readEnvValue("DATABASE_URL") } },
})

async function main() {
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRawUnsafe(
        "SELECT pg_advisory_xact_lock(hashtext('dental_portal_one_time_patient_migration'))"
      )

      const existing = await tx.$queryRawUnsafe(
        `SELECT "finished_at", "rolled_back_at"
         FROM "_prisma_migrations"
         WHERE "migration_name" = $1`,
        migrationName
      )
      if (existing.some((row) => row.finished_at && !row.rolled_back_at)) {
        return "already-applied"
      }
      if (existing.length > 0) {
        throw new Error("An unfinished migration record already exists")
      }

      const columns = await tx.$queryRawUnsafe(`
        SELECT "column_name"
        FROM "information_schema"."columns"
        WHERE "table_schema" = 'public'
          AND "table_name" = 'Reservation'
          AND "column_name" IN ('oneTimeName', 'oneTimePhone')
      `)
      if (columns.length > 0) {
        throw new Error("One-time patient columns already exist without a migration record")
      }

      await tx.$executeRawUnsafe(migrationSql)
      await tx.$executeRawUnsafe(
        `INSERT INTO "_prisma_migrations"
          ("id", "checksum", "migration_name", "started_at", "finished_at", "applied_steps_count")
         VALUES ($1, $2, $3, NOW(), NOW(), 1)`,
        crypto.randomUUID(),
        checksum,
        migrationName
      )
      return "applied"
    },
    { maxWait: 10_000, timeout: 30_000 }
  )

  console.log(`MIGRATION_${result.toUpperCase().replace("-", "_")}`)
}

main()
  .catch((error) => {
    console.error("MIGRATION_APPLY_FAILED", error?.code ?? "", String(error?.message ?? error))
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
