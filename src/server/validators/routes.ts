import { z } from "zod";
import { DeliveryFailReason, RouteStatus } from "@/generated/prisma/enums";
import { paymentCreateSchema } from "./payments";

/** Validación de rutas de reparto y evidencias de entrega. */

const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? undefined : value))
    .optional();

const routeBaseSchema = z.object({
  name: z.string().trim().min(3, "Ponle un nombre a la ruta").max(100),
  date: z.coerce.date(),
  zoneId: z.string().cuid().optional(),
  driverId: z.string().cuid().optional(),
  vehicle: optionalText(80),
  notes: optionalText(1000),
});

export const routeCreateSchema = routeBaseSchema.extend({
  /** Repetirla cada semana el mismo día de la semana que `date`. */
  repeatWeekly: z.boolean().optional(),
});

export type RouteFormValues = z.input<typeof routeCreateSchema>;
export type RouteCreateInput = z.output<typeof routeCreateSchema>;

/** Pausar o reanudar una ruta recurrente, o cambiar lo que heredan sus próximas rutas. */
export const routeScheduleUpdateSchema = z
  .object({
    name: routeBaseSchema.shape.name,
    zoneId: z.string().cuid().nullable(),
    driverId: z.string().cuid().nullable(),
    vehicle: optionalText(80).nullable(),
    notes: optionalText(1000).nullable(),
    active: z.boolean(),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "No se envió ningún campo para actualizar.",
  });

export type RouteScheduleUpdateInput = z.infer<typeof routeScheduleUpdateSchema>;

export const routeUpdateSchema = routeBaseSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "No se envió ningún campo para actualizar.",
  });

export type RouteUpdateInput = z.infer<typeof routeUpdateSchema>;

export const routeStatusSchema = z.object({
  status: z.enum(RouteStatus),
  reason: optionalText(500),
});

export type RouteStatusInput = z.infer<typeof routeStatusSchema>;

/**
 * Asignación de pedidos a la ruta.
 *
 * Se envía la lista completa en el orden de visita, no altas y bajas sueltas:
 * planear una ruta es decidir el recorrido entero, y mandarlo de una vez evita
 * quedarse con secuencias a medio renumerar.
 */
export const routeOrdersSchema = z.object({
  orderIds: z.array(z.string().cuid()),
});

export type RouteOrdersInput = z.infer<typeof routeOrdersSchema>;

/** Pestañas de /rutas: vigentes (hoy en adelante o en curso), vencidas y todas. */
export const ROUTE_LIST_VIEWS = ["vigentes", "vencidas", "todas"] as const;

export const routeListQuerySchema = z.object({
  view: z.enum(ROUTE_LIST_VIEWS).catch("vigentes").default("vigentes"),
  status: z.enum(RouteStatus).optional(),
  zoneId: z.string().cuid().optional(),
  driverId: z.string().cuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type RouteListQuery = z.infer<typeof routeListQuerySchema>;

/**
 * Evidencia de entrega.
 *
 * No acepta `photoKey`: nada puede producirlo todavía, y una API que recibe
 * un campo que nunca se llena solo confunde a quien la lea. Se añadirá junto
 * con la subida de la foto.
 */
export const deliveryProofSchema = z.object({
  receivedBy: z.string().trim().min(3, "¿Quién recibió?").max(120),
  receivedDoc: optionalText(30),
  /** Observaciones de la entrega, texto libre. */
  notes: optionalText(1000),
  /** Cobro hecho en la puerta; opcional porque hay clientes a crédito. */
  payment: paymentCreateSchema.optional(),
});

export type DeliveryProofFormValues = z.input<typeof deliveryProofSchema>;
export type DeliveryProofInput = z.output<typeof deliveryProofSchema>;

/** Visita de entrega que no se completó: el motivo es obligatorio. */
export const deliveryFailureSchema = z.object({
  reason: z.enum(DeliveryFailReason),
  notes: optionalText(1000),
});

export type DeliveryFailureInput = z.output<typeof deliveryFailureSchema>;

// ── Despacho del día ─────────────────────────────────────────

/** Día de reparto como fecha de calendario ("AAAA-MM-DD"). */
export const dispatchDayQuerySchema = z.object({
  fecha: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha debe ser AAAA-MM-DD")
    .optional(),
});

export type DispatchDayQuery = z.infer<typeof dispatchDayQuerySchema>;

const nullableNote = z
  .string()
  .trim()
  .max(500)
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

/** Observaciones para el repartidor; `null` o vacío las borra. */
export const dispatchNotesSchema = z
  .object({ collectionNote: nullableNote, giftNote: nullableNote, dispatchNote: nullableNote })
  .refine(
    (data) =>
      data.collectionNote !== undefined || data.giftNote !== undefined || data.dispatchNote !== undefined,
    {
      message: "No se envió ninguna observación.",
    },
  );

export type DispatchNotesInput = z.infer<typeof dispatchNotesSchema>;
