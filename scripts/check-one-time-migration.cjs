const fs = require("node:fs")
const { PrismaClient } = require("@prisma/client")

function readEnvValue(name) {
  const envText = fs.readFileSync(".env", "utf8")
  const line = envText.split(/\r?\n/).find((entry) => entry.startsWith(`${name}=`))
  if (!line) throw new Error(`${name} is missing`)
  return line
    .slice(line.indexOf("=") + 1)
    .trim()
    .replace(/^["']|["']$/g, "")
}

const prisma = new PrismaClient({
  datasources: { db: { url: readEnvValue("DATABASE_URL") } },
})

async function main() {
  await prisma.$queryRawUnsafe("SELECT 1")
  const columns = await prisma.$queryRawUnsafe(`
    SELECT "column_name"
    FROM "information_schema"."columns"
    WHERE "table_schema" = 'public'
      AND "table_name" = 'Reservation'
      AND "column_name" IN ('oneTimeName', 'oneTimePhone')
    ORDER BY "column_name"
  `)
  const migrations = await prisma.$queryRawUnsafe(`
    SELECT "migration_name", "finished_at", "rolled_back_at"
    FROM "_prisma_migrations"
    WHERE "migration_name" = '20261124000000_one_time_reservation_patient'
  `)
  console.log(
    JSON.stringify({
      runtimeConnectionWorks: true,
      columns: columns.map((row) => row.column_name),
      migrationRecorded: migrations.length > 0,
      migrationFinished: Boolean(migrations[0]?.finished_at),
      migrationRolledBack: Boolean(migrations[0]?.rolled_back_at),
    })
  )
}

main()
  .catch((error) => {
    console.error("MIGRATION_STATE_CHECK_FAILED", error?.code ?? "", String(error?.message ?? error))
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
