import Link from "next/link";
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { requireUserPage, SALES_ROLES } from "@/server/guards";
import { listQuotes } from "@/server/services/quotes";
import { quoteListQuerySchema } from "@/server/validators/quotes";
import { BulkCell, BulkHeaderCell, BulkTable } from "@/components/bulk/bulk-table";
import { PURGE_WARNING } from "@/lib/bulk";
import { quoteBulkActions } from "@/components/bulk/actions";
import { PageHeader } from "@/components/layout/page-header";
import { ImportLink } from "@/components/import/import-link";
import { Pagination } from "@/components/ui/pagination";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input, Select } from "@/components/ui/field";
import { formatCOP, formatDate } from "@/lib/format";
import { flattenSearchParams, type RawSearchParams } from "@/lib/search-params";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, toOptions } from "@/lib/labels";
import { OrderStatus, QuoteStatus } from "@/generated/prisma/enums";

/** Sí / No de las columnas Entregado y Facturado. */
function YesNo({ value }: { value: boolean }) {
  return <Badge tone={value ? "success" : "neutral"}>{value ? "Sí" : "No"}</Badge>;
}

export const metadata: Metadata = { title: "Ventas" };

const statusOptions = toOptions(QUOTE_STATUS_LABEL);

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const user = await requireUserPage(SALES_ROLES);
  const params = await searchParams;
  const query = quoteListQuerySchema.parse(flattenSearchParams(params));

  const { items, total, page, totalPages } = await listQuotes(user, query);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ventas"
        description={`${total} ${total === 1 ? "venta" : "ventas"}`}
        actions={
          <>
            <ImportLink entity="ventas" user={user} label="Importar ventas nuevas" />
            <ImportLink entity="pedidos" user={user} label="Importar históricas" />
            <Link href="/cotizaciones/nuevo" className={buttonVariants()}>
              <Plus aria-hidden="true" />
              Nueva venta
            </Link>
          </>
        }
      />

      <Card>
        <form className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <div className="min-w-56 flex-1">
            <label htmlFor="search" className="text-xs font-medium text-muted-foreground">
              Buscar cliente
            </label>
            <Input
              id="search"
              name="search"
              type="search"
              defaultValue={query.search ?? ""}
              placeholder="Razón social o nombre comercial"
              className="mt-1"
            />
          </div>

          <div>
            <label htmlFor="status" className="text-xs font-medium text-muted-foreground">
              Estado
            </label>
            <Select id="status" name="status" defaultValue={query.status ?? ""} className="mt-1">
              <option value="">Todos</option>
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="day" className="text-xs font-medium text-muted-foreground">
              Fecha
            </label>
            <Input id="day" name="day" type="date" defaultValue={params.day ? String(params.day) : ""} className="mt-1" />
          </div>

          <Button type="submit" variant="secondary">
            Filtrar
          </Button>
        </form>

        {items.length === 0 ? (
          <EmptyState
            title="No hay ventas que coincidan"
            description="Ajusta los filtros o registra una venta nueva."
          />
        ) : (
          <BulkTable entity="cotizaciones" ids={items.map((quote) => quote.id)} actions={user.role === "ADMIN" ? quoteBulkActions : []} purgeAll={{ warning: PURGE_WARNING.cotizaciones }}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <BulkHeaderCell />
                  <th scope="col" className="px-4 py-2 font-medium">Venta</th>
                  <th scope="col" className="px-4 py-2 font-medium">Cliente</th>
                  <th scope="col" className="px-4 py-2 font-medium">Fecha</th>
                  <th scope="col" className="px-4 py-2 font-medium">Localidad</th>
                  <th scope="col" className="px-4 py-2 font-medium">Asesor</th>
                  <th scope="col" className="px-4 py-2 font-medium">Estado</th>
                  <th scope="col" className="px-4 py-2 font-medium">Entregado</th>
                  <th scope="col" className="px-4 py-2 font-medium">Facturado</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((quote) => (
                  <tr
                    key={quote.id}
                    className="border-b border-border last:border-0 hover:bg-muted"
                  >
                    <BulkCell id={quote.id} label={quote.code} />
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/cotizaciones/${quote.id}`}
                        className="tabular font-medium text-primary hover:underline"
                      >
                        {quote.code}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {quote._count.items}{" "}
                        {quote._count.items === 1 ? "producto" : "productos"}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 text-foreground">
                      {quote.client.tradeName ?? quote.client.businessName}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {formatDate(quote.quoteDate)}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {quote.address?.locality ?? "—"}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {quote.seller?.name ?? quote.legacySeller ?? "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={QUOTE_STATUS_TONE[quote.status]}>
                        {QUOTE_STATUS_LABEL[quote.status]}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      <YesNo value={quote.order?.status === OrderStatus.ENTREGADO} />
                    </td>
                    <td className="px-4 py-2.5">
                      <YesNo value={quote.status === QuoteStatus.FACTURADO} />
                    </td>
                    <td className="tabular px-4 py-2.5 text-right font-medium text-foreground">
                      {formatCOP(quote.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </BulkTable>
        )}

        <Pagination pathname="/cotizaciones" params={params} page={page} totalPages={totalPages} total={total} />
      </Card>
    </div>
  );
}
