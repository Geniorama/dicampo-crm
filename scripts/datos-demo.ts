/**
 * Datos de ejemplo para revisar todos los módulos en desarrollo. Todo es
 * ficticio. Solo corre contra una base LOCAL terminada en "_dev" y sin
 * clientes. Requiere antes la semilla y el catálogo:
 *
 *   npm run db:deploy && npm run db:seed
 *   npx tsx scripts/cargar-catalogo.ts --aplicar
 *   npx tsx scripts/datos-demo.ts
 *
 * Escribe a través de los servicios, así que los datos respetan las mismas
 * reglas que la aplicación (FEFO, saldos, cartera, rutas).
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "../src/server/db";
import type { SessionUser } from "../src/server/guards";
import { addAddress, addContact, createClient } from "../src/server/services/clients";
import { recordMessage, setConsent } from "../src/server/services/conversations";
import { upsertGoal } from "../src/server/services/goals";
import { registerLot, registerReturn, registerSample } from "../src/server/services/inventory";
import { changeOrderStatus, importHistoricalOrder } from "../src/server/services/orders";
import { changeOpportunityStage, createActivity, createOpportunity } from "../src/server/services/pipeline";
import { registerBatch } from "../src/server/services/production";
import { createPurchase } from "../src/server/services/purchases";
import { changeQuoteStatus, createQuote } from "../src/server/services/quotes";
import {
  changeRouteStatus,
  createRoute,
  markArrival,
  registerDelivery,
  registerFailedDelivery,
  setRouteOrders,
} from "../src/server/services/routes";
import { takeConversation } from "../src/server/services/supervision";
import { addressCreateSchema, clientCreateSchema, contactCreateSchema } from "../src/server/validators/clients";
import { messageSchema, consentSchema } from "../src/server/validators/conversations";
import { goalUpsertSchema } from "../src/server/validators/goals";
import { lotCreateSchema, returnSchema, sampleSchema } from "../src/server/validators/inventory";
import { historicalOrderSchema, orderStatusChangeSchema } from "../src/server/validators/orders";
import { activityCreateSchema, opportunityCreateSchema, opportunityStageSchema } from "../src/server/validators/pipeline";
import { batchCreateSchema } from "../src/server/validators/production";
import { purchaseCreateSchema } from "../src/server/validators/purchases";
import { quoteCreateSchema, quoteStatusChangeSchema } from "../src/server/validators/quotes";
import {
  deliveryFailureSchema,
  deliveryProofSchema,
  routeCreateSchema,
  routeOrdersSchema,
  routeStatusSchema,
} from "../src/server/validators/routes";
import { AGENT_USER_EMAIL } from "../src/lib/agent";
import { LOCALITIES } from "../src/lib/localities";
import { DeliveryFailReason, UserRole } from "../src/generated/prisma/enums";

const PASSWORD = "Demo2026*";
const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
const dateKey = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(daysFromNow(days));
const monthKey = (offset: number) => {
  const [year, month] = dateKey(0).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
};

function assertDevDatabase() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || !url.pathname.endsWith("_dev")) {
    throw new Error("Los datos de ejemplo solo se cargan en una base local terminada en _dev.");
  }
}

const session = (user: { id: string; name: string; email: string; role: UserRole }): SessionUser => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
});

async function main() {
  assertDevDatabase();
  if ((await prisma.client.count()) > 0) {
    throw new Error("La base ya tiene clientes: los datos de ejemplo van sobre una base nueva.");
  }

  // ── Usuarios ───────────────────────────────────────────────
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const person = async (email: string, name: string, role: UserRole, sells: boolean) =>
    session(
      await prisma.user.upsert({
        where: { email },
        update: {},
        create: { email, name, role, passwordHash, canBeSeller: sells, inSalesTeam: sells },
      }),
    );
  const admin = await person("admin@demo.local", "Ana Administradora", "ADMIN", true);
  const sellers = [
    await person("ventas1@demo.local", "Carlos Vendedor", "VENDEDOR", true),
    await person("ventas2@demo.local", "Laura Vendedora", "VENDEDOR", true),
  ];
  await person("bodega@demo.local", "Beto Bodega", "BODEGA", false);
  const driver = await person("despacho@demo.local", "Diego Repartidor", "DESPACHO", false);
  await person("compras@demo.local", "Sofía Compras", "COMPRAS", false);
  const agent = session(await prisma.user.findUniqueOrThrow({ where: { email: AGENT_USER_EMAIL } }));

  // ── Materia prima, producción e inventario ─────────────────
  const products = await prisma.product.findMany({
    where: { active: true },
    include: { variants: { where: { active: true } } },
    orderBy: { name: "asc" },
  });
  const fruits = [...new Set(products.map((product) => product.baseFruit ?? product.flavor))];
  for (const [index, fruit] of fruits.entries()) {
    await createPurchase(admin, purchaseCreateSchema.parse({
      date: dateKey(-20 - (index % 10)),
      fruit,
      supplier: ["Plaza Abastos Demo", "Finca La Prueba", "Frutas Ejemplo SAS"][index % 3],
      kg: 300 + index * 15,
      baseCost: (300 + index * 15) * (3200 + (index % 5) * 400),
    }));
  }
  for (const [index, product] of products.entries()) {
    for (const variant of product.variants) {
      if (variant.presentation === "KILO") {
        const publicKg = 180 + (index % 4) * 20;
        await registerBatch(admin, batchCreateSchema.parse({
          productId: product.id,
          variantId: variant.id,
          date: dateKey(-10 - (index % 5)),
          fruitKg: Math.round(publicKg * 1.8),
          publicKg,
          bulkKg: 20,
          expiryDate: dateKey(340),
        }));
      } else {
        await registerLot(admin, lotCreateSchema.parse({
          variantId: variant.id,
          lotCode: `DEMO-${variant.sku}`,
          productionDate: dateKey(-8),
          expiryDate: dateKey(200),
          quantity: 150,
        }));
      }
    }
  }
  const kilos = products.flatMap((product) => product.variants.filter((v) => v.presentation === "KILO"));
  const lotFor = (index: number, code: string, produced: number, expires: number, quantity: number) =>
    registerLot(admin, lotCreateSchema.parse({
      variantId: kilos[index].id,
      lotCode: code,
      productionDate: dateKey(produced),
      expiryDate: dateKey(expires),
      quantity,
    }));
  await lotFor(0, "DEMO-POR-VENCER", -340, 12, 25);
  await lotFor(1, "DEMO-VENCIDO", -400, -5, 8);
  await registerSample(admin, sampleSchema.parse({ variantId: kilos[2].id, quantity: 3, reason: "Muestra a prospecto" }));
  await registerReturn(admin, returnSchema.parse({ variantId: kilos[3].id, quantity: 2, condition: "DANADA", reason: "Empaque roto" }));

  // ── Clientes, contactos y sedes ────────────────────────────
  const priceLists = await prisma.priceList.findMany({ where: { active: true } });
  const zones = await prisma.deliveryZone.findMany();
  const names = [
    "Panadería El Trigal", "Frutería La Cosecha", "Restaurante Sazón Criolla", "Café Montaña",
    "Comidas Rápidas El Paso", "Jugos Doña Marta", "Pastelería Dulce Nube", "Asadero Los Primos",
    "Cafetería Central", "Frutería Tropical", "Restaurante Mar y Leña", "Panadería San Jorge",
    "Heladería Polar", "Bistró La Esquina", "Salsamentaria El Buen Gusto",
  ];
  const types = ["PANADERIA", "FRUTERIA", "RESTAURANTE", "CAFETERIA", "COMIDAS_RAPIDAS"];
  const clients: { id: string; addressId: string; ownerId: string }[] = [];

  for (const [index, name] of names.entries()) {
    const owner = sellers[index % sellers.length];
    const prospect = index >= 12;
    const client = await createClient(admin, clientCreateSchema.parse({
      businessName: `${name} (demo)`,
      tradeName: name,
      nit: prospect ? undefined : String(900100000 + index * 37),
      type: types[index % types.length],
      status: prospect ? "PROSPECTO" : "ACTIVO",
      phone: `300000${String(1000 + index)}`,
      email: `compras${index}@demo.local`,
      ownerId: owner.id,
      priceListId: priceLists[index % priceLists.length].id,
      paymentTerms: ["CONTADO", "CREDITO_8", "CREDITO_15", "CREDITO_30"][index % 4],
      creditLimit: 1_500_000,
    }));
    await addContact(admin, client.id, contactCreateSchema.parse({
      firstName: ["María", "José", "Paula", "Andrés", "Camila"][index % 5],
      lastName: "Ejemplo",
      jobTitle: "Compras",
      whatsapp: `300000${String(1000 + index)}`,
      isPrimary: true,
    }));
    const address = await addAddress(admin, client.id, addressCreateSchema.parse({
      label: "Principal",
      address: `Calle ${40 + index} # ${10 + index}-${20 + index}`,
      neighborhood: ["Chapinero", "Cedritos", "Modelia", "Restrepo"][index % 4],
      locality: LOCALITIES[index % LOCALITIES.length],
      zoneId: zones[index % zones.length]?.id,
      isPrimary: true,
    }));
    if (index % 5 === 0) {
      await addAddress(admin, client.id, addressCreateSchema.parse({
        label: "Sucursal norte",
        address: `Carrera ${15 + index} # 134-10`,
        locality: LOCALITIES[(index + 3) % LOCALITIES.length],
      }));
    }
    clients.push({ id: client.id, addressId: address.id, ownerId: owner.id });
  }

  /** Líneas de pedido: pulpas por kilo, siempre por encima del mínimo de 8 kg. */
  const items = (seed: number) =>
    [0, 1, 2].map((offset) => ({
      variantId: kilos[(seed + offset * 3) % kilos.length].id,
      quantity: 4 + ((seed + offset) % 4),
    }));
  const priced = new Set(
    (await prisma.priceListItem.groupBy({ by: ["variantId"], _count: { priceListId: true } }))
      .filter((row) => row._count.priceListId >= priceLists.length)
      .map((row) => row.variantId),
  );
  kilos.splice(0, kilos.length, ...kilos.filter((variant) => priced.has(variant.id)));

  // ── Ventas pasadas (reportes, hábitos, metas, cartera) ─────
  let historic = 0;
  for (const [index, client] of clients.slice(0, 12).entries()) {
    for (let week = 20; week >= 1; week -= 2 + (index % 3)) {
      historic += 1;
      const when = daysFromNow(-week * 7 + (index % 5));
      const pending = week <= 7 && index % 3 === 0;
      await importHistoricalOrder(admin, historicalOrderSchema.parse({
        externalRef: `DEMO-${String(historic).padStart(4, "0")}`,
        clientId: client.id,
        addressId: client.addressId,
        sellerId: client.ownerId,
        orderDate: when,
        deliveredAt: new Date(when.getTime() + DAY),
        items: items(index + (week % 3)),
        paidAmount: pending ? 0 : undefined,
      }));
    }
  }
  // ── Cotizaciones y pedidos en curso ────────────────────────
  const quotes: { id: string; orderId: string }[] = [];
  for (const [index, client] of clients.slice(0, 12).entries()) {
    const quote = await createQuote(admin, quoteCreateSchema.parse({
      clientId: client.id,
      addressId: client.addressId,
      sellerId: client.ownerId,
      items: items(index),
      notes: "Pedido de ejemplo",
    }));
    const saved = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id }, select: { id: true, orderId: true } });
    quotes.push({ id: saved.id, orderId: saved.orderId! });
  }
  for (const quote of quotes.slice(0, 4)) {
    await changeQuoteStatus(admin, quote.id, quoteStatusChangeSchema.parse({ status: "FACTURADO" }));
  }
  await changeQuoteStatus(admin, quotes[11].id, quoteStatusChangeSchema.parse({ status: "ANULADO", reason: "El cliente aplazó la compra" }));
  for (const quote of quotes.slice(0, 8)) {
    await changeOrderStatus(admin, quote.orderId, orderStatusChangeSchema.parse({ status: "EN_PREPARACION" }));
  }

  // ── Rutas y entregas ───────────────────────────────────────
  const route = async (name: string, day: number, orderIds: string[], repeatWeekly = false) => {
    const created = await createRoute(routeCreateSchema.parse({
      name, date: dateKey(day), driverId: driver.id, zoneId: zones[0]?.id, vehicle: "Furgón demo", repeatWeekly,
    }));
    await setRouteOrders(created.id, routeOrdersSchema.parse({ orderIds }));
    return created.id;
  };
  const start = (id: string) => changeRouteStatus(admin, id, routeStatusSchema.parse({ status: "EN_RUTA" }));
  const deliver = async (orderId: string, pay: boolean) => {
    await markArrival(driver, orderId);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { total: true } });
    await registerDelivery(driver, orderId, deliveryProofSchema.parse({
      receivedBy: "Encargado de turno",
      payment: pay ? { amount: Number(order.total), method: "EFECTIVO" } : undefined,
    }));
  };
  const today = await route("Ruta demo de hoy", 0, quotes.slice(0, 4).map((q) => q.orderId));
  await start(today);
  await deliver(quotes[0].orderId, true);
  await deliver(quotes[1].orderId, false);
  await registerFailedDelivery(driver, quotes[2].orderId, deliveryFailureSchema.parse({
    reason: Object.values(DeliveryFailReason)[0],
    notes: "Local cerrado al llegar",
  }));
  await route("Ruta demo de mañana", 1, quotes.slice(4, 7).map((q) => q.orderId));
  await route("Ruta semanal demo", 3, [], true);

  // ── Pipeline, actividades y agenda ─────────────────────────
  const stages = ["PROSPECTO", "CONTACTADO", "MUESTRA_ENVIADA", "NEGOCIACION", "GANADA", "PERDIDA"];
  for (const [index, stage] of stages.entries()) {
    const client = clients[14 - index];
    const opportunity = await createOpportunity(admin, opportunityCreateSchema.parse({
      clientId: client.id,
      title: `Surtido de pulpas ${index + 1}`,
      estimatedValue: 400_000 + index * 150_000,
      ownerId: client.ownerId,
      expectedCloseDate: dateKey(10 + index),
    }));
    if (stage !== "PROSPECTO") {
      await changeOpportunityStage(admin, opportunity.id, opportunityStageSchema.parse({
        stage, lostReason: stage === "PERDIDA" ? "Compra a otro proveedor" : undefined,
      }));
    }
  }
  const activityTypes = ["LLAMADA", "WHATSAPP", "VISITA", "NOTA"];
  for (let index = 0; index < 16; index += 1) {
    const client = clients[index % clients.length];
    const seller = sellers.find((user) => user.id === client.ownerId)!;
    const pending = index % 2 === 0;
    const type = activityTypes[index % activityTypes.length];
    await createActivity(seller, activityCreateSchema.parse({
      type,
      subject: pending ? `Seguimiento pendiente: ${type.toLowerCase()}` : `Gestión realizada: ${type.toLowerCase()}`,
      clientId: client.id,
      dueAt: pending ? dateKey(index % 6) : undefined,
      completed: !pending,
    }));
  }

  // ── Metas (las cifras manuales las trae una migración) ──────
  for (const month of [monthKey(-1), monthKey(0)]) {
    await upsertGoal(goalUpsertSchema.parse({ month, salesTarget: 12_000_000, newClientsTarget: 8 }));
    for (const seller of sellers) {
      await upsertGoal(goalUpsertSchema.parse({ month, userId: seller.id, salesTarget: 5_000_000, newClientsTarget: 4 }));
    }
  }
  // ── Conversaciones de WhatsApp ─────────────────────────────
  const chats = [
    { phone: "573000001000", text: "Buenas, ¿tienen pulpa de mango?" },
    { phone: "573000001001", text: "Quiero hacer un pedido para el viernes" },
    { phone: "573000009999", text: "Hola, tengo una frutería y quiero precios" },
  ];
  for (const [index, chat] of chats.entries()) {
    const send = (direccion: "ENTRANTE" | "SALIENTE", texto: string, step: number) =>
      recordMessage(agent, messageSchema.parse({
        telefono: chat.phone, direccion, texto, waMessageId: `demo-${index}-${step}`,
      }));
    await send("ENTRANTE", chat.text, 1);
    await setConsent(agent, consentSchema.parse({ telefono: chat.phone, tipo: "AVISO" }));
    await send("SALIENTE", "¡Hola! Con gusto te ayudo. ¿Cuántos kilos necesitas al mes?", 2);
    await send("ENTRANTE", "Unos 30 kilos", 3);
  }
  const first = await prisma.whatsappConversation.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  await takeConversation(admin, first.id);

  console.log(`Datos de ejemplo cargados. Usuarios *@demo.local, contraseña ${PASSWORD}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
