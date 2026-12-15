import type { NextRequest } from "next/server";
import { INVENTORY_ROLES, requireUser } from "@/server/guards";
import { ok, readJson, route } from "@/server/http";
import { registerOrderExchange } from "@/server/services/inventory";
import { orderExchangeSchema } from "@/server/validators/inventory";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/pedidos/:id/cambio — cambio o reprogramación de un pedido
 * entregado. Mueve inventario; no toca la factura ni la cartera.
 */
export const POST = route(async (request: NextRequest, context: Context) => {
  const user = await requireUser(INVENTORY_ROLES);
  const { id } = await context.params;
  const input = orderExchangeSchema.parse(await readJson(request));

  return ok(await registerOrderExchange(user, id, input), 201);
});
