import { LotStatus, OrderStatus, RouteStatus, UserRole } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { BusinessRuleError, ForbiddenError, NotFoundError } from "../errors";
import type { SessionUser } from "../guards";
import { todayInBogota } from "./routes";

/**
 * Eliminación definitiva, solo ADMIN (acción "eliminar" de las tablas y
 * "Eliminar todo el módulo").
 *
 * A diferencia de "Borrar", que conserva lo que tiene historia, esto quita el
 * registro y lo que cuelga de él como si nunca hubiera existido. Para que el
 * inventario no se descuadre, eliminar un pedido **revierte** sus movimientos
 * de kardex en los lotes (la pulpa reservada o vendida vuelve al saldo) y
 * luego los borra: el saldo de cada lote sigue siendo la suma de su kardex.
 *
 * Dependencias:
 * - Venta (cotización) → su pedido, renglones, pagos, evidencia, intentos de
 *   entrega, actividades del pedido y movimientos de inventario.
 * - Cliente → todas sus ventas y pedidos (como arriba), contactos, sedes,
 *   oportunidades y actividades. Sus conversaciones de WhatsApp se conservan,
 *   desvinculadas: son del número, no del cliente.
 * - Ruta → sus pedidos quedan sin ruta (los despachados vuelven a
 *   preparación, como al cancelarla); no se borra ningún pedido.
 * - Producto → sus lotes, kardex, tandas de producción, variantes y precios.
 *   Si tiene ventas se rechaza: primero se eliminan esas ventas, porque son
 *   de clientes y una venta no se borra "de rebote".
 */

export const PURGE_CONFIRMATION = "ELIMINAR";

export type PurgeEntity = "clientes" | "cotizaciones" | "pedidos" | "productos" | "rutas";

export function assertAdmin(user: SessionUser) {
  if (user.role !== UserRole.ADMIN) {
    throw new ForbiddenError("Eliminar definitivamente es solo para administradores.");
  }
}

type Tx = Prisma.TransactionClient;

/** Estado de un lote no bloqueado ni vencido tras cambiar su saldo. */
function statusForBalance(status: LotStatus, balance: number, expiryDate: Date): LotStatus {
  if (status === LotStatus.BLOQUEADO) return status;
  if (expiryDate.getTime() < Date.now()) return LotStatus.VENCIDO;
  return balance > 0 ? LotStatus.DISPONIBLE : LotStatus.AGOTADO;
}

/** Elimina un pedido y su venta, devolviendo a los lotes lo que movió. */
async function purgeOrderTx(tx: Tx, orderId: string) {
  const movements = await tx.stockMovement.findMany({
    where: { orderId },
    select: { lotId: true, quantity: true },
  });

  const byLot = new Map<string, number>();
  for (const movement of movements) {
    if (!movement.lotId) continue;
    byLot.set(movement.lotId, (byLot.get(movement.lotId) ?? 0) + Number(movement.quantity));
  }

  const lotIds = [...byLot.keys()].sort();
  for (const lotId of lotIds) {
    // Mismo candado que la asignación FEFO: nadie mueve el lote a medias.
    await tx.$queryRaw`SELECT id FROM "Lot" WHERE id = ${lotId} FOR UPDATE`;
    const lot = await tx.lot.findUnique({
      where: { id: lotId },
      select: { lotCode: true, quantityAvailable: true, status: true, expiryDate: true },
    });
    if (!lot) continue;
    // El movimiento lleva signo: revertirlo es restar lo que sumó.
    const balance = Number(lot.quantityAvailable) - (byLot.get(lotId) ?? 0);
    if (balance < -0.0005) {
      throw new BusinessRuleError(
        `El lote ${lot.lotCode} quedaría con saldo negativo: revisa su kardex antes de eliminar.`,
      );
    }
    await tx.lot.update({
      where: { id: lotId },
      data: {
        quantityAvailable: Math.max(balance, 0),
        status: statusForBalance(lot.status, balance, lot.expiryDate),
      },
    });
  }

  await tx.stockMovement.deleteMany({ where: { orderId } });
  await tx.quote.deleteMany({ where: { orderId } });
  // Renglones, pagos, evidencia, intentos y actividades caen en cascada.
  await tx.order.delete({ where: { id: orderId } });
}

const TX_OPTIONS = { timeout: 20_000 } as const;

// ── Por entidad ──────────────────────────────────────────────

export async function purgeQuote(id: string): Promise<string> {
  const quote = await prisma.quote.findUnique({
    where: { id },
    select: { code: true, orderId: true },
  });
  if (!quote) throw new NotFoundError("La venta");
  await prisma.$transaction(async (tx) => {
    if (quote.orderId) await purgeOrderTx(tx, quote.orderId);
    else await tx.quote.delete({ where: { id } });
  }, TX_OPTIONS);
  return quote.code;
}

export async function purgeOrder(id: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id }, select: { id: true } });
  if (!order) throw new NotFoundError("El pedido");
  await prisma.$transaction((tx) => purgeOrderTx(tx, id), TX_OPTIONS);
}

export async function purgeClient(id: string): Promise<void> {
  const client = await prisma.client.findUnique({
    where: { id },
    select: { orders: { select: { id: true } } },
  });
  if (!client) throw new NotFoundError("El cliente");

  // Un pedido por transacción: un cliente con muchas ventas no rebasa el
  // tiempo de una sola transacción, y si algo falla lo ya eliminado queda
  // coherente (cada pedido se fue completo, con su inventario devuelto).
  for (const order of client.orders) {
    await prisma.$transaction((tx) => purgeOrderTx(tx, order.id), TX_OPTIONS);
  }

  await prisma.$transaction(async (tx) => {
    await tx.quote.deleteMany({ where: { clientId: id } });
    // Pedidos creados entre la lectura y aquí: también se van, completos.
    const late = await tx.order.findMany({ where: { clientId: id }, select: { id: true } });
    for (const order of late) await purgeOrderTx(tx, order.id);
    // Contactos, sedes, oportunidades y actividades caen en cascada; las
    // conversaciones quedan sin cliente.
    await tx.client.delete({ where: { id } });
  }, TX_OPTIONS);
}

export async function purgeProduct(id: string): Promise<void> {
  const product = await prisma.product.findUnique({
    where: { id },
    select: {
      variants: { select: { id: true, _count: { select: { orderItems: true, quoteItems: true } } } },
    },
  });
  if (!product) throw new NotFoundError("El producto");
  const sold = product.variants.some(
    (variant) => variant._count.orderItems > 0 || variant._count.quoteItems > 0,
  );
  if (sold) {
    throw new BusinessRuleError(
      "Tiene ventas: elimina primero esas ventas (módulo Ventas) y vuelve a intentarlo.",
    );
  }

  const variantIds = product.variants.map((variant) => variant.id);
  await prisma.$transaction(async (tx) => {
    await tx.stockMovement.deleteMany({ where: { variantId: { in: variantIds } } });
    await tx.productionBatch.deleteMany({ where: { productId: id } });
    await tx.lot.deleteMany({ where: { variantId: { in: variantIds } } });
    // Variantes y precios caen en cascada.
    await tx.product.delete({ where: { id } });
  }, TX_OPTIONS);
}

/** Devuelve false si la ruta quedó cancelada en vez de eliminada. */
export async function purgeRoute(id: string): Promise<boolean> {
  const route = await prisma.deliveryRoute.findUnique({
    where: { id },
    select: { scheduleId: true, schedule: { select: { active: true } }, date: true },
  });
  if (!route) throw new NotFoundError("La ruta");

  return prisma.$transaction(async (tx) => {
    // Como al cancelarla: lo que no se entregó vuelve a preparación, con el
    // inventario aún reservado. Lo entregado conserva su entrega.
    await tx.order.updateMany({
      where: {
        routeId: id,
        status: { in: [OrderStatus.CONFIRMADO, OrderStatus.EN_PREPARACION, OrderStatus.DESPACHADO] },
      },
      data: { status: OrderStatus.EN_PREPARACION, routeId: null, routeSequence: null },
    });
    await tx.order.updateMany({
      where: { routeId: id },
      data: { routeId: null, routeSequence: null },
    });
    // Una programación activa regeneraría esta fecha si queda libre: se
    // deja una ruta cancelada sin pedidos en su lugar, que ocupa la fecha.
    const regenerates =
      route.scheduleId !== null &&
      route.schedule?.active === true &&
      route.date >= new Date(`${todayInBogota()}T00:00:00.000Z`);
    if (regenerates) {
      await tx.deliveryRoute.update({
        where: { id },
        data: { status: RouteStatus.CANCELADA },
      });
      return false;
    }
    await tx.deliveryRoute.delete({ where: { id } });
    return true;
  }, TX_OPTIONS);
}

// ── Todo el módulo ───────────────────────────────────────────

/** Ids de todo el módulo, para eliminarlo por lotes desde el navegador. */
export async function listPurgeIds(user: SessionUser, entity: PurgeEntity): Promise<string[]> {
  assertAdmin(user);
  const select = { id: true } as const;
  const rows = await (() => {
    switch (entity) {
      case "clientes":
        return prisma.client.findMany({ select, orderBy: { sequence: "asc" } });
      case "cotizaciones":
        return prisma.quote.findMany({ select, orderBy: { sequence: "asc" } });
      case "pedidos":
        return prisma.order.findMany({ select, orderBy: { orderNumber: "asc" } });
      case "productos":
        return prisma.product.findMany({ select, orderBy: { name: "asc" } });
      case "rutas":
        return prisma.deliveryRoute.findMany({ select, orderBy: { date: "asc" } });
    }
  })();
  return rows.map((row) => row.id);
}

/** Cuántos registros tiene el módulo, para la advertencia previa. */
export async function countPurge(user: SessionUser, entity: PurgeEntity): Promise<number> {
  assertAdmin(user);
  switch (entity) {
    case "clientes":
      return prisma.client.count();
    case "cotizaciones":
      return prisma.quote.count();
    case "pedidos":
      return prisma.order.count();
    case "productos":
      return prisma.product.count();
    case "rutas":
      return prisma.deliveryRoute.count();
  }
}

/**
 * Antes de eliminar todas las rutas se borran las programaciones
 * recurrentes: si no, las rutas eliminadas se volverían a generar.
 */
export async function preparePurgeAll(user: SessionUser, entity: PurgeEntity): Promise<string[]> {
  assertAdmin(user);
  if (entity === "rutas") await prisma.routeSchedule.deleteMany({});
  return listPurgeIds(user, entity);
}

export function isPurgeEntity(value: string): value is PurgeEntity {
  return ["clientes", "cotizaciones", "pedidos", "productos", "rutas"].includes(value);
}
