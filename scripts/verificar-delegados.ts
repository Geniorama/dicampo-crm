/**
 * Comprueba los vendedores delegados contra la base de DATABASE_URL: un
 * VENDEDOR delegado de un cliente le vende, la venta queda a nombre del
 * responsable y él la ve; otro vendedor no. Crea registros con la marca
 * ZZVERIF y los borra al terminar. Solo contra una base local o de pruebas.
 *
 *   npx tsx scripts/verificar-delegados.ts
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { prisma } from "../src/server/db";
import type { SessionUser } from "../src/server/guards";
import { updateClient } from "../src/server/services/clients";
import { registerLot } from "../src/server/services/inventory";
import { createQuote, getQuote, listQuotes, prepareQuote } from "../src/server/services/quotes";
import { getOrder } from "../src/server/services/orders";
import { listOrderBoard } from "../src/server/services/order-board";
import { quoteListQuerySchema } from "../src/server/validators/quotes";
import { orderBoardQuerySchema } from "../src/server/validators/order-board";

const TAG = "ZZVERIF";

async function cleanup() {
  const clients = { client: { businessName: { startsWith: TAG } } };
  const quotes = await prisma.quote.findMany({ where: clients, select: { orderId: true } });
  const orderIds = quotes.map((q) => q.orderId).filter((id): id is string => Boolean(id));
  await prisma.quote.deleteMany({ where: clients });
  await prisma.stockMovement.deleteMany({ where: { OR: [{ orderId: { in: orderIds } }, { lot: { lotCode: { startsWith: TAG } } }] } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await prisma.lot.deleteMany({ where: { lotCode: { startsWith: TAG } } });
  await prisma.activity.deleteMany({ where: clients });
  await prisma.contact.deleteMany({ where: clients });
  await prisma.clientAddress.deleteMany({ where: clients });
  await prisma.client.deleteMany({ where: { businessName: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { name: { startsWith: TAG } } });
}

const asSession = (u: { id: string; name: string; email: string; role: SessionUser["role"] }) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
});

async function main() {
  await cleanup();
  const admin = asSession(
    await prisma.user.findFirstOrThrow({ where: { role: "ADMIN", active: true } }),
  );
  const mkSeller = (n: string) =>
    prisma.user.create({
      data: { name: `${TAG} ${n}`, email: `${n.toLowerCase()}@zzverif.test`, role: "VENDEDOR" },
    });
  const karen = asSession(await mkSeller("Karen"));
  const fabian = asSession(await mkSeller("Fabian"));
  const otro = asSession(await mkSeller("Otro"));

  // Cliente de Karen con historia (no es "nuevo": no recibe el 15 %).
  const client = await prisma.client.create({
    data: {
      businessName: `${TAG} Secam`,
      status: "ACTIVO",
      ownerId: karen.id,
      baseOrderCount: 3,
      addresses: { create: { label: "Principal", address: "Calle 1", isPrimary: true } },
    },
  });

  const variant = await prisma.productVariant.findFirstOrThrow({
    where: { active: true, priceItems: { some: {} } },
  });
  await registerLot(admin, {
    variantId: variant.id,
    lotCode: `${TAG}-L1`,
    productionDate: new Date("2026-12-01"),
    expiryDate: new Date("2027-12-01"),
    quantity: 100,
  });
  const items = [{ variantId: variant.id, quantity: 10, discount: 0 }];

  // 1. Sin delegación, Fabián no le vende.
  await assert.rejects(prepareQuote(fabian, { clientId: client.id, items }), /cartera/);

  // 2. Solo ADMIN delega.
  await assert.rejects(updateClient(karen, client.id, { salesDelegateIds: [fabian.id] }), /administrador/);
  await updateClient(admin, client.id, { salesDelegateIds: [fabian.id] });

  // 3. Delegado: la venta queda a nombre de Karen, aunque pida otro asesor o el suyo.
  const prepared = await prepareQuote(fabian, { clientId: client.id, items });
  assert.equal(prepared.sellerId, karen.id);
  assert.equal((await prepareQuote(fabian, { clientId: client.id, items, sellerId: fabian.id })).sellerId, karen.id);
  await assert.rejects(prepareQuote(fabian, { clientId: client.id, items, sellerId: otro.id }), /responsable/);

  const quote = await createQuote(fabian, { clientId: client.id, items });
  const saved = await prisma.quote.findUniqueOrThrow({
    where: { id: quote.id },
    select: { sellerId: true, order: { select: { id: true, sellerId: true } } },
  });
  assert.equal(saved.sellerId, karen.id);
  assert.equal(saved.order?.sellerId, karen.id);

  // 4. Fabián y Karen la ven; otro vendedor no.
  await getQuote(fabian, quote.id);
  await getQuote(karen, quote.id);
  await getOrder(fabian, saved.order!.id);
  await assert.rejects(getQuote(otro, quote.id), /no es tuya/);
  await assert.rejects(getOrder(otro, saved.order!.id), /no es tuyo/);
  const query = quoteListQuerySchema.parse({});
  assert.ok((await listQuotes(fabian, query)).items.some((q) => q.id === quote.id));
  assert.ok(!(await listQuotes(otro, query)).items.some((q) => q.id === quote.id));
  const boardQuery = orderBoardQuerySchema.parse({});
  assert.ok(JSON.stringify(await listOrderBoard(fabian, boardQuery)).includes(saved.order!.id));
  assert.ok(!JSON.stringify(await listOrderBoard(otro, boardQuery)).includes(saved.order!.id));

  // 5. Karen sigue vendiendo a su nombre; quitar la delegación la corta.
  assert.equal((await prepareQuote(karen, { clientId: client.id, items })).sellerId, karen.id);
  await updateClient(admin, client.id, { salesDelegateIds: [] });
  await assert.rejects(prepareQuote(fabian, { clientId: client.id, items }), /cartera/);

  // 6. Un responsable inactivo no recibe ventas del delegado.
  await updateClient(admin, client.id, { salesDelegateIds: [fabian.id] });
  await prisma.user.update({ where: { id: karen.id }, data: { active: false } });
  await assert.rejects(prepareQuote(fabian, { clientId: client.id, items }), /no está activo/);

  // 7. Un delegado debe ser vendedor activo.
  await assert.rejects(updateClient(admin, client.id, { salesDelegateIds: [admin.id] }), /vendedores activos/);

  console.log("Vendedores delegados: todo OK");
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
