/**
 * Comprueba "Eliminar definitivamente" y "Eliminar todo el módulo" contra la
 * base de DATABASE_URL. Crea lo suyo con la marca ZZVERIF y lo elimina con la
 * propia acción. **No lo corras contra producción**: la última comprobación
 * elimina todas las rutas.
 *
 *   npx tsx scripts/verificar-eliminar.ts
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { prisma } from "../src/server/db";
import { runBulkAction } from "../src/server/services/bulk";
import { registerLot } from "../src/server/services/inventory";
import { preparePurgeAll } from "../src/server/services/purge";
import { createQuote } from "../src/server/services/quotes";
import { createRoute, setRouteOrders } from "../src/server/services/routes";
import { bulkSchemas, type BulkEntity, type BulkInput } from "../src/server/validators/bulk";
import { lotCreateSchema } from "../src/server/validators/inventory";
import { quoteCreateSchema } from "../src/server/validators/quotes";
import { routeCreateSchema } from "../src/server/validators/routes";

const TAG = "ZZVERIF";

async function main() {
  if (/supabase|dicampo\.co/.test(process.env.DATABASE_URL ?? "")) {
    throw new Error("Esta verificación elimina rutas: no la corras contra una base real.");
  }
  // Restos de una corrida anterior que se cortó.
  await prisma.stockMovement.deleteMany({ where: { lot: { lotCode: { startsWith: TAG } } } });
  await prisma.lot.deleteMany({ where: { lotCode: { startsWith: TAG } } });

  const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN", active: true } });
  const actor = { id: admin.id, name: admin.name, email: admin.email, role: admin.role };
  const run = <E extends BulkEntity>(entity: E, input: Record<string, unknown>) =>
    runBulkAction(actor, entity, bulkSchemas[entity].parse(input) as BulkInput<E>);

  // Sin la palabra exacta, el servidor rechaza.
  assert.throws(() => bulkSchemas.clientes.parse({ ids: ["x"], action: "eliminar" }));
  assert.throws(() =>
    bulkSchemas.clientes.parse({ ids: ["x"], action: "eliminar", confirm: "eliminar" }),
  );
  const confirm = { action: "eliminar", confirm: "ELIMINAR" };

  // Un vendedor no puede, aunque llame al servicio directo.
  await assert.rejects(
    runBulkAction({ ...actor, role: "VENDEDOR" }, "clientes", {
      ids: ["x"],
      action: "eliminar",
      confirm: "ELIMINAR",
    }),
  );

  const list = await prisma.priceList.findFirstOrThrow({ where: { name: "Distribuidor" } });
  const variant = await prisma.productVariant.findFirstOrThrow({
    where: { presentation: "KILO", active: true, priceItems: { some: { priceListId: list.id } } },
  });
  const lot = await registerLot(
    actor,
    lotCreateSchema.parse({
      variantId: variant.id,
      lotCode: `${TAG}-L1`,
      productionDate: "2026-12-01",
      expiryDate: "2027-12-01",
      quantity: 100,
    }),
  );
  const balance = async () =>
    Number((await prisma.lot.findUniqueOrThrow({ where: { id: lot.id } })).quantityAvailable);

  const newClient = async (name: string) =>
    prisma.client.create({
      data: {
        businessName: `${TAG} ${name}`,
        ownerId: admin.id,
        priceListId: list.id,
        status: "ACTIVO",
        addresses: { create: { label: "Principal", address: "Cra 1 # 2-3", isPrimary: true } },
        contacts: { create: { firstName: "Contacto", phone: "3000000000", isPrimary: true } },
      },
    });
  const sell = async (clientId: string, kilos: number) =>
    createQuote(
      actor,
      quoteCreateSchema.parse({ clientId, items: [{ variantId: variant.id, quantity: kilos }] }),
    );

  // 1. Venta: eliminarla devuelve el inventario y se lleva el pedido.
  const c1 = await newClient("uno");
  const q1 = await sell(c1.id, 10);
  assert.equal(await balance(), 90);
  const orderId = (await prisma.quote.findUniqueOrThrow({ where: { id: q1.id } })).orderId!;
  assert.deepEqual((await run("cotizaciones", { ids: [q1.id], ...confirm })).map((r) => r.outcome), ["borrado"]);
  assert.equal(await balance(), 100);
  assert.equal(await prisma.order.count({ where: { id: orderId } }), 0);
  assert.equal(await prisma.stockMovement.count({ where: { orderId } }), 0);
  console.log("✓ venta eliminada, inventario devuelto");

  // 2. Producto con ventas: se rechaza.
  const q2 = await sell(c1.id, 8);
  const product = await prisma.product.findFirstOrThrow({ where: { variants: { some: { id: variant.id } } } });
  const blocked = await run("productos", { ids: [product.id], ...confirm });
  assert.equal(blocked[0].outcome, "error");
  console.log("✓ producto con ventas no se elimina:", blocked[0].message);

  // 3. Ruta con el pedido: la ruta se va, el pedido queda sin ruta.
  const order2 = (await prisma.quote.findUniqueOrThrow({ where: { id: q2.id } })).orderId!;
  const route = await createRoute(routeCreateSchema.parse({ name: `${TAG} ruta`, date: "2026-12-20" }));
  await setRouteOrders(route.id, { orderIds: [order2] });
  assert.deepEqual((await run("rutas", { ids: [route.id], ...confirm })).map((r) => r.outcome), ["borrado"]);
  const after = await prisma.order.findUniqueOrThrow({ where: { id: order2 } });
  assert.equal(after.routeId, null);
  console.log("✓ ruta eliminada, pedido conservado sin ruta");

  // 4. Cliente: se va con sus ventas, y el inventario vuelve.
  assert.equal(await balance(), 92);
  assert.deepEqual((await run("clientes", { ids: [c1.id], ...confirm })).map((r) => r.outcome), ["borrado"]);
  assert.equal(await balance(), 100);
  assert.equal(await prisma.order.count({ where: { clientId: c1.id } }), 0);
  assert.equal(await prisma.quote.count({ where: { id: q2.id } }), 0);
  console.log("✓ cliente eliminado con sus ventas");

  // 5. Pedido desde el tablero.
  const c2 = await newClient("dos");
  const q3 = await sell(c2.id, 8);
  const order3 = (await prisma.quote.findUniqueOrThrow({ where: { id: q3.id } })).orderId!;
  assert.deepEqual((await run("pedidos", { ids: [order3], ...confirm })).map((r) => r.outcome), ["borrado"]);
  assert.equal(await prisma.quote.count({ where: { id: q3.id } }), 0);
  assert.equal(await balance(), 100);
  console.log("✓ pedido eliminado con su venta");

  // 6. Producto sin ventas: se va con sus lotes y kardex.
  const extra = await prisma.product.create({
    data: {
      name: `${TAG} producto`,
      flavor: `${TAG} producto`,
      category: "PULPA",
      variants: { create: { sku: `${TAG}-K`, presentation: "KILO", netWeightG: 1000 } },
    },
    include: { variants: true },
  });
  await registerLot(
    actor,
    lotCreateSchema.parse({
      variantId: extra.variants[0].id,
      lotCode: `${TAG}-L2`,
      productionDate: "2026-12-01",
      expiryDate: "2027-12-01",
      quantity: 5,
    }),
  );
  assert.deepEqual((await run("productos", { ids: [extra.id], ...confirm })).map((r) => r.outcome), ["borrado"]);
  assert.equal(await prisma.lot.count({ where: { lotCode: `${TAG}-L2` } }), 0);
  console.log("✓ producto sin ventas eliminado con sus lotes");

  // 7. Todo el módulo de rutas, con una recurrente: no se regenera.
  await createRoute(
    routeCreateSchema.parse({ name: `${TAG} recurrente`, date: "2026-12-21", repeatWeekly: true }),
  );
  const all = await preparePurgeAll(actor, "rutas");
  assert.equal(await prisma.routeSchedule.count(), 0);
  const results = await run("rutas", { ids: all, ...confirm });
  assert.ok(results.every((r) => r.outcome === "borrado"));
  assert.equal(await prisma.deliveryRoute.count(), 0);
  console.log("✓ todo el módulo de rutas eliminado, sin programaciones");

  await run("clientes", { ids: [c2.id], ...confirm });
  await prisma.stockMovement.deleteMany({ where: { lotId: lot.id } });
  await prisma.lot.delete({ where: { id: lot.id } });
  console.log("Todo bien.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
