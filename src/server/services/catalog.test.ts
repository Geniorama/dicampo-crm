import { describe, expect, it } from "vitest";
import { Presentation } from "@/generated/prisma/enums";
import { buildSku } from "./catalog";

describe("buildSku", () => {
  it("genera el SKU de un sabor simple", () => {
    expect(buildSku("Mango", Presentation.KILO)).toBe("MANGO-K");
    expect(buildSku("Mango", Presentation.LIBRA)).toBe("MANGO-B500");
  });

  it("elimina las tildes", () => {
    expect(buildSku("Maracuyá", Presentation.KILO)).toBe("MARACUYA-K");
    expect(buildSku("Guanábana", Presentation.KILO)).toBe("GUANABANA-K");
  });

  it("junta las palabras sin recortar", () => {
    expect(buildSku("Frutos Rojos", Presentation.KILO)).toBe("FRUTOSROJOS-K");
    expect(buildSku("Piña Colada", Presentation.KILO)).toBe("PINACOLADA-K");
  });
});
