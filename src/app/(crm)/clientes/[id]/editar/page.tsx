import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUserPage, SALES_ROLES } from "@/server/guards";
import { getClient } from "@/server/services/clients";
import { listSellerOptions } from "@/server/services/orders";
import { NotFoundError } from "@/server/errors";
import { PageHeader } from "@/components/layout/page-header";
import { ClientForm } from "@/components/clients/client-form";

export const metadata: Metadata = { title: "Editar cliente" };

export default async function EditClientPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUserPage(SALES_ROLES);
  const { id } = await params;

  const client = await getClient(user, id).catch((error) => {
    if (error instanceof NotFoundError) notFound();
    throw error;
  });
  // Delegados: vendedores activos distintos del responsable. Solo ADMIN.
  const delegateOptions =
    user.role === "ADMIN"
      ? (await listSellerOptions())
          .filter((seller) => seller.role === "VENDEDOR" && seller.id !== client.ownerId)
          .map((seller) => ({ id: seller.id, name: seller.name }))
      : undefined;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title={`Editar ${client.tradeName ?? client.businessName}`} />
      <ClientForm
        canEditNegotiation={user.role === "ADMIN"}
        canEditBillingMode={user.role === "ADMIN"}
        canEditSuperDistributor={user.role === "ADMIN"}
        delegateOptions={delegateOptions}
        client={{
          id: client.id,
          businessName: client.businessName,
          tradeName: client.tradeName ?? undefined,
          nit: client.nit ?? undefined,
          nitDv: client.nitDv ?? undefined,
          type: client.type,
          status: client.status,
          email: client.email ?? undefined,
          phone: client.phone ?? undefined,
          paymentTerms: client.paymentTerms,
          billingMode: client.billingMode,
          isSuperDistributor: client.isSuperDistributor,
          salesDelegateIds: client.salesDelegates.map((seller) => seller.id),
          negotiation:
            client.negotiationFirstPct !== null && client.negotiationNextPct !== null
              ? `${client.negotiationFirstPct}-${client.negotiationNextPct}`
              : undefined,
          creditLimit: Number(client.creditLimit),
          notes: client.notes ?? undefined,
        }}
      />
    </div>
  );
}
