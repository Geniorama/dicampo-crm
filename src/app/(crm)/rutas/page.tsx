import Link from "next/link";
import type { Metadata } from "next";
import { MapPinned, Plus, Repeat, Truck } from "lucide-react";
import { requireUserPage, isAdmin, ROUTE_PLANNING_ROLES, DISPATCH_ROLES } from "@/server/guards";
import { listRoutes } from "@/server/services/routes";
import { routeListQuerySchema } from "@/server/validators/routes";
import { BulkCell, BulkHeaderCell, BulkTable } from "@/components/bulk/bulk-table";
import { PURGE_WARNING } from "@/lib/bulk";
import { routeBulkActions } from "@/components/bulk/actions";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/field";
import { formatCalendarDate } from "@/lib/format";
import { flattenSearchParams, type RawSearchParams } from "@/lib/search-params";
import { ROUTE_STATUS_LABEL, ROUTE_STATUS_TONE, toOptions } from "@/lib/labels";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Rutas" };

const statusOptions = toOptions(ROUTE_STATUS_LABEL);

const VIEWS = [
  { key: "vigentes", label: "Vigentes" },
  { key: "vencidas", label: "Vencidas" },
  { key: "todas", label: "Todas" },
] as const;

export default async function RoutesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const user = await requireUserPage(ROUTE_PLANNING_ROLES);
  const canEdit = isAdmin(user) || DISPATCH_ROLES.includes(user.role as never);
  const query = routeListQuerySchema.parse(
    flattenSearchParams(await searchParams),
  );

  const routes = await listRoutes(query);

  const bulkActions = isAdmin(user) ? await routeBulkActions() : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Rutas de despacho"
        description={`${routes.length} ${routes.length === 1 ? "ruta" : "rutas"}`}
        actions={
          canEdit && (
            <>
              {isAdmin(user) && (
                <Link href="/rutas/zonas" className={buttonVariants({ variant: "secondary" })}>
                  <MapPinned aria-hidden="true" />
                  Zonas
                </Link>
              )}
              <Link href="/rutas/programadas" className={buttonVariants({ variant: "secondary" })}>
                <Repeat aria-hidden="true" />
                Recurrentes
              </Link>
              <Link href="/rutas/dia" className={buttonVariants({ variant: "secondary" })}>
                <Truck aria-hidden="true" />
                Despacho del día
              </Link>
              <Link href="/rutas/nueva" className={buttonVariants()}>
                <Plus aria-hidden="true" />
                Nueva ruta
              </Link>
            </>
          )
        }
      />

      <Card>
        <div role="tablist" aria-label="Rutas por fecha" className="flex flex-wrap gap-1 border-b border-border px-4">
          {VIEWS.map((view) => (
            <Link
              key={view.key}
              role="tab"
              aria-selected={view.key === query.view}
              href={view.key === "vigentes" ? "/rutas" : `/rutas?view=${view.key}`}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
                view.key === query.view
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {view.label}
            </Link>
          ))}
        </div>
        <form className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <input type="hidden" name="view" value={query.view} />
          <div>
            <label htmlFor="status" className="text-xs font-medium text-muted-foreground">
              Estado
            </label>
            <Select id="status" name="status" defaultValue={query.status ?? ""} className="mt-1">
              <option value="">Todas</option>
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit" variant="secondary">
            Filtrar
          </Button>
        </form>

        {routes.length === 0 ? (
          <EmptyState
            title="No hay rutas"
            description="Crea una ruta para agrupar los pedidos de un día de reparto."
          />
        ) : (
          <BulkTable entity="rutas" ids={routes.map((route) => route.id)} actions={bulkActions} purgeAll={{ warning: PURGE_WARNING.rutas }}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <BulkHeaderCell />
                  <th scope="col" className="px-4 py-2 font-medium">Ruta</th>
                  <th scope="col" className="px-4 py-2 font-medium">Fecha</th>
                  <th scope="col" className="px-4 py-2 font-medium">Zona</th>
                  <th scope="col" className="px-4 py-2 font-medium">Repartidor</th>
                  <th scope="col" className="px-4 py-2 font-medium">Estado</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Pedidos</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((route) => (
                  <tr
                    key={route.id}
                    className="border-b border-border last:border-0 hover:bg-muted"
                  >
                    <BulkCell id={route.id} label={route.name} />
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/rutas/${route.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {route.name}
                      </Link>
                      {route.scheduleId && (
                        <Repeat
                          aria-label="Ruta recurrente"
                          className="ml-1.5 inline size-3.5 text-muted-foreground"
                        />
                      )}
                      {route.vehicle && (
                        <p className="text-xs text-muted-foreground">
                          {route.vehicle}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {formatCalendarDate(route.date)}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {route.zone?.name ?? "Sin zona"}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {route.driver?.name ?? "Sin asignar"}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={ROUTE_STATUS_TONE[route.status]}>
                        {ROUTE_STATUS_LABEL[route.status]}
                      </Badge>
                    </td>
                    <td className="tabular px-4 py-2.5 text-right text-muted-foreground">
                      {route._count.orders}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </BulkTable>
        )}
      </Card>
    </div>
  );
}
