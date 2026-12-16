import {
  ClientStatus,
  LotStatus,
  OrderStatus,
  QuoteStatus,
  RouteStatus,
  UserRole,
} from "@/generated/prisma/enums";
import { adjustPrice, type BulkOutcome, type BulkRowResult } from "@/lib/bulk";
import { formatClientCode, formatOrderNumber } from "@/lib/format";
import { prisma } from "../db";
import { AppError, BusinessRuleError, ForbiddenError, NotFoundError } from "../errors";
import type { SessionUser } from "../guards";
import type { BulkEntity, BulkInput } from "../validators/bulk";
import { updateProduct } from "./catalog";
import { updateClient } from "./clients";
import { changeOrderSeller, changeOrderStatus, listSellerOptions } from "./orders";
import { bulkUpdatePrices } from "./pricing";
import { changeQuoteStatus } from "./quotes";
import { changeRouteStatus, todayInBogota, updateRoute } from "./routes";
import { purgeClient, purgeOrder, purgeProduct, purgeQuote, purgeRoute } from "./purge";
import { updateUser } from "./users";

/**
 * Borrado y edición masiva, solo ADMIN.
 *
 * Cada fila pasa por el mismo servicio que la edición individual, así valen
 * las mismas reglas, y falla sola: un registro que no se puede cambiar no
 * tumba a los demás.
 *
 * "Borrar" es seguro: solo elimina lo que no tiene historia. Lo demás se
 * desactiva, bloquea, anula o cancela.
 */

type Done = { label: string; outcome: Exclude<BulkOutcome, "error">; message?: string };

async function runRows(
  ids: string[],
  describe: (id: string) => Promise<string | undefined>,
  handle: (id: string) => Promise<Done>,
): Promise<BulkRowResult[]> {
  const results: BulkRowResult[] = [];
  // En serie: varias filas pueden tocar el mismo inventario.
  for (const id of ids) {
    try {
      results.push({ id, ...(await handle(id)) });
    } catch (error) {
      if (!(error instanceof AppError)) console.error("[masivo] error no controlado:", error);
      results.push({
        id,
        label: (await describe(id)) ?? id,
        outcome: "error",
        message: error instanceof AppError ? error.message : "Ocurrió un error inesperado.",
      });
    }
  }
  return results;
}

// ── Clientes ─────────────────────────────────────────────────

async function clients(user: SessionUser, input: BulkInput<"clientes">) {
  if (input.action === "responsable") {
    const sellers = await listSellerOptions();
    if (!sellers.some((seller) => seller.id === input.ownerId)) {
      throw new BusinessRuleError("El responsable debe ser un asesor activo.");
    }
  }
  if (input.action === "listaPrecios") {
    const list = await prisma.priceList.findUnique({ where: { id: input.priceListId } });
    if (!list) throw new NotFoundError("La lista de precios");
  }

  const find = (id: string) =>
    prisma.client.findUnique({
      where: { id },
      select: {
        sequence: true,
        businessName: true,
        _count: {
          select: {
            orders: true,
            quotes: true,
            activities: true,
            opportunities: true,
            conversations: true,
          },
        },
      },
    });

  return runRows(input.ids, async (id) => (await find(id))?.businessName, async (id) => {
    const client = await find(id);
    if (!client) throw new NotFoundError("El cliente");
    const label = `${formatClientCode(client.sequence)} ${client.businessName}`;

    switch (input.action) {
      case "responsable":
        await updateClient(user, id, { ownerId: input.ownerId });
        break;
      case "estado":
        await updateClient(user, id, { status: input.status });
        break;
      case "tipo":
        await updateClient(user, id, { type: input.type });
        break;
      case "listaPrecios":
        await updateClient(user, id, { priceListId: input.priceListId });
        break;
      case "facturacion":
        await updateClient(user, id, { billingMode: input.billingMode });
        break;
      case "plazo":
        await updateClient(user, id, { paymentTerms: input.paymentTerms });
        break;
      case "borrar": {
        if (Object.values(client._count).some((count) => count > 0)) {
          await updateClient(user, id, { status: ClientStatus.INACTIVO });
          return { label, outcome: "desactivado", message: "Tiene historia: quedó Inactivo." };
        }
        // Sus contactos y sedes se van con él.
        await prisma.client.delete({ where: { id } });
        return { label, outcome: "borrado" };
      }
      case "eliminar":
        await purgeClient(id);
        return { label, outcome: "borrado" };
    }
    return { label, outcome: "actualizado" };
  });
}

// ── Cotizaciones y pedidos ───────────────────────────────────

async function quotes(user: SessionUser, input: BulkInput<"cotizaciones">) {
  const find = (id: string) => prisma.quote.findUnique({ where: { id }, select: { code: true } });

  return runRows(input.ids, async (id) => (await find(id))?.code, async (id) => {
    const quote = await find(id);
    if (!quote) throw new NotFoundError("La cotización");

    if (input.action === "estado") {
      await changeQuoteStatus(user, id, { status: input.status });
      return { label: quote.code, outcome: "actualizado" };
    }
    if (input.action === "eliminar") {
      await purgeQuote(id);
      return { label: quote.code, outcome: "borrado" };
    }
    await changeQuoteStatus(user, id, { status: QuoteStatus.ANULADO, reason: input.reason });
    return { label: quote.code, outcome: "anulado" };
  });
}

async function orders(user: SessionUser, input: BulkInput<"pedidos">) {
  const find = (id: string) =>
    prisma.order.findUnique({
      where: { id },
      select: { orderNumber: true, quote: { select: { id: true } } },
    });

  const describe = async (id: string) => {
    const order = await find(id);
    return order ? formatOrderNumber(order.orderNumber) : undefined;
  };

  return runRows(input.ids, describe, async (id) => {
    const order = await find(id);
    if (!order) throw new NotFoundError("El pedido");
    const label = formatOrderNumber(order.orderNumber);
    const quoteId = order.quote?.id;

    switch (input.action) {
      case "vendedor":
        await changeOrderSeller(user, id, { sellerId: input.sellerId });
        break;
      case "estado":
        if (!quoteId) {
          throw new BusinessRuleError("El pedido no tiene cotización: no lleva estado contable.");
        }
        await changeQuoteStatus(user, quoteId, { status: input.status });
        break;
      case "alistar":
        await changeOrderStatus(user, id, { status: OrderStatus.EN_PREPARACION });
        break;
      case "borrar":
        // Con cotización se anula ella, que cancela el pedido: si no, quedarían descuadradas.
        if (quoteId) {
          await changeQuoteStatus(user, quoteId, {
            status: QuoteStatus.ANULADO,
            reason: input.reason,
          });
        } else {
          await changeOrderStatus(user, id, {
            status: OrderStatus.CANCELADO,
            reason: input.reason,
          });
        }
        return { label, outcome: "anulado" };
      case "eliminar":
        await purgeOrder(id);
        return { label, outcome: "borrado" };
    }
    return { label, outcome: "actualizado" };
  });
}

// ── Catálogo ─────────────────────────────────────────────────

async function products(input: BulkInput<"productos">) {
  const find = (id: string) =>
    prisma.product.findUnique({
      where: { id },
      select: {
        name: true,
        _count: { select: { batches: true } },
        variants: {
          select: {
            _count: {
              select: { orderItems: true, quoteItems: true, lots: true, stockMovements: true },
            },
          },
        },
      },
    });

  return runRows(input.ids, async (id) => (await find(id))?.name, async (id) => {
    const product = await find(id);
    if (!product) throw new NotFoundError("El producto");
    const label = product.name;

    switch (input.action) {
      case "activo":
        await updateProduct(id, { active: input.active === "si" });
        break;
      case "categoria":
        await updateProduct(id, { category: input.category });
        break;
      case "iva":
        await updateProduct(id, { taxRate: Number(input.taxRate) });
        break;
      case "precios": {
        const prices = await prisma.priceListItem.findMany({
          where: { priceListId: input.priceListId, variant: { productId: id } },
          select: { variantId: true, minQty: true, price: true },
        });
        if (prices.length === 0) throw new BusinessRuleError("No tiene precios en esa lista.");
        await bulkUpdatePrices({
          priceListId: input.priceListId,
          items: prices.map((item) => ({
            variantId: item.variantId,
            minQty: Number(item.minQty),
            price: adjustPrice(Number(item.price), input.percent),
          })),
        });
        break;
      }
      case "borrar": {
        const used =
          product._count.batches > 0 ||
          product.variants.some((variant) =>
            Object.values(variant._count).some((count) => count > 0),
          );
        if (used) {
          await updateProduct(id, { active: false });
          return {
            label,
            outcome: "desactivado",
            message: "Tiene ventas o inventario: quedó inactivo.",
          };
        }
        await prisma.product.delete({ where: { id } });
        return { label, outcome: "borrado" };
      }
      case "eliminar":
        await purgeProduct(id);
        return { label, outcome: "borrado" };
    }
    return { label, outcome: "actualizado" };
  });
}

// ── Lotes ────────────────────────────────────────────────────

async function lots(input: BulkInput<"lotes">) {
  const describe = async (id: string) =>
    (await prisma.lot.findUnique({ where: { id }, select: { lotCode: true } }))?.lotCode;

  return runRows(input.ids, describe, (id) =>
    prisma.$transaction(async (tx): Promise<Done> => {
      // Bloqueado hasta el final: una confirmación simultánea no lo mueve a medias.
      await tx.$queryRaw`SELECT id FROM "Lot" WHERE id = ${id} FOR UPDATE`;
      const lot = await tx.lot.findUnique({
        where: { id },
        select: {
          lotCode: true,
          status: true,
          quantityAvailable: true,
          productionDate: true,
          expiryDate: true,
          variant: { select: { sku: true } },
          batch: { select: { id: true } },
          _count: { select: { movements: true } },
        },
      });
      if (!lot) throw new NotFoundError("El lote");
      const label = `${lot.lotCode} · ${lot.variant.sku}`;

      /** Estado que le toca a un lote sin bloqueo, según saldo y vencimiento. */
      const openStatus = (expiryDate: Date) => {
        if (Number(lot.quantityAvailable) <= 0) return LotStatus.AGOTADO;
        return expiryDate.getTime() < Date.now() ? LotStatus.VENCIDO : LotStatus.DISPONIBLE;
      };

      switch (input.action) {
        case "bloquear":
          await tx.lot.update({ where: { id }, data: { status: LotStatus.BLOQUEADO } });
          break;
        case "desbloquear":
          if (lot.status !== LotStatus.BLOQUEADO) {
            throw new BusinessRuleError("El lote no está bloqueado.");
          }
          await tx.lot.update({ where: { id }, data: { status: openStatus(lot.expiryDate) } });
          break;
        case "vencimiento":
          if (input.expiryDate <= lot.productionDate) {
            throw new BusinessRuleError("El vencimiento debe ser posterior a la producción.");
          }
          await tx.lot.update({
            where: { id },
            data: {
              expiryDate: input.expiryDate,
              ...(lot.status === LotStatus.BLOQUEADO
                ? {}
                : { status: openStatus(input.expiryDate) }),
            },
          });
          break;
        case "borrar":
          // El kardex es la auditoría: un lote con movimientos no se elimina.
          if (lot._count.movements > 0 || lot.batch) {
            await tx.lot.update({ where: { id }, data: { status: LotStatus.BLOQUEADO } });
            return { label, outcome: "desactivado", message: "Tiene movimientos: quedó Bloqueado." };
          }
          await tx.lot.delete({ where: { id } });
          return { label, outcome: "borrado" };
      }
      return { label, outcome: "actualizado" };
    }),
  );
}

// ── Rutas ────────────────────────────────────────────────────

async function routes(user: SessionUser, input: BulkInput<"rutas">) {
  if (input.action === "repartidor") {
    const driver = await prisma.user.findUnique({
      where: { id: input.driverId },
      select: { active: true },
    });
    if (!driver?.active) throw new BusinessRuleError("El repartidor asignado no está activo.");
  }

  const find = (id: string) =>
    prisma.deliveryRoute.findUnique({
      where: { id },
      select: {
        name: true,
        status: true,
        date: true,
        scheduleId: true,
        schedule: { select: { active: true } },
        _count: { select: { orders: true, attempts: true } },
      },
    });

  return runRows(input.ids, async (id) => (await find(id))?.name, async (id) => {
    const route = await find(id);
    if (!route) throw new NotFoundError("La ruta");
    const label = route.name;

    switch (input.action) {
      case "repartidor":
        await updateRoute(id, { driverId: input.driverId });
        break;
      case "vehiculo":
        await updateRoute(id, { vehicle: input.vehicle });
        break;
      case "cancelar":
        await changeRouteStatus(user, id, { status: RouteStatus.CANCELADA });
        return { label, outcome: "anulado" };
      case "borrar": {
        const unused =
          (route.status === RouteStatus.PLANEADA || route.status === RouteStatus.CANCELADA) &&
          route._count.orders === 0 &&
          route._count.attempts === 0;
        // Una ruta recurrente borrada se volvería a generar si su programación
        // sigue activa y la fecha no ha pasado: esa se cancela, para que la
        // fecha siga ocupada. Las demás sin historia se borran.
        const wouldRegenerate =
          route.scheduleId !== null &&
          route.schedule?.active === true &&
          route.date >= new Date(`${todayInBogota()}T00:00:00.000Z`);
        if (unused && !wouldRegenerate) {
          await prisma.deliveryRoute.delete({ where: { id } });
          return { label, outcome: "borrado" };
        }
        if (route.status === RouteStatus.CANCELADA) {
          throw new BusinessRuleError(
            "Ya está cancelada y se conserva por su historia o programación.",
          );
        }
        await changeRouteStatus(user, id, { status: RouteStatus.CANCELADA });
        return { label, outcome: "anulado", message: "No se eliminó: quedó cancelada." };
      }
      case "eliminar":
        if (await purgeRoute(id)) return { label, outcome: "borrado" };
        return {
          label,
          outcome: "anulado",
          message:
            "Es de una programación activa: quedó cancelada y sin pedidos para que no se regenere.",
        };
    }
    return { label, outcome: "actualizado" };
  });
}

// ── Usuarios ─────────────────────────────────────────────────

async function users(actor: SessionUser, input: BulkInput<"usuarios">) {
  const find = (id: string) =>
    prisma.user.findUnique({
      where: { id },
      select: {
        name: true,
        role: true,
        _count: {
          select: {
            ownedClients: true,
            soldOrders: true,
            quotes: true,
            activities: true,
            opportunities: true,
            stockMovements: true,
            payments: true,
            purchases: true,
            batches: true,
            salesGoals: true,
            drivenRoutes: true,
            routeSchedules: true,
            deliveryAttempts: true,
            assignedConversations: true,
            authoredMessages: true,
          },
        },
      },
    });

  return runRows(input.ids, async (id) => (await find(id))?.name, async (id) => {
    const user = await find(id);
    if (!user) throw new NotFoundError("El usuario");
    const label = user.name;

    switch (input.action) {
      case "rol":
        await updateUser(actor, id, { role: input.role });
        break;
      case "activo":
        await updateUser(actor, id, { active: input.active === "si" });
        break;
      case "borrar": {
        if (user.role === UserRole.AGENTE_IA) {
          throw new BusinessRuleError(
            "El usuario del agente IA no se borra: desactívalo para apagarlo.",
          );
        }
        // Desactivar primero aplica las salvaguardas (propia cuenta, último ADMIN).
        await updateUser(actor, id, { active: false });
        if (Object.values(user._count).some((count) => count > 0)) {
          return {
            label,
            outcome: "desactivado",
            message: "Tiene registros a su nombre: quedó inactivo.",
          };
        }
        await prisma.user.delete({ where: { id } });
        return { label, outcome: "borrado" };
      }
    }
    return { label, outcome: "actualizado" };
  });
}

export async function runBulkAction<E extends BulkEntity>(
  user: SessionUser,
  entity: E,
  input: BulkInput<E>,
): Promise<BulkRowResult[]> {
  if (user.role !== UserRole.ADMIN) {
    throw new ForbiddenError("Las acciones masivas son solo para administradores.");
  }

  switch (entity) {
    case "clientes":
      return clients(user, input as BulkInput<"clientes">);
    case "cotizaciones":
      return quotes(user, input as BulkInput<"cotizaciones">);
    case "pedidos":
      return orders(user, input as BulkInput<"pedidos">);
    case "productos":
      return products(input as BulkInput<"productos">);
    case "lotes":
      return lots(input as BulkInput<"lotes">);
    case "rutas":
      return routes(user, input as BulkInput<"rutas">);
    default:
      return users(user, input as BulkInput<"usuarios">);
  }
}
