import type { NextRequest } from "next/server";
import { NotFoundError } from "@/server/errors";
import { requireAdmin } from "@/server/guards";
import { ok, readJson, route } from "@/server/http";
import { countPurge, isPurgeEntity, preparePurgeAll } from "@/server/services/purge";
import { purgeAllSchema } from "@/server/validators/bulk";

/**
 * "Eliminar todo el módulo", solo ADMIN. GET cuenta los registros; POST, con
 * la palabra de confirmación, prepara el módulo y devuelve todos los ids. El
 * navegador los elimina después por lotes con POST /api/masivo/:entidad
 * (acción "eliminar"), para no rebasar el tiempo de una función.
 */

type Context = { params: Promise<{ entidad: string }> };

async function entity(context: Context) {
  const { entidad } = await context.params;
  if (!isPurgeEntity(entidad)) throw new NotFoundError("La tabla");
  return entidad;
}

export const GET = route(async (_request: NextRequest, context: Context) => {
  const user = await requireAdmin();
  return ok({ count: await countPurge(user, await entity(context)) });
});

export const POST = route(async (request: NextRequest, context: Context) => {
  const user = await requireAdmin();
  const entidad = await entity(context);
  purgeAllSchema.parse(await readJson(request));
  return ok({ ids: await preparePurgeAll(user, entidad) });
});
