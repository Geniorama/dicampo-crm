import { describe, expect, it } from "vitest";
import { bulkSchemas } from "@/server/validators/bulk";
import { adjustPrice, MAX_BULK_IDS, toBatches } from "./bulk";

describe("acciones masivas", () => {
  it("parte la selección en lotes sin perder filas", () => {
    const ids = Array.from({ length: 45 }, (_, index) => String(index));
    const batches = toBatches(ids, 20);
    expect(batches.map((batch) => batch.length)).toEqual([20, 20, 5]);
    expect(batches.flat()).toEqual(ids);
  });

  it("ajusta precios en pesos sin centavos", () => {
    expect(adjustPrice(15952, 5)).toBe(16750);
    expect(adjustPrice(10000, -10)).toBe(9000);
  });

  it("quita ids repetidos y limita el tamaño de la petición", () => {
    expect(bulkSchemas.clientes.parse({ ids: ["a", "a"], action: "borrar" }).ids).toEqual(["a"]);
    const many = Array.from({ length: MAX_BULK_IDS + 1 }, (_, index) => String(index));
    expect(bulkSchemas.clientes.safeParse({ ids: many, action: "borrar" }).success).toBe(false);
    expect(bulkSchemas.clientes.safeParse({ ids: [], action: "borrar" }).success).toBe(false);
  });

  it("exige motivo para anular y rechaza valores fuera de lista", () => {
    expect(bulkSchemas.pedidos.safeParse({ ids: ["a"], action: "borrar" }).success).toBe(false);
    expect(bulkSchemas.productos.safeParse({ ids: ["a"], action: "iva", taxRate: "19" }).success).toBe(false);
    expect(bulkSchemas.usuarios.safeParse({ ids: ["a"], action: "rol", role: "AGENTE_IA" }).success).toBe(false);
  });
});
