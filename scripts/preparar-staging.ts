import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { UserRole } from "../src/generated/prisma/enums";
import { AGENT_USER_EMAIL, AGENT_USER_NAME } from "../src/lib/agent";

/**
 * Prepara la base de staging en cada build de `develop` (ver netlify.toml).
 *
 * - Siempre: asegura el admin de pruebas (SEED_ADMIN_EMAIL/PASSWORD) y el
 *   usuario del agente IA. No siembra catálogo, zonas ni precios: staging
 *   arranca en blanco para probar desde cero.
 * - Con `STAGING_VACIAR=si`: antes de eso VACÍA todas las tablas de `public`
 *   (menos el historial de migraciones). Se activa la variable en Netlify,
 *   se despliega una vez y se vuelve a quitar.
 *
 * Salvaguardas: solo corre en el build de la rama `develop` y se niega a
 * tocar la base de producción.
 */

const PRODUCTION_PROJECT_REF = "ptalkyjnaewdiucncekk";

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "";

function assertStaging() {
  if (process.env.BRANCH !== "develop") {
    throw new Error(`Solo corre en el build de develop (BRANCH=${process.env.BRANCH ?? "?"}).`);
  }
  for (const url of [process.env.DIRECT_URL, process.env.DATABASE_URL]) {
    if (url?.includes(PRODUCTION_PROJECT_REF)) {
      throw new Error("La base configurada es la de producción: no se toca.");
    }
  }
  if (!connectionString) throw new Error("Falta DIRECT_URL / DATABASE_URL.");
}

async function main() {
  assertStaging();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    if (process.env.STAGING_VACIAR === "si") {
      const tables = await prisma.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
      if (tables.length > 0) {
        const list = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
        await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
      }
      console.log(`Staging vaciado: ${tables.length} tablas en blanco.`);
    }

    const adminEmail = process.env.SEED_ADMIN_EMAIL;
    const adminPassword = process.env.SEED_ADMIN_PASSWORD;
    if (!adminEmail || !adminPassword) {
      throw new Error("Faltan SEED_ADMIN_EMAIL y SEED_ADMIN_PASSWORD.");
    }
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: { role: UserRole.ADMIN, active: true },
      create: {
        email: adminEmail,
        name: process.env.SEED_ADMIN_NAME ?? "Administrador",
        passwordHash: await bcrypt.hash(adminPassword, 10),
        role: UserRole.ADMIN,
      },
    });
    await prisma.user.upsert({
      where: { email: AGENT_USER_EMAIL },
      update: { role: UserRole.AGENTE_IA, passwordHash: null },
      create: { email: AGENT_USER_EMAIL, name: AGENT_USER_NAME, role: UserRole.AGENTE_IA },
    });
    console.log(`Usuarios de staging listos: ${adminEmail} y el agente IA.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
