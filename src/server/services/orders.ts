import { prisma } from "../db";
import { refreshClientSalesStats } from "./client-sales";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../errors";
import { UserRole, OrderStatus, QuoteStatus, StockMovementType } from "@/generated/prisma/enums";
import { canSeeSale, scopeToOwnSales, type SessionUser } from "../guards";
import { buildPriceResolver } from "./pricing";
import { allocateStockForOrder, returnStockForOrder } from "./inventory";
import { recordPayment } from "./receivables";
import { canTransition, computeOrderTotals } from "@/lib/order-math";
import { bogotaDay, paymentStatusFor } from "@/lib/receivables";
import type {
  HistoricalOrderInput,
  OrderCreateInput,
  OrderListQuery,
  OrderSellerInput,
  OrderStatusChangeInput,
  OrderUpdateInput,
} from "../validators/orders";

/**
 * Pedidos: cálculo de totales y ciclo de vida.
 *
 * Los importes se calculan SIEMPRE aquí, nunca en el navegador: el cliente
 * envía qué y cuánto, el servidor decide a qué precio. Los precios se resuelven
 * desde la lista del cliente y se congelan en el pedido como snapshot.
 */

// ─────────────────────────────────────────────────────────────
// Consultas
// ─────────────────────────────────────────────────────────────

/** Un VENDEDOR opera sus pedidos y los de los clientes donde es delegado. */
async function assertCanAccess(
  user: SessionUser,
  order: { sellerId: string | null; clientId: string },
) {
  if (!(await canSeeSale(user, order))) {
    throw new ForbiddenError("Este pedido no es tuyo.");
  }
}

export async function listOrders(user: SessionUser, query: OrderListQuery) {
  const { search, status, paymentStatus, clientId, sellerId, routeId, from, to, page, pageSize } =
    query;

  const where = {
    ...scopeToOwnSales(user),
    ...(status ? { status } : {}),
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(clientId ? { clientId } : {}),
    ...(routeId ? { routeId } : {}),
    ...(sellerId && user.role !== UserRole.VENDEDOR ? { sellerId } : {}),
    ...(from || to
      ? { orderDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
    ...(search
      ? {
          client: {
            OR: [
              { businessName: { contains: search, mode: "insensitive" as const } },
              { tradeName: { contains: search, mode: "insensitive" as const } },
            ],
          },
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: { orderDate: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentStatus: true,
        channel: true,
        orderDate: true,
        requestedDeliveryDate: true,
        total: true,
        client: { select: { id: true, businessName: true, tradeName: true } },
        seller: { select: { id: true, name: true } },
        _count: { select: { items: true } },
      },
    }),
    prisma.order.count({ where }),
  ]);

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getOrder(user: SessionUser, id: string) {
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      client: {
        select: {
          id: true,
          sequence: true,
          businessName: true,
          tradeName: true,
          nit: true,
          nitDv: true,
          phone: true,
          contacts: {
            where: { isPrimary: true, active: true },
            take: 1,
            select: { firstName: true, lastName: true, whatsapp: true, phone: true },
          },
        },
      },
      address: { include: { zone: { select: { id: true, name: true } } } },
      seller: { select: { id: true, name: true } },
      route: { select: { id: true, name: true, date: true, status: true } },
      items: {
        orderBy: { productNameSnapshot: "asc" },
        include: { variant: { select: { id: true, sku: true } } },
      },
      proof: true,
      deliveryAttempts: { orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } } } },
      movements: {
        orderBy: { createdAt: "asc" },
        include: { lot: { select: { lotCode: true, expiryDate: true } } },
      },
    },
  });

  if (!order) throw new NotFoundError("El pedido");
  await assertCanAccess(user, order);

  return order;
}

// ─────────────────────────────────────────────────────────────
// Mutaciones
// ─────────────────────────────────────────────────────────────

/**
 * Resuelve precios e impuestos de las líneas y devuelve los datos listos para
 * persistir, con snapshot del producto tal como se vendió.
 */
async function buildOrderItems(
  clientPriceListId: string | null,
  items: OrderCreateInput["items"],
  // El histórico puede traer productos ya retirados del catálogo.
  { includeInactive = false }: { includeInactive?: boolean } = {},
) {
  const variantIds = items.map((item) => item.variantId);

  const variants = await prisma.productVariant.findMany({
    where: { id: { in: variantIds }, ...(includeInactive ? {} : { active: true }) },
    select: {
      id: true,
      sku: true,
      presentation: true,
      product: { select: { name: true, taxRate: true, active: true } },
    },
  });

  const variantById = new Map(variants.map((variant) => [variant.id, variant]));
  const resolver = await buildPriceResolver(variantIds, clientPriceListId);

  const prepared = items.map((item) => {
    const variant = variantById.get(item.variantId);
    if (!variant || (!includeInactive && !variant.product.active)) {
      throw new BusinessRuleError(
        "Uno de los productos del pedido ya no está disponible.",
        { variantId: item.variantId },
      );
    }

    // El precio enviado permite pactar un valor puntual; si no viene, manda
    // la lista de precios del cliente.
    const unitPrice =
      item.unitPrice ?? resolver.unitPriceFor(item.variantId, item.quantity);

    if (unitPrice === null || unitPrice === undefined) {
      throw new BusinessRuleError(
        `${variant.product.name} no tiene precio en la lista "${resolver.priceListName}".`,
        { variantId: item.variantId },
      );
    }

    return {
      variantId: variant.id,
      productNameSnapshot: variant.product.name,
      skuSnapshot: variant.sku,
      presentationSnapshot: variant.presentation,
      quantity: item.quantity,
      unitPrice,
      discount: item.discount,
      taxRate: Number(variant.product.taxRate),
    };
  });

  const totals = computeOrderTotals(prepared);

  return {
    totals,
    data: prepared.map((item, index) => ({
      variantId: item.variantId,
      productNameSnapshot: item.productNameSnapshot,
      skuSnapshot: item.skuSnapshot,
      presentationSnapshot: item.presentationSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discount: item.discount,
      taxRate: item.taxRate,
      subtotal: totals.lines[index].subtotal,
    })),
  };
}

/** Roles a los que se les puede atribuir una venta. */
const SELLER_ROLES: UserRole[] = [UserRole.VENDEDOR, UserRole.ADMIN];

/**
 * Decide a qué asesor se atribuye un pedido.
 *
 * Un VENDEDOR vende a su nombre, salvo que sea delegado del cliente
 * (`Client.salesDelegates`): entonces la venta es del responsable. Quien registra por otro (ADMIN)
 * puede elegir; si no elige, la venta es del responsable del cliente, que es
 * a quien le cuenta para sus metas. Sin responsable, de quien la registra.
 */
export async function resolveOrderSeller(
  user: SessionUser,
  requestedId: string | undefined,
  clientOwnerId: string | null,
  // Una venta pasada sí puede ser de alguien que ya se fue.
  {
    allowInactive = false,
    onBehalfOfOwner = false,
  }: {
    allowInactive?: boolean;
    /** Un VENDEDOR delegado del cliente: la venta se atribuye al responsable. */
    onBehalfOfOwner?: boolean;
  } = {},
): Promise<string> {
  if (user.role === UserRole.VENDEDOR) {
    if (onBehalfOfOwner && clientOwnerId) {
      // Vendedor delegado: la venta es del responsable del cliente, sin elegir.
      if (requestedId && requestedId !== clientOwnerId && requestedId !== user.id) {
        throw new ForbiddenError("La venta a este cliente queda a nombre de su responsable.");
      }
      const owner = await prisma.user.findUnique({
        where: { id: clientOwnerId },
        select: { active: true, role: true },
      });
      if (!owner?.active || !SELLER_ROLES.includes(owner.role)) {
        throw new BusinessRuleError(
          "El responsable de este cliente no está activo: pide a un administrador que lo reasigne.",
        );
      }
      return clientOwnerId;
    }
    if (requestedId && requestedId !== user.id) {
      throw new ForbiddenError("Un vendedor solo registra pedidos a su nombre.");
    }
    return user.id;
  }

  const sellerId = requestedId ?? clientOwnerId ?? user.id;
  if (sellerId === user.id && !requestedId && !clientOwnerId) return sellerId;

  const seller = await prisma.user.findUnique({
    where: { id: sellerId },
    select: { active: true, role: true },
  });
  if (!seller) throw new NotFoundError("El vendedor");

  // El responsable del cliente puede haberse ido: entonces, quien registra.
  if (!requestedId && (!seller.active || !SELLER_ROLES.includes(seller.role))) {
    return user.id;
  }
  if (!seller.active && !allowInactive) {
    throw new BusinessRuleError("Ese vendedor está inactivo.");
  }
  if (!SELLER_ROLES.includes(seller.role)) {
    throw new BusinessRuleError("Solo se le atribuyen ventas a un vendedor o administrador.");
  }

  return sellerId;
}

/** Asesores a los que se puede atribuir una venta, para los selectores. */
export async function listSellerOptions() {
  return prisma.user.findMany({
    where: { active: true, canBeSeller: true, role: { in: SELLER_ROLES } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, role: true },
  });
}

export async function createOrder(user: SessionUser, input: OrderCreateInput) {
  const client = await prisma.client.findUnique({
    where: { id: input.clientId },
    select: {
      id: true,
      ownerId: true,
      salesDelegates: { where: { id: user.id }, select: { id: true } },
      status: true,
      paymentTerms: true,
      priceListId: true,
      addresses: {
        where: { active: true },
        orderBy: { isPrimary: "desc" },
        select: { id: true },
      },
    },
  });

  if (!client) throw new NotFoundError("El cliente");

  // Un vendedor delegado del cliente le vende, a nombre del responsable.
  const delegated =
    user.role === UserRole.VENDEDOR &&
    client.ownerId !== user.id &&
    client.salesDelegates.length > 0;
  if (user.role === UserRole.VENDEDOR && client.ownerId !== user.id && !delegated) {
    throw new ForbiddenError("Este cliente no está en tu cartera.");
  }

  if (client.status === "SUSPENDIDO") {
    throw new BusinessRuleError(
      "El cliente está suspendido: no se le pueden tomar pedidos.",
    );
  }

  // Si no eligieron sede, se usa la principal.
  const addressId = input.addressId ?? client.addresses[0]?.id;
  if (addressId && !client.addresses.some((a) => a.id === addressId)) {
    throw new BusinessRuleError("La sede de entrega no pertenece a este cliente.");
  }

  const sellerId = await resolveOrderSeller(user, input.sellerId, client.ownerId, {
    onBehalfOfOwner: delegated,
  });
  const { totals, data } = await buildOrderItems(client.priceListId, input.items);

  const created = await prisma.order.create({
    data: {
      clientId: client.id,
      addressId,
      sellerId,
      channel: input.channel,
      requestedDeliveryDate: input.requestedDeliveryDate,
      notes: input.notes,
      paymentTerms: client.paymentTerms,
      subtotal: totals.subtotal,
      discount: totals.discount,
      tax: totals.tax,
      total: totals.total,
      items: { create: data },
    },
    include: { items: true },
  });
  await refreshClientSalesStats(client.id);
  return created;
}

/**
 * Corrige a qué asesor se atribuye un pedido, en cualquier estado: es dato
 * comercial (metas, reportes), no toca inventario ni importes. Solo ADMIN,
 * lo exige la ruta.
 */
export async function changeOrderSeller(
  user: SessionUser,
  id: string,
  input: OrderSellerInput,
) {
  const order = await prisma.order.findUnique({ where: { id }, select: { id: true } });
  if (!order) throw new NotFoundError("El pedido");

  const sellerId = await resolveOrderSeller(user, input.sellerId, null);

  return prisma.order.update({
    where: { id },
    data: { sellerId },
    select: { id: true, seller: { select: { id: true, name: true } } },
  });
}

// ─────────────────────────────────────────────────────────────
// Pedidos históricos (carga por archivo)
// ─────────────────────────────────────────────────────────────

/**
 * Valida un pedido histórico y calcula sus importes sin escribir nada. La
 * carga masiva lo usa tal cual para simular, así la vista previa y la
 * ejecución recorren las mismas reglas.
 */
export async function prepareHistoricalOrder(
  user: SessionUser,
  input: HistoricalOrderInput,
) {
  const client = await prisma.client.findUnique({
    where: { id: input.clientId },
    select: {
      id: true,
      ownerId: true,
      paymentTerms: true,
      priceListId: true,
      billingMode: true,
      addresses: {
        where: { active: true },
        orderBy: { isPrimary: "desc" },
        select: { id: true },
      },
    },
  });
  if (!client) throw new NotFoundError("El cliente");

  if (input.addressId && !(await prisma.clientAddress.count({
    where: { id: input.addressId, clientId: client.id },
  }))) {
    throw new BusinessRuleError("La sede de entrega no pertenece a este cliente.");
  }

  const sellerId = await resolveOrderSeller(user, input.sellerId, client.ownerId, {
    allowInactive: true,
  });
  const { totals, data } = await buildOrderItems(client.priceListId, input.items, {
    includeInactive: true,
  });

  const paid = input.paidAmount ?? totals.total;
  if (paid > totals.total) {
    throw new BusinessRuleError(
      `Lo pagado (${paid.toLocaleString("es-CO")}) supera el total del pedido (${totals.total.toLocaleString("es-CO")}).`,
    );
  }

  // La venta del pedido usa el mismo número. Si ya existía sin pedido (el
  // histórico del Excel comercial), se le vincula; con pedido, es otra venta.
  const existingQuote = await prisma.quote.findUnique({
    where: { code: input.externalRef },
    select: { id: true, clientId: true, orderId: true },
  });
  if (existingQuote?.orderId) {
    throw new ConflictError(`La venta ${input.externalRef} ya tiene un pedido.`);
  }
  if (existingQuote && existingQuote.clientId !== client.id) {
    throw new BusinessRuleError(
      `Ya hay una venta ${input.externalRef} de otro cliente: revisa el número.`,
    );
  }

  return {
    client,
    sellerId,
    addressId: input.addressId ?? client.addresses[0]?.id,
    totals,
    items: data,
    paid,
    existingQuoteId: existingQuote?.id,
  };
}

/**
 * Registra una venta que ya ocurrió: entra ENTREGADO, con sus precios y su
 * fecha, cuenta para metas, reportes y cartera, y **no descuenta
 * inventario** (esa mercancía ya salió; descontarla hoy descuadraría los
 * lotes). `externalRef` la hace idempotente.
 */
export async function importHistoricalOrder(
  user: SessionUser,
  input: HistoricalOrderInput,
) {
  const prepared = await prepareHistoricalOrder(user, input);

  try {
    return await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          externalRef: input.externalRef,
          clientId: prepared.client.id,
          addressId: prepared.addressId,
          sellerId: prepared.sellerId,
          status: OrderStatus.ENTREGADO,
          channel: input.channel,
          orderDate: input.orderDate,
          confirmedAt: input.orderDate,
          deliveredAt: input.deliveredAt,
          requestedDeliveryDate: calendarDateOf(input.deliveredAt),
          paymentTerms: input.paymentTerms ?? prepared.client.paymentTerms,
          paymentStatus: paymentStatusFor(prepared.totals.total, 0),
          notes: input.notes,
          subtotal: prepared.totals.subtotal,
          discount: prepared.totals.discount,
          tax: prepared.totals.tax,
          total: prepared.totals.total,
          items: { create: prepared.items },
        },
        select: { id: true, orderNumber: true, total: true },
      });

      // Toda venta se ve en el módulo Ventas: el tablero de pedidos y la
      // columna Facturado salen de la cotización vinculada.
      const quoteStatus = input.invoiced ? QuoteStatus.FACTURADO : QuoteStatus.PENDIENTE_FACTURAR;
      if (prepared.existingQuoteId) {
        await tx.quote.update({
          where: { id: prepared.existingQuoteId },
          data: { orderId: order.id, status: quoteStatus },
        });
      } else {
        await tx.quote.create({
          data: {
            code: input.externalRef,
            clientId: prepared.client.id,
            addressId: prepared.addressId,
            sellerId: prepared.sellerId,
            status: quoteStatus,
            quoteDate: input.orderDate,
            billingMode: prepared.client.billingMode,
            subtotal: prepared.totals.subtotal,
            discount: prepared.totals.discount,
            tax: prepared.totals.tax,
            total: prepared.totals.total,
            notes: input.notes,
            orderId: order.id,
            items: { create: prepared.items },
          },
        });
      }

      // El cobro pasa por la misma regla de saldo que /cartera.
      if (prepared.paid > 0) {
        await recordPayment(tx, user, order.id, {
          amount: prepared.paid,
          method: input.paymentMethod,
          paidAt: input.deliveredAt,
          reference: `Histórico ${input.externalRef}`,
        });
      }

      return order;
    });
  } catch (error) {
    // Dos cargas a la vez con el mismo número: gana la primera.
    if ((error as { code?: string }).code === "P2002") {
      throw new ConflictError(`El pedido ${input.externalRef} ya estaba cargado.`);
    }
    throw error;
  }
}

/**
 * Fecha de calendario (medianoche UTC) del día en Bogotá de un momento, que es
 * como se guarda `requestedDeliveryDate`.
 */
function calendarDateOf(instant: Date): Date {
  return new Date(`${bogotaDay(instant)}T00:00:00.000Z`);
}

/** Solo se puede editar el contenido mientras el pedido sea BORRADOR. */
export async function updateOrder(
  user: SessionUser,
  id: string,
  input: OrderUpdateInput,
) {
  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      sellerId: true,
      clientId: true,
      client: { select: { id: true, priceListId: true } },
    },
  });

  if (!order) throw new NotFoundError("El pedido");
  await assertCanAccess(user, order);

  if (order.status !== OrderStatus.BORRADOR) {
    throw new BusinessRuleError(
      "Solo se puede modificar un pedido en borrador. Cancélalo y crea uno nuevo.",
    );
  }

  // Sin líneas nuevas, se actualizan únicamente los datos de cabecera.
  if (!input.items) {
    return prisma.order.update({
      where: { id },
      data: {
        addressId: input.addressId,
        channel: input.channel,
        requestedDeliveryDate: input.requestedDeliveryDate,
        notes: input.notes,
      },
      include: { items: true },
    });
  }

  const { totals, data } = await buildOrderItems(
    order.client.priceListId,
    input.items,
  );

  return prisma.$transaction(async (tx) => {
    await tx.orderItem.deleteMany({ where: { orderId: id } });

    return tx.order.update({
      where: { id },
      data: {
        addressId: input.addressId,
        channel: input.channel,
        requestedDeliveryDate: input.requestedDeliveryDate,
        notes: input.notes,
        subtotal: totals.subtotal,
        discount: totals.discount,
        tax: totals.tax,
        total: totals.total,
        items: { create: data },
      },
      include: { items: true },
    });
  });
}

/**
 * Anulación de la factura de un pedido ya **entregado** (el tendero no pagó o
 * devolvió todo). Es la única salida de ENTREGADO: el pedido pasa a CANCELADO,
 * con lo que deja de contar en cartera, metas y reportes, y la pulpa vuelve.
 *
 * - Vendible: reingresa a los lotes de donde salió (como una cancelación).
 * - Dañada: queda en el kardex como DEVOLUCION_DANADA y no suma stock.
 *
 * Un pedido con pagos no se anula aquí: el dinero recibido se devuelve fuera
 * del CRM y `Payment` es solo-inserción, así que el saldo quedaría negativo.
 * Las devoluciones que no tocan la factura (cambio, reprogramación) van por
 * `registerOrderExchange` en inventario.
 */
export async function annulDeliveredOrder(
  user: SessionUser,
  id: string,
  input: { reason: string; condition: "VENDIBLE" | "DANADA" },
) {
  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      clientId: true,
      stockAppliedAt: true,
      payments: { select: { amount: true } },
    },
  });
  if (!order) throw new NotFoundError("El pedido");
  if (order.status !== OrderStatus.ENTREGADO) {
    throw new BusinessRuleError("Solo se anula así un pedido ya entregado.");
  }
  const paid = order.payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
  if (paid > 0) {
    throw new BusinessRuleError(
      "El pedido tiene pagos registrados: no se puede anular la factura completa. Registra el cambio o devolución sin afectar la venta.",
    );
  }

  const exchanges = await prisma.stockMovement.count({
    where: {
      orderId: id,
      type: { in: [StockMovementType.DEVOLUCION, StockMovementType.DEVOLUCION_DANADA] },
    },
  });
  if (exchanges > 0) {
    throw new BusinessRuleError(
      "El pedido ya tiene cambios o devoluciones registrados: anularlo completo devolvería dos veces la pulpa.",
    );
  }

  const reason = `Anulación de factura: ${input.reason}`;
  const now = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    if (input.condition === "VENDIBLE") {
      await returnStockForOrder(tx, id, user.id, reason);
    } else {
      const sold = await tx.stockMovement.findMany({
        where: { orderId: id, type: StockMovementType.SALIDA_VENTA },
        select: { variantId: true, lotId: true, quantity: true },
      });
      for (const movement of sold) {
        await tx.stockMovement.create({
          data: {
            type: StockMovementType.DEVOLUCION_DANADA,
            variantId: movement.variantId,
            lotId: movement.lotId,
            quantity: Math.abs(Number(movement.quantity)),
            orderId: id,
            userId: user.id,
            reason,
          },
        });
      }
    }

    return tx.order.update({
      where: { id },
      data: {
        status: OrderStatus.CANCELADO,
        cancelledAt: now,
        cancelReason: reason,
        stockAppliedAt: null,
      },
    });
  });

  await refreshClientSalesStats(updated.clientId);
  return updated;
}

/**
 * Cambia el estado de un pedido y ejecuta los efectos de inventario:
 * confirmar descuenta stock por FEFO, cancelar lo devuelve.
 */
export async function changeOrderStatus(
  user: SessionUser,
  id: string,
  input: OrderStatusChangeInput,
) {
  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      sellerId: true,
      clientId: true,
      stockAppliedAt: true,
      items: { select: { id: true } },
    },
  });

  if (!order) throw new NotFoundError("El pedido");
  await assertCanAccess(user, order);

  if (order.status === input.status) return order;

  if (!canTransition(order.status, input.status)) {
    throw new BusinessRuleError(
      `No se puede pasar un pedido de "${order.status}" a "${input.status}".`,
    );
  }

  if (input.status === OrderStatus.CANCELADO && !input.reason) {
    throw new BusinessRuleError("Indica el motivo de la cancelación.");
  }

  if (input.status === OrderStatus.CONFIRMADO && order.items.length === 0) {
    throw new BusinessRuleError("No se puede confirmar un pedido sin productos.");
  }

  const now = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    // `stockAppliedAt` hace la reserva idempotente: aunque se reintente la
    // confirmación, el inventario se descuenta una sola vez.
    if (input.status === OrderStatus.CONFIRMADO && !order.stockAppliedAt) {
      await allocateStockForOrder(tx, id, user.id);
    }

    if (input.status === OrderStatus.CANCELADO && order.stockAppliedAt) {
      await returnStockForOrder(
        tx,
        id,
        user.id,
        input.reason ?? "Cancelación de pedido",
      );
    }

    return tx.order.update({
      where: { id },
      data: {
        status: input.status,
        ...(input.status === OrderStatus.CONFIRMADO
          ? { confirmedAt: now, stockAppliedAt: order.stockAppliedAt ?? now }
          : {}),
        ...(input.status === OrderStatus.ENTREGADO ? { deliveredAt: now } : {}),
        ...(input.status === OrderStatus.CANCELADO
          ? {
              cancelledAt: now,
              cancelReason: input.reason,
              // El stock ya volvió a bodega: deja de estar aplicado.
              stockAppliedAt: null,
            }
          : {}),
      },
    });
  });

  // Confirmar o cancelar cambia lo que cuenta como venta del cliente.
  await refreshClientSalesStats(updated.clientId);
  return updated;
}
