import { formatCOP } from "@/lib/format";
import { PRESENTATION_LABEL } from "@/lib/labels";
import { parseBoolean } from "@/lib/import/values";
import { LotStatus } from "@/generated/prisma/enums";
import { prisma } from "../../db";
import { BusinessRuleError, ValidationError } from "../../errors";
import { createQuote, getQuoteDiscountPolicy, prepareQuote } from "../../services/quotes";
import { todayInBogota } from "../../services/routes";
import { quoteCreateSchema } from "../../validators/quotes";
import {
  loadClientIndex,
  loadUserIndex,
  loadVariantIndex,
  requireClient,
  resolveClientAddress,
  resolveUser,
  resolveVariant,
  type ClientIndex,
  type UserIndex,
  type VariantIndex,
} from "../context";
import { comparisonKey, dateValue, decimal, digits, enumValue, requiredText, text } from "../helpers";
import type { GroupImporter, NumberedRecord, ProcessOptions, RowResult } from "../runner";
import { assertSame, firstText } from "./orders";

/**
 * Carga masiva de ventas nuevas (por despachar).
 *
 * Cada venta es exactamente una Nueva venta: pasa por `createQuote`, que
 * aplica la lista de precios del cliente, la política de descuento, el
 * bloqueo por mora y reserva inventario por FEFO. La simulación usa
 * `prepareQuote` (las mismas validaciones, sin escribir) y además comprueba
 * el stock disponible, descontando lo que ya pidieron las ventas anteriores
 * del mismo lote.
 */

type Ctx = {
  clients: ClientIndex;
  variants: VariantIndex;
  users: UserIndex;
  /** Números de venta ya cargados, de la base y de unidades anteriores. */
  seen: Set<string>;
  /** Stock vendible por variante; la simulación lo va consumiendo. */
  stock: Map<string, number>;
};

/** Una fecha del archivo, como fecha de calendario (medianoche UTC). */
function calendarDate(day: Date): Date {
  return new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));
}

export const newSalesImporter: GroupImporter<Ctx> = {
  groupBy: "externalRef",
  unit: { one: "venta", many: "ventas" },

  async load(records) {
    const codes = [
      ...new Set(records.map((record) => text(record, "externalRef")).filter(Boolean)),
    ] as string[];

    const [clients, variants, users, existing, lots] = await Promise.all([
      loadClientIndex(),
      loadVariantIndex(),
      // Una venta nueva solo se atribuye a quien sigue activo.
      loadUserIndex(),
      codes.length > 0
        ? prisma.quote.findMany({ where: { code: { in: codes } }, select: { code: true } })
        : Promise.resolve([]),
      prisma.lot.groupBy({
        by: ["variantId"],
        where: { status: LotStatus.DISPONIBLE, quantityAvailable: { gt: 0 } },
        _sum: { quantityAvailable: true },
      }),
    ]);

    return {
      clients,
      variants,
      users,
      seen: new Set(existing.map((quote) => comparisonKey(quote.code))),
      stock: new Map(
        lots.map((lot) => [lot.variantId, Number(lot._sum.quantityAvailable ?? 0)]),
      ),
    };
  },

  async processGroup(
    rows: NumberedRecord[],
    ctx: Ctx,
    options: ProcessOptions,
  ): Promise<RowResult> {
    const head = rows[0].record;
    const code = requiredText(head, "externalRef", "Número de venta");

    for (const [key, label] of [
      ["clientNit", "NIT del cliente"],
      ["clientName", "Cliente"],
      ["address", "Sede"],
      ["seller", "Vendedor"],
      ["requestedDeliveryDate", "Fecha de entrega"],
      ["discountPercent", "Descuento (%)"],
    ] as const) {
      assertSame(rows, key, label);
    }

    const client = requireClient(ctx.clients, {
      nit: digits(firstText(rows, "clientNit")),
      name: firstText(rows, "clientName"),
    });
    const label = `Venta ${code} · ${client.businessName}`;

    if (ctx.seen.has(comparisonKey(code))) {
      return { action: "omitir", label, message: "Ese número de venta ya estaba cargado." };
    }

    const deliveredRaw = firstText(rows, "delivered");
    if (deliveredRaw !== undefined && parseBoolean(deliveredRaw) === true) {
      throw new BusinessRuleError(
        "Entregado = Sí: una venta ya entregada se carga en Ventas históricas.",
      );
    }

    const deliveryRow =
      rows.find(({ record }) => text(record, "requestedDeliveryDate"))?.record ?? head;
    const deliveryDay = dateValue(deliveryRow, "requestedDeliveryDate", "Fecha de entrega");
    const requestedDeliveryDate = deliveryDay ? calendarDate(deliveryDay) : undefined;
    if (
      requestedDeliveryDate &&
      requestedDeliveryDate.toISOString().slice(0, 10) < todayInBogota()
    ) {
      throw new ValidationError("Fecha de entrega: ya pasó. Una venta nueva se entrega de hoy en adelante.");
    }

    const seller = resolveUser(ctx.users, firstText(rows, "seller"));
    const addressId = await resolveClientAddress(client, firstText(rows, "address"), {
      activeOnly: true,
    });

    const discountRow = rows.find(({ record }) => text(record, "discountPercent"))?.record ?? head;
    const requestedPct = decimal(discountRow, "discountPercent", "Descuento (%)");

    const filePrices: (number | undefined)[] = [];
    const items = rows.map(({ line, record }) => {
      try {
        const variant = resolveVariant(ctx.variants, {
          sku: text(record, "sku"),
          flavor: text(record, "flavor"),
          presentation: enumValue(record, "presentation", PRESENTATION_LABEL, "Presentación"),
        });
        const quantity = decimal(record, "quantity", "Cantidad");
        if (quantity === undefined) throw new ValidationError("Cantidad: es obligatoria.");
        filePrices.push(decimal(record, "unitPrice", "Precio unitario"));
        // Sin precio: lo pone la lista del cliente, igual que en Nueva venta.
        return { variantId: variant.id, quantity, discount: 0 };
      } catch (error) {
        if (rows.length > 1 && error instanceof Error) {
          error.message = `Fila ${line}: ${error.message}`;
        }
        throw error;
      }
    });

    // Un cliente nuevo lleva el 15 % fijo: el número del archivo no lo cambia.
    const policy = await getQuoteDiscountPolicy(options.user, client.id, addressId);
    const notes: string[] = [];
    let discountPercent: number | undefined = requestedPct;
    if (policy.fixed) {
      if (requestedPct !== undefined && requestedPct !== policy.suggested) {
        notes.push(`cliente nuevo: ${policy.suggested} % fijo (el archivo decía ${requestedPct} %)`);
      }
      discountPercent = undefined;
    }

    const input = quoteCreateSchema.parse({
      clientId: client.id,
      addressId,
      sellerId: seller?.id,
      discountPercent,
      notes: firstText(rows, "notes"),
      items,
    });

    // Las mismas validaciones del guardado, con el descuento definitivo.
    const prepared = await prepareQuote(options.user, { ...input, clientId: client.id });

    // Precios del archivo distintos de la lista: se avisa, manda la lista.
    const differing = prepared.data.filter((item, index) => {
      const filePrice = filePrices[index];
      return filePrice !== undefined && Math.abs(filePrice - Number(item.unitPrice)) >= 1;
    });
    if (differing.length > 0) {
      notes.push(
        `precio de lista distinto al del archivo en ${differing.map((item) => item.skuSnapshot).join(", ")}`,
      );
    }

    // Stock: la simulación no reserva, así que se lleva la cuenta aquí.
    const needed = new Map<string, number>();
    for (const item of prepared.data) {
      needed.set(item.variantId, (needed.get(item.variantId) ?? 0) + Number(item.quantity));
    }
    const short = prepared.data.filter(
      (item, index, all) =>
        all.findIndex((other) => other.variantId === item.variantId) === index &&
        (ctx.stock.get(item.variantId) ?? 0) < needed.get(item.variantId)!,
    );
    if (short.length > 0) {
      throw new BusinessRuleError(
        `Stock insuficiente: ${short
          .map(
            (item) =>
              `${item.skuSnapshot} (pide ${needed.get(item.variantId)}, hay ${ctx.stock.get(item.variantId) ?? 0})`,
          )
          .join(", ")}.`,
      );
    }

    const quote = options.dryRun
      ? null
      : await createQuote(options.user, input, { code, requestedDeliveryDate });

    for (const [variantId, quantity] of needed) {
      ctx.stock.set(variantId, (ctx.stock.get(variantId) ?? 0) - quantity);
    }
    ctx.seen.add(comparisonKey(code));

    const total = quote ? Number(quote.total) : prepared.totals.total;
    const sellerName = seller?.name ?? "responsable del cliente";

    return {
      action: "crear",
      label,
      message: [
        `${items.length} ${items.length === 1 ? "producto" : "productos"}`,
        formatCOP(total),
        sellerName,
        prepared.discount.label,
        ...notes,
      ]
        .filter(Boolean)
        .join(" · "),
    };
  },
};
