import { describe, expect, it } from "vitest";
import { IMPORT_ENTITIES } from "./entities";
import { suggestMapping } from "./mapping";
import { COLUMN_PREFIX } from "./types";

// Encabezados del archivo de ventas que ya usa Dicampo (el mismo de las
// históricas): la carga de ventas nuevas debe reconocerlos sin tocarlos.
const HEADERS = [
  "Número de pedido",
  "Fecha del pedido",
  "Fecha de entrega",
  "NIT del cliente",
  "Cliente (razón social)",
  "Sede",
  "Vendedor",
  "Canal",
  "Condición de pago",
  "Entregado",
  "Facturado",
  "Pagado",
  "Medio de pago",
  "Notas",
  "SKU",
  "Sabor",
  "Presentación",
  "Cantidad",
  "Precio unitario",
  "Descuento del renglón",
];

describe("ventas nuevas: cotejo", () => {
  it("reconoce el archivo de ventas de Dicampo", () => {
    const mapping = suggestMapping(HEADERS, IMPORT_ENTITIES.ventas.fields);
    const column = (name: string) => `${COLUMN_PREFIX}${HEADERS.indexOf(name)}`;

    expect(mapping.externalRef).toBe(column("Número de pedido"));
    expect(mapping.requestedDeliveryDate).toBe(column("Fecha de entrega"));
    expect(mapping.clientNit).toBe(column("NIT del cliente"));
    expect(mapping.clientName).toBe(column("Cliente (razón social)"));
    expect(mapping.address).toBe(column("Sede"));
    expect(mapping.seller).toBe(column("Vendedor"));
    expect(mapping.delivered).toBe(column("Entregado"));
    expect(mapping.sku).toBe(column("SKU"));
    expect(mapping.quantity).toBe(column("Cantidad"));
    expect(mapping.unitPrice).toBe(column("Precio unitario"));
    expect(mapping.discountPercent).toBe(column("Descuento del renglón"));
  });
});
