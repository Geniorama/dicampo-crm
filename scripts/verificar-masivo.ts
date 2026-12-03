/**
 * Comprueba las acciones masivas de ADMIN contra la base de DATABASE_URL.
 * Crea registros con la marca ZZVERIF y los borra al terminar.
 *
 *   npx tsx scripts/verificar-masivo.ts
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { prisma } from "../src/server/db";
import { runBulkAction } from "../src/server/services/bulk";
import { bulkSchemas, type BulkEntity, type BulkInput } from "../src/server/validators/bulk";

const TAG = "ZZVERIF";

async function cleanup() {
  const products = { product: { flavor: { startsWith: TAG } } };
  await prisma.activity.deleteMany({ where: { subject: { startsWith: TAG } } });
  await prisma.stockMovement.deleteMany({ where: { variant: products } });
  await prisma.lot.deleteMany({ where: { variant: products } });
  await prisma.product.deleteMany({ where: { flavor: { startsWith: TAG } } });
  await prisma.client.deleteMany({ where: { businessName: { startsWith: TAG } } });
  await prisma.deliveryRoute.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function main() {
  await cleanup();
  const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN", active: true } });
  const actor = { id: admin.id, name: admin.name, email: admin.email, role: admin.role };

  const run = <E extends BulkEntity>(entity: E, input: Record<string, unknown>) =>
    runBulkAction(actor, entity, bulkSchemas[entity].parse(input) as BulkInput<E>);
  const outcomes = async (entity: BulkEntity, input: Record<string, unknown>) =>
    (await run(entity, input)).map((row) => row.outcome);

  // Clientes: sin historia se borra; con historia queda inactivo.
  const empty = await prisma.client.create({ data: { businessName: `${TAG} sin historia` } });
  const busy = await prisma.client.create({ data: { businessName: `${TAG} con historia` } });
  await prisma.activity.create({
    data: { type: "NOTA", subject: `${TAG} nota`, userId: admin.id, clientId: busy.id },
  });
  assert.deepEqual(await outcomes("clientes", { ids: [empty.id, busy.id], action: "estado", status: "ACTIVO" }), ["actualizado", "actualizado"]);
  assert.deepEqual(await outcomes("clientes", { ids: [empty.id, busy.id], action: "tipo", type: "OTRO" }), ["actualizado", "actualizado"]);
  assert.deepEqual(await outcomes("clientes", { ids: [empty.id, busy.id, "noexiste"], action: "borrar" }), ["borrado", "desactivado", "error"]);
  assert.equal((await prisma.client.findUniqueOrThrow({ where: { id: busy.id } })).status, "INACTIVO");

  // Productos y lotes.
  const product = (flavor: string, sku: string) =>
    prisma.product.create({
      data: {
        name: flavor,
        flavor,
        category: "PULPA",
        variants: { create: { sku, presentation: "KILO", netWeightG: 1000 } },
      },
      include: { variants: true },
    });
  const unused = await product(`${TAG} libre`, `${TAG}-1`);
  const stocked = await product(`${TAG} usado`, `${TAG}-2`);
  const list = await prisma.priceList.findFirstOrThrow();
  await prisma.priceListItem.create({
    data: { priceListId: list.id, variantId: stocked.variants[0].id, price: 10000, minQty: 1 },
  });
  const lot = (lotCode: string) =>
    prisma.lot.create({
      data: {
        variantId: stocked.variants[0].id,
        lotCode,
        productionDate: new Date("2026-01-01"),
        expiryDate: new Date("2030-01-01"),
        quantityInitial: 5,
        quantityAvailable: 5,
      },
    });
  const clean = await lot(`${TAG}-A`);
  const moved = await lot(`${TAG}-B`);
  await prisma.stockMovement.create({
    data: { type: "AJUSTE", variantId: stocked.variants[0].id, lotId: moved.id, quantity: 5, userId: admin.id },
  });

  assert.deepEqual(await outcomes("productos", { ids: [stocked.id], action: "precios", priceListId: list.id, percent: "10" }), ["actualizado"]);
  const price = await prisma.priceListItem.findFirstOrThrow({ where: { variantId: stocked.variants[0].id } });
  assert.equal(Number(price.price), 11000);

  assert.deepEqual(await outcomes("lotes", { ids: [clean.id], action: "bloquear" }), ["actualizado"]);
  assert.deepEqual(await outcomes("lotes", { ids: [clean.id], action: "desbloquear" }), ["actualizado"]);
  assert.deepEqual(await outcomes("lotes", { ids: [clean.id], action: "vencimiento", expiryDate: "2020-01-01" }), ["error"]);
  assert.deepEqual(await outcomes("lotes", { ids: [clean.id, moved.id], action: "borrar" }), ["borrado", "desactivado"]);
  assert.deepEqual(await outcomes("productos", { ids: [unused.id, stocked.id], action: "borrar" }), ["borrado", "desactivado"]);

  // Rutas.
  const route = await prisma.deliveryRoute.create({ data: { name: `${TAG} ruta`, date: new Date("2030-01-01") } });
  assert.deepEqual(await outcomes("rutas", { ids: [route.id], action: "vehiculo", vehicle: "Moto" }), ["actualizado"]);
  assert.deepEqual(await outcomes("rutas", { ids: [route.id], action: "borrar" }), ["borrado"]);

  // Usuarios: nadie se borra a sí mismo; con historia queda inactivo.
  const person = (name: string) =>
    prisma.user.create({ data: { name: `${TAG} ${name}`, email: `${TAG}.${name}@example.com`.toLowerCase() } });
  const fresh = await person("nuevo");
  const owner = await person("dueno");
  await prisma.client.update({ where: { id: busy.id }, data: { ownerId: owner.id } });
  assert.deepEqual(await outcomes("usuarios", { ids: [admin.id, fresh.id, owner.id], action: "borrar" }), ["error", "borrado", "desactivado"]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).active, true);

  // Quien no es ADMIN no entra.
  await assert.rejects(
    runBulkAction({ ...actor, role: "VENDEDOR" }, "clientes", { ids: [busy.id], action: "borrar" }),
  );

  console.log("Acciones masivas verificadas.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
  });
