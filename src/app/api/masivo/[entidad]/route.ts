import type { NextRequest } from "next/server";
import { NotFoundError } from "@/server/errors";
import { requireAdmin } from "@/server/guards";
import { ok, readJson, route } from "@/server/http";
import { runBulkAction } from "@/server/services/bulk";
import { bulkSchemas, isBulkEntity } from "@/server/validators/bulk";

type Context = { params: Promise<{ entidad: string }> };

export const POST = route(async (request: NextRequest, context: Context) => {
  const user = await requireAdmin();
  const { entidad } = await context.params;
  if (!isBulkEntity(entidad)) throw new NotFoundError("La tabla");

  const input = bulkSchemas[entidad].parse(await readJson(request));
  return ok(await runBulkAction(user, entidad, input));
});
