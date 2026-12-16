import { prisma } from "../db";
import { findDefaultPriceList } from "./default-price-list";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../errors";
import { scopeToOwnPortfolio, type SessionUser } from "../guards";
import { BillingMode, UserRole } from "@/generated/prisma/enums";
import { calculateNitDv } from "@/lib/nit";
import { parseNegotiation } from "@/lib/quote-discount";
import { contactWhatsappKey } from "@/lib/whatsapp";
import {
  computePurchaseProfile,
  type ProfileOrder,
} from "@/lib/purchase-profile";
import type {
  AddressCreateInput,
  ClientCreateInput,
  ClientListQuery,
  ClientUpdateInput,
  ContactCreateInput,
  ContactUpdateInput,
  AddressUpdateInput,
} from "../validators/clients";
import { assertZoneAssignable } from "./zones";

/**
 * Lógica de negocio de clientes.
 *
 * Reglas que se aplican aquí, no en la UI ni en las rutas:
 * - Un VENDEDOR solo ve y edita la cartera que tiene asignada.
 * - Solo un ADMIN puede reasignar el vendedor responsable de un cliente.
 * - El NIT es único; si falta el DV, se calcula.
 * - Solo puede haber un contacto y una sede marcados como principales.
 */

/** Campos que se listan en la tabla de clientes. */
const listSelect = {
  id: true,
  sequence: true,
  businessName: true,
  tradeName: true,
  nit: true,
  nitDv: true,
  type: true,
  status: true,
  phone: true,
  email: true,
  createdAt: true,
  owner: { select: { id: true, name: true } },
  _count: { select: { orders: true } },
} as const;

export async function listClients(user: SessionUser, query: ClientListQuery) {
  const { search, status, type, ownerId, locality, orderDay, page, pageSize } = query;

  // Los clientes que suelen pedir ese día salen de sus pedidos: no hay un
  // campo guardado que se desactualice.
  const dayClientIds =
    orderDay === undefined ? undefined : await clientIdsOrderingOn(user, orderDay);

  const where = {
    ...scopeToOwnPortfolio(user),
    // Un prospecto (agendó una visita pero aún no tiene cotización) no es
    // cliente: vive en el pipeline hasta que se le cotiza.
    status: status && status !== "PROSPECTO" ? status : { not: "PROSPECTO" as const },
    ...(type ? { type } : {}),
    ...(locality
      ? {
          addresses: {
            some: {
              active: true,
              locality: { equals: locality, mode: "insensitive" as const },
            },
          },
        }
      : {}),
    ...(dayClientIds ? { id: { in: dayClientIds } } : {}),
    // El filtro explícito por vendedor solo tiene sentido para quien ve todo;
    // a un VENDEDOR el scope ya lo limita a su propia cartera.
    ...(ownerId && user.role !== UserRole.VENDEDOR ? { ownerId } : {}),
    ...(search
      ? {
          OR: [
            { businessName: { contains: search, mode: "insensitive" as const } },
            { tradeName: { contains: search, mode: "insensitive" as const } },
            { nit: { contains: search } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.client.findMany({
      where,
      select: listSelect,
      orderBy: { businessName: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.client.count({ where }),
  ]);

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/**
 * Clientes cuyo día habitual de pedido es el indicado (0 = domingo, hora de
 * Bogotá). Se calcula sobre pedidos reales, sin cancelados, de la cartera que
 * el usuario puede ver.
 */
async function clientIdsOrderingOn(user: SessionUser, weekday: number): Promise<string[]> {
  const orders = await prisma.order.findMany({
    where: {
      status: { not: "CANCELADO" },
      client: scopeToOwnPortfolio(user),
    },
    select: { clientId: true, orderDate: true, total: true },
  });

  const byClient = new Map<string, ProfileOrder[]>();
  for (const order of orders) {
    const list = byClient.get(order.clientId) ?? [];
    list.push({ orderDate: order.orderDate, total: Number(order.total), items: [] });
    byClient.set(order.clientId, list);
  }

  return [...byClient.entries()]
    .filter(([, list]) => computePurchaseProfile(list).usualWeekdays.includes(weekday))
    .map(([clientId]) => clientId);
}

/** Hábitos de compra del cliente: frecuencia, día, sabores y pedido habitual. */
export async function getClientPurchaseProfile(user: SessionUser, clientId: string) {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { ownerId: true },
  });
  if (!client) throw new NotFoundError("El cliente");
  assertCanAccess(user, client.ownerId);

  const orders = await prisma.order.findMany({
    where: { clientId, status: { not: "CANCELADO" } },
    select: {
      orderDate: true,
      total: true,
      items: { select: { productNameSnapshot: true, quantity: true } },
    },
  });

  return computePurchaseProfile(
    orders.map((order) => ({
      orderDate: order.orderDate,
      total: Number(order.total),
      items: order.items.map((item) => ({
        name: item.productNameSnapshot,
        quantity: Number(item.quantity),
      })),
    })),
  );
}

/** Ficha completa del cliente, con contactos, sedes y actividad reciente. */
export async function getClient(user: SessionUser, id: string) {
  const client = await prisma.client.findUnique({
    where: { id },
    include: {
      owner: { select: { id: true, name: true, email: true } },
      salesDelegates: { select: { id: true, name: true } },
      priceList: { select: { id: true, name: true } },
      contacts: {
        where: { active: true },
        orderBy: [{ isPrimary: "desc" }, { firstName: "asc" }],
      },
      addresses: {
        where: { active: true },
        orderBy: [{ isPrimary: "desc" }, { label: "asc" }],
        include: { zone: { select: { id: true, name: true } } },
      },
      orders: {
        orderBy: { orderDate: "desc" },
        take: 10,
        select: {
          id: true,
          orderNumber: true,
          status: true,
          total: true,
          orderDate: true,
        },
      },
      opportunities: {
        orderBy: [{ closedAt: "asc" }, { updatedAt: "desc" }],
        select: {
          id: true,
          title: true,
          stage: true,
          estimatedValue: true,
          expectedCloseDate: true,
        },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 15,
        include: { user: { select: { id: true, name: true } } },
      },
    },
  });

  if (!client) throw new NotFoundError("El cliente");
  assertCanAccess(user, client.ownerId);

  return client;
}

/** Un VENDEDOR solo puede tocar clientes de su cartera. */
function assertCanAccess(user: SessionUser, ownerId: string | null) {
  if (user.role === UserRole.VENDEDOR && ownerId !== user.id) {
    throw new ForbiddenError("Este cliente no está en tu cartera.");
  }
}

async function assertNitIsFree(nit: string, excludeClientId?: string) {
  const existing = await prisma.client.findUnique({
    where: { nit },
    select: { id: true, businessName: true },
  });

  if (existing && existing.id !== excludeClientId) {
    throw new ConflictError(
      `El NIT ya está registrado para "${existing.businessName}".`,
    );
  }
}

/** "15-10" → columnas de la negociación; null la quita; undefined no la toca. */
function negotiationColumns(negotiation: string | null | undefined) {
  if (negotiation === undefined) return {};
  const parsed = negotiation === null ? null : parseNegotiation(negotiation);
  return {
    negotiationFirstPct: parsed?.first ?? null,
    negotiationNextPct: parsed?.next ?? null,
  };
}

/**
 * La forma de facturación (factura o remisión) la decide administración:
 * define qué documento recibe el cliente y no se negocia por cotización.
 */
function assertCanSetBillingMode(user: SessionUser, changing: boolean) {
  if (changing && user.role !== UserRole.ADMIN) {
    throw new ForbiddenError("Solo un administrador puede cambiar la forma de facturación.");
  }
}

/** Las condiciones comerciales especiales las fija administración, no el vendedor. */
function assertCanSetDelegates(user: SessionUser, changing: boolean) {
  if (changing && user.role !== UserRole.ADMIN) {
    throw new ForbiddenError("Solo un administrador asigna vendedores delegados.");
  }
}

/** Solo un VENDEDOR activo puede ser delegado de un cliente. */
async function assertDelegatesAreSellers(ids: string[]) {
  const unique = [...new Set(ids)];
  const found = await prisma.user.count({
    where: { id: { in: unique }, role: UserRole.VENDEDOR, active: true },
  });
  if (found !== unique.length) {
    throw new BusinessRuleError("Los vendedores delegados deben ser vendedores activos.");
  }
}

function assertCanSetSuperDistributor(user: SessionUser, changing: boolean) {
  if (changing && user.role !== UserRole.ADMIN) {
    throw new ForbiddenError("Solo un administrador puede marcar superdistribuidores.");
  }
}

function assertCanSetNegotiation(user: SessionUser, changing: boolean) {
  if (changing && user.role !== UserRole.ADMIN) {
    throw new ForbiddenError("Solo un administrador puede definir la negociación especial.");
  }
}

export async function createClient(user: SessionUser, input: ClientCreateInput) {
  if (input.nit) await assertNitIsFree(input.nit);

  // Un vendedor siempre queda como responsable de lo que crea; un ADMIN
  // puede asignar la cartera a otro usuario.
  const ownerId =
    user.role === UserRole.VENDEDOR ? user.id : (input.ownerId ?? user.id);

  // La lista de precios por defecto aplica si no se indica otra.
  const priceListId =
    input.priceListId ??
    (
      await findDefaultPriceList(prisma)
    )?.id;

  const { negotiation, salesDelegateIds, ...clientData } = input;
  assertCanSetNegotiation(user, negotiation !== undefined && negotiation !== null);
  assertCanSetDelegates(user, (salesDelegateIds?.length ?? 0) > 0);
  if (salesDelegateIds?.length) await assertDelegatesAreSellers(salesDelegateIds);
  assertCanSetSuperDistributor(user, clientData.isSuperDistributor === true);
  // Quien no es ADMIN crea con la forma por defecto (la del esquema).
  assertCanSetBillingMode(user, clientData.billingMode !== BillingMode.FACTURA);

  return prisma.client.create({
    data: {
      ...clientData,
      ...negotiationColumns(negotiation),
      ownerId,
      priceListId,
      ...(salesDelegateIds?.length
        ? { salesDelegates: { connect: salesDelegateIds.map((id) => ({ id })) } }
        : {}),
      // Si dieron el NIT sin DV, se calcula en vez de dejarlo vacío.
      nitDv: input.nit ? (input.nitDv ?? calculateNitDv(input.nit)) : undefined,
    },
  });
}

export async function updateClient(
  user: SessionUser,
  id: string,
  input: ClientUpdateInput,
) {
  const current = await prisma.client.findUnique({
    where: { id },
    select: {
      id: true,
      ownerId: true,
      nit: true,
      billingMode: true,
      isSuperDistributor: true,
      negotiationFirstPct: true,
      negotiationNextPct: true,
      salesDelegates: { select: { id: true } },
    },
  });

  if (!current) throw new NotFoundError("El cliente");
  assertCanAccess(user, current.ownerId);

  if (input.nit && input.nit !== current.nit) {
    await assertNitIsFree(input.nit, id);
  }

  // Reasignar la cartera es decisión de administración.
  const { ownerId, negotiation, salesDelegateIds, ...rest } = input;

  // El formulario reenvía los actuales: solo cuenta si de verdad cambian.
  const currentDelegates = current.salesDelegates.map((d) => d.id).sort().join(",");
  const delegatesChange =
    salesDelegateIds !== undefined &&
    [...new Set(salesDelegateIds)].sort().join(",") !== currentDelegates;
  assertCanSetDelegates(user, delegatesChange);
  if (delegatesChange && salesDelegateIds.length) await assertDelegatesAreSellers(salesDelegateIds);

  // El formulario reenvía el valor actual: solo cuenta si de verdad cambia.
  const currentNegotiation =
    current.negotiationFirstPct === null || current.negotiationNextPct === null
      ? null
      : `${current.negotiationFirstPct}-${current.negotiationNextPct}`;
  const requested = negotiation ? parseNegotiation(negotiation) : null;
  const requestedText = requested ? `${requested.first}-${requested.next}` : null;
  assertCanSetNegotiation(
    user,
    negotiation !== undefined && requestedText !== currentNegotiation,
  );
  // El formulario reenvía el valor actual: solo cuenta si de verdad cambia.
  assertCanSetBillingMode(
    user,
    rest.billingMode !== undefined && rest.billingMode !== current.billingMode,
  );
  // El formulario reenvía el valor actual: solo cuenta si de verdad cambia.
  assertCanSetSuperDistributor(
    user,
    rest.isSuperDistributor !== undefined && rest.isSuperDistributor !== current.isSuperDistributor,
  );
  if (ownerId !== undefined && user.role !== UserRole.ADMIN) {
    throw new ForbiddenError("Solo un administrador puede reasignar clientes.");
  }

  const nit = input.nit ?? current.nit;

  return prisma.client.update({
    where: { id },
    data: {
      ...rest,
      ...negotiationColumns(negotiation),
      ...(ownerId !== undefined ? { ownerId } : {}),
      ...(delegatesChange
        ? { salesDelegates: { set: [...new Set(salesDelegateIds)].map((id) => ({ id })) } }
        : {}),
      ...(nit ? { nitDv: input.nitDv ?? calculateNitDv(nit) } : {}),
    },
  });
}

// ── Contactos ────────────────────────────────────────────────

export async function addContact(
  user: SessionUser,
  clientId: string,
  input: ContactCreateInput,
) {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { ownerId: true },
  });
  if (!client) throw new NotFoundError("El cliente");
  assertCanAccess(user, client.ownerId);

  return prisma.$transaction(async (tx) => {
    // "Principal" es excluyente: marcar uno desmarca al anterior.
    if (input.isPrimary) {
      await tx.contact.updateMany({
        where: { clientId, isPrimary: true },
        data: { isPrimary: false },
      });
    }

    return tx.contact.create({
      data: { ...input, clientId, whatsappE164: contactWhatsappKey(input) },
    });
  });
}

/** Comprueba que el contacto pertenece a un cliente al que se puede acceder. */
async function assertOwnsContact(user: SessionUser, contactId: string) {
  const contact = await prisma.contact.findUnique({
    where: { id: contactId },
    select: {
      id: true,
      clientId: true,
      whatsapp: true,
      phone: true,
      client: { select: { ownerId: true } },
    },
  });
  if (!contact) throw new NotFoundError("El contacto");
  assertCanAccess(user, contact.client.ownerId);

  return contact;
}

export async function updateContact(
  user: SessionUser,
  contactId: string,
  input: ContactUpdateInput,
) {
  const contact = await assertOwnsContact(user, contactId);

  // La llave de WhatsApp se recalcula solo si llega alguno de los dos números,
  // combinando lo que llega con lo que ya estaba guardado. `undefined` es "sin
  // cambio" para Prisma, así que aquí significa lo mismo.
  const touchesNumbers =
    input.whatsapp !== undefined || input.phone !== undefined;
  const whatsappE164 = touchesNumbers
    ? contactWhatsappKey({
        whatsapp: input.whatsapp ?? contact.whatsapp,
        phone: input.phone ?? contact.phone,
      })
    : undefined;

  return prisma.$transaction(async (tx) => {
    if (input.isPrimary) {
      await tx.contact.updateMany({
        where: { clientId: contact.clientId, isPrimary: true, id: { not: contactId } },
        data: { isPrimary: false },
      });
    }

    return tx.contact.update({
      where: { id: contactId },
      data: { ...input, ...(touchesNumbers ? { whatsappE164 } : {}) },
    });
  });
}

/**
 * Da de baja un contacto. No se borra: las actividades registradas lo
 * referencian y perderlo dejaría la bitácora sin interlocutor.
 */
export async function deactivateContact(user: SessionUser, contactId: string) {
  const contact = await assertOwnsContact(user, contactId);

  return prisma.$transaction(async (tx) => {
    const deactivated = await tx.contact.update({
      where: { id: contactId },
      data: { active: false, isPrimary: false },
    });

    // Si era el principal, asciende otro para que el cliente no quede sin
    // interlocutor a quién llamar.
    const replacement = await tx.contact.findFirst({
      where: { clientId: contact.clientId, active: true },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (replacement) {
      await tx.contact.update({
        where: { id: replacement.id },
        data: { isPrimary: true },
      });
    }

    return deactivated;
  });
}

// ── Sedes de entrega ─────────────────────────────────────────

export async function addAddress(
  user: SessionUser,
  clientId: string,
  input: AddressCreateInput,
) {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { ownerId: true },
  });
  if (!client) throw new NotFoundError("El cliente");
  assertCanAccess(user, client.ownerId);
  await assertZoneAssignable(input.zoneId);

  return prisma.$transaction(async (tx) => {
    const existingCount = await tx.clientAddress.count({
      where: { clientId, active: true },
    });

    // La primera sede que se registra es, necesariamente, la principal.
    const isPrimary = existingCount === 0 ? true : input.isPrimary;

    if (isPrimary) {
      await tx.clientAddress.updateMany({
        where: { clientId, isPrimary: true },
        data: { isPrimary: false },
      });
    }

    return tx.clientAddress.create({
      data: { ...input, clientId, isPrimary },
    });
  });
}

/** Comprueba que la sede pertenece a un cliente al que se puede acceder. */
async function assertOwnsAddress(user: SessionUser, addressId: string) {
  const address = await prisma.clientAddress.findUnique({
    where: { id: addressId },
    select: {
      id: true,
      clientId: true,
      zoneId: true,
      client: { select: { ownerId: true } },
    },
  });
  if (!address) throw new NotFoundError("La sede");
  assertCanAccess(user, address.client.ownerId);

  return address;
}

export async function updateAddress(
  user: SessionUser,
  addressId: string,
  input: AddressUpdateInput,
) {
  const address = await assertOwnsAddress(user, addressId);
  await assertZoneAssignable(input.zoneId, address.zoneId);

  return prisma.$transaction(async (tx) => {
    if (input.isPrimary) {
      await tx.clientAddress.updateMany({
        where: {
          clientId: address.clientId,
          isPrimary: true,
          id: { not: addressId },
        },
        data: { isPrimary: false },
      });
    }

    return tx.clientAddress.update({ where: { id: addressId }, data: input });
  });
}

/**
 * Da de baja una sede. No se borra: los pedidos ya despachados apuntan a ella
 * y perderla dejaría sin dirección la remisión de una entrega pasada.
 */
export async function deactivateAddress(user: SessionUser, addressId: string) {
  const address = await assertOwnsAddress(user, addressId);

  const remaining = await prisma.clientAddress.count({
    where: { clientId: address.clientId, active: true, id: { not: addressId } },
  });

  // Sin ninguna sede activa no se le puede despachar nada al cliente.
  if (remaining === 0) {
    throw new BusinessRuleError(
      "Es la única sede activa del cliente. Registra otra antes de darla de baja.",
    );
  }

  return prisma.$transaction(async (tx) => {
    const deactivated = await tx.clientAddress.update({
      where: { id: addressId },
      data: { active: false, isPrimary: false },
    });

    const replacement = await tx.clientAddress.findFirst({
      where: { clientId: address.clientId, active: true },
      orderBy: { createdAt: "asc" },
      select: { id: true, isPrimary: true },
    });
    if (replacement && !replacement.isPrimary) {
      await tx.clientAddress.update({
        where: { id: replacement.id },
        data: { isPrimary: true },
      });
    }

    return deactivated;
  });
}
