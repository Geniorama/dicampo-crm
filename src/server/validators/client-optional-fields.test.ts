import { describe, expect, it } from "vitest";
import { clientCreateSchema } from "./clients";
import { newClientSchema } from "./quotes";

describe("NIT y correo opcionales", () => {
  it("el formulario puede enviar los campos vacíos, incluso en un cliente activo", () => {
    const result = clientCreateSchema.parse({
      businessName: "Frutería sin NIT",
      status: "ACTIVO",
      nit: "",
      nitDv: "",
      email: "",
    });
    expect([result.nit, result.nitDv, result.email]).toEqual([undefined, undefined, undefined]);
  });

  it("un cliente nuevo se puede cotizar sin NIT ni correo", () => {
    const base = {
      businessName: "Frutería sin NIT",
      phone: "3000000000",
      type: "FRUTERIA",
      priceListId: "cmvl3wqja000ul4vxlljovzyw",
      billingMode: "REMISION",
      addresses: [{ locality: "Suba", address: "Calle 1 # 2-3", contactName: "Ana", whatsapp: "3000000000" }],
    };
    expect(newClientSchema.parse(base).nit).toBeUndefined();
    expect(newClientSchema.parse({ ...base, nit: "", email: "" }).nit).toBeUndefined();
  });

  it("si se escriben, siguen validándose", () => {
    const base = { businessName: "Frutería" };
    expect(clientCreateSchema.safeParse({ ...base, nit: "12" }).success).toBe(false);
    expect(clientCreateSchema.safeParse({ ...base, nit: "abc" }).success).toBe(false);
    expect(clientCreateSchema.safeParse({ ...base, email: "no-es-correo" }).success).toBe(false);
    expect(clientCreateSchema.parse({ ...base, nit: "900.123.456" }).nit).toBe("900123456");
  });
});
