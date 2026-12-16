/** Contrato de las acciones masivas, compartido por la API y la interfaz. */

/** Registros por petición: la interfaz parte las selecciones mayores. */
export const MAX_BULK_IDS = 50;
export const BULK_BATCH_SIZE = 20;

export type BulkOutcome = "actualizado" | "borrado" | "desactivado" | "anulado" | "error";

export type BulkRowResult = {
  id: string;
  label: string;
  outcome: BulkOutcome;
  message?: string;
};

export type BulkField = {
  name: string;
  label: string;
  type: "select" | "number" | "date" | "text";
  options?: { value: string; label: string }[];
};

/** Descripción serializable de una acción: la arma la página en el servidor. */
export type BulkActionDef = {
  action: string;
  label: string;
  fields?: BulkField[];
  /** Advertencia que se muestra antes de aplicar. */
  warning?: string;
  destructive?: boolean;
  /** Palabra que hay que escribir para confirmar; viaja como `confirm`. */
  confirmWord?: string;
  /** Registros por petición, si la acción es más pesada que el resto. */
  batchSize?: number;
};

export const PURGE_WORD = "ELIMINAR";
/** Eliminar un pedido revierte su kardex: lotes más pequeños. */
export const PURGE_BATCH_SIZE = 5;

/** "Eliminar definitivamente", igual en todas las tablas que lo ofrecen. */
export function purgeAction(warning: string): BulkActionDef {
  return {
    action: "eliminar",
    label: "Eliminar definitivamente",
    destructive: true,
    confirmWord: PURGE_WORD,
    batchSize: PURGE_BATCH_SIZE,
    warning,
  };
}

/** Advertencias de eliminar definitivamente (fila elegida o módulo entero). */
export const PURGE_WARNING = {
  clientes:
    "Se eliminan con TODAS sus ventas, pedidos, pagos, contactos, sedes, oportunidades y actividades. El inventario de sus pedidos vuelve a los lotes. No se puede deshacer.",
  cotizaciones:
    "Se eliminan con su pedido, pagos y evidencias de entrega; el inventario vuelve a los lotes. Salen de cartera, metas y reportes. No se puede deshacer.",
  pedidos:
    "Se eliminan con su venta, pagos y evidencias de entrega; el inventario vuelve a los lotes. Salen de cartera, metas y reportes. No se puede deshacer.",
  productos:
    "Se eliminan con sus lotes, kardex, tandas de producción y precios. Los que tienen ventas no se eliminan: borra primero esas ventas. No se puede deshacer.",
  rutas:
    "Se eliminan; sus pedidos quedan sin ruta (los no entregados vuelven a preparación). No se borra ningún pedido. No se puede deshacer.",
} as const;

export function toBatches<T>(items: T[], size: number = BULK_BATCH_SIZE): T[][] {
  const batches: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size));
  }
  return batches;
}

/** Precio tras un ajuste porcentual, en pesos sin centavos. */
export function adjustPrice(price: number, percent: number): number {
  return Math.round(price * (1 + percent / 100));
}
