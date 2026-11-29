const fs = require("node:fs")
const { PrismaClient } = require("@prisma/client")

const envText = fs.readFileSync(".env", "utf8")
const directLine = envText.split(/\r?\n/).find((line) => /^DIRECT_URL=/.test(line))
if (!directLine) throw new Error("DIRECT_URL is missing")
const directUrl = directLine
  .slice(directLine.indexOf("=") + 1)
  .trim()
  .replace(/^["']|["']$/g, "")

const prisma = new PrismaClient({ datasources: { db: { url: directUrl } } })

prisma
  .$queryRawUnsafe("SELECT 1 AS ok")
  .then(() => console.log("DIRECT_QUERY_OK"))
  .catch((error) => {
    const message = String(error?.message ?? error).replace(
      /postgres(?:ql)?:\/\/\S+/gi,
      "[redacted]"
    )
    console.error("DIRECT_QUERY_FAILED", error?.code ?? "", message)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
