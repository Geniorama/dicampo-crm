import { z } from "zod";
import {
  BillingMode,
  ClientStatus,
  ClientType,
  PaymentTerms,
  ProductCategory,
  QuoteStatus,
  UserRole,
} from "@/generated/prisma/enums";
import { isAssignableRole } from "@/lib/agent";
import { MAX_BULK_IDS } from "@/lib/bulk";

/**
 * Acciones masivas de administración. Cada petición lleva los registros
 * elegidos y una sola acción: así el informe por fila no es ambiguo.
 */

const ids = z
  .array(z.string().min(1).max(64))
  .min(1, "Selecciona al menos un registro.")
  .max(MAX_BULK_IDS, `Máximo ${MAX_BULK_IDS} registros por petición.`)
  .transform((value) => [...new Set(value)]);

const id = z.string().min(1, "Elige una opción.").max(64);
const reason = z.string().trim().min(3, "Escribe el motivo.").max(500);
const yesNo = z.enum(["si", "no"]);
const accounting = z.enum([QuoteStatus.PENDIENTE_FACTURAR, QuoteStatus.FACTURADO]);

/** Eliminar definitivamente exige escribir la palabra, también por API. */
export const confirmPurge = z.literal("ELIMINAR", {
  message: 'Escribe ELIMINAR para confirmar.',
});
const action = <A extends string, S extends z.ZodRawShape>(name: A, shape: S) =>
  z.object({ ids, action: z.literal(name), ...shape });

const purge = () => action("eliminar", { confirm: confirmPurge });

export const bulkSchemas = {
  clientes: z.discriminatedUnion("action", [
    action("responsable", { ownerId: id }),
    action("estado", { status: z.enum(ClientStatus) }),
    action("tipo", { type: z.enum(ClientType) }),
    action("listaPrecios", { priceListId: id }),
    action("facturacion", { billingMode: z.enum(BillingMode) }),
    action("plazo", { paymentTerms: z.enum(PaymentTerms) }),
    action("borrar", {}),
    purge(),
  ]),
  cotizaciones: z.discriminatedUnion("action", [
    action("estado", { status: accounting }),
    action("borrar", { reason }),
    purge(),
  ]),
  pedidos: z.discriminatedUnion("action", [
    action("vendedor", { sellerId: id }),
    action("estado", { status: accounting }),
    action("alistar", {}),
    action("borrar", { reason }),
    purge(),
  ]),
  productos: z.discriminatedUnion("action", [
    action("activo", { active: yesNo }),
    action("categoria", { category: z.enum(ProductCategory) }),
    // Lista cerrada: escribir "19" en vez de "0.19" multiplicaría el impuesto.
    action("iva", { taxRate: z.enum(["0", "0.05", "0.19"]) }),
    action("precios", {
      priceListId: id,
      percent: z.coerce
        .number()
        .min(-50, "No se puede bajar más de 50 %.")
        .max(100, "No se puede subir más de 100 %.")
        .refine((value) => value !== 0, "Indica un porcentaje distinto de cero."),
    }),
    action("borrar", {}),
    purge(),
  ]),
  lotes: z.discriminatedUnion("action", [
    action("bloquear", {}),
    action("desbloquear", {}),
    action("vencimiento", { expiryDate: z.coerce.date({ message: "Indica la fecha." }) }),
    action("borrar", {}),
  ]),
  rutas: z.discriminatedUnion("action", [
    action("repartidor", { driverId: id }),
    action("vehiculo", { vehicle: z.string().trim().min(1, "Indica el vehículo.").max(100) }),
    action("cancelar", {}),
    action("borrar", {}),
    purge(),
  ]),
  usuarios: z.discriminatedUnion("action", [
    action("rol", {
      role: z.enum(UserRole).refine(isAssignableRole, "Ese rol no se asigna a personas."),
    }),
    action("activo", { active: yesNo }),
    action("borrar", {}),
  ]),
};

export type BulkEntity = keyof typeof bulkSchemas;
export type BulkInput<E extends BulkEntity> = z.output<(typeof bulkSchemas)[E]>;

export function isBulkEntity(value: string): value is BulkEntity {
  return Object.hasOwn(bulkSchemas, value);
}

/** "Eliminar todo el módulo": la confirmación viaja también al servidor. */
export const purgeAllSchema = z.object({ confirm: confirmPurge });
