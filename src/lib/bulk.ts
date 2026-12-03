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
};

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
