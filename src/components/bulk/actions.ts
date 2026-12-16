import { isAssignableRole } from "@/lib/agent";
import { PURGE_WARNING, purgeAction, type BulkActionDef, type BulkField } from "@/lib/bulk";
import {
  BILLING_MODE_LABEL,
  CLIENT_STATUS_LABEL,
  CLIENT_TYPE_LABEL,
  PAYMENT_TERMS_LABEL,
  PRODUCT_CATEGORY_LABEL,
  QUOTE_STATUS_LABEL,
  USER_ROLE_LABEL,
  toOptions,
} from "@/lib/labels";
import { listSellerOptions } from "@/server/services/orders";
import { listPriceLists } from "@/server/services/pricing";
import { listUsers } from "@/server/services/users";
import { userListQuerySchema } from "@/server/validators/users";

/**
 * Acciones masivas que ofrece cada tabla. Se arman en el servidor porque las
 * opciones (asesores, listas, repartidores) salen de la base.
 */

const select = (name: string, label: string, options: BulkField["options"]): BulkField => ({
  name,
  label,
  type: "select",
  options,
});

const named = (rows: { id: string; name: string }[]) =>
  rows.map((row) => ({ value: row.id, label: row.name }));

const yesNo = [
  { value: "si", label: "Activo" },
  { value: "no", label: "Inactivo" },
];

const accounting = toOptions(QUOTE_STATUS_LABEL).filter((option) => option.value !== "ANULADO");

const reason: BulkField = { name: "reason", label: "Motivo", type: "text" };

export async function clientBulkActions(): Promise<BulkActionDef[]> {
  const [sellers, lists] = await Promise.all([listSellerOptions(), listPriceLists()]);
  return [
    {
      action: "responsable",
      label: "Cambiar responsable",
      fields: [select("ownerId", "Responsable", named(sellers))],
    },
    {
      action: "estado",
      label: "Cambiar estado",
      fields: [select("status", "Estado", toOptions(CLIENT_STATUS_LABEL))],
    },
    {
      action: "tipo",
      label: "Cambiar tipo",
      fields: [select("type", "Tipo", toOptions(CLIENT_TYPE_LABEL))],
    },
    {
      action: "listaPrecios",
      label: "Cambiar lista de precios",
      fields: [select("priceListId", "Lista", named(lists))],
    },
    {
      action: "facturacion",
      label: "Cambiar facturación",
      fields: [select("billingMode", "Documento", toOptions(BILLING_MODE_LABEL))],
    },
    {
      action: "plazo",
      label: "Cambiar plazo de pago",
      fields: [select("paymentTerms", "Plazo", toOptions(PAYMENT_TERMS_LABEL))],
    },
    {
      action: "borrar",
      label: "Borrar",
      destructive: true,
      warning:
        "Los que no tienen historia se eliminan con sus contactos y sedes; los demás quedan Inactivos.",
    },
    purgeAction(PURGE_WARNING.clientes),
  ];
}

export const quoteBulkActions: BulkActionDef[] = [
  {
    action: "estado",
    label: "Cambiar estado contable",
    fields: [select("status", "Estado", accounting)],
  },
  {
    action: "borrar",
    label: "Anular",
    destructive: true,
    fields: [reason],
    warning: "Anular cancela el pedido y devuelve el inventario. No se puede deshacer.",
  },
  purgeAction(PURGE_WARNING.cotizaciones),
];

export async function orderBulkActions(): Promise<BulkActionDef[]> {
  const sellers = await listSellerOptions();
  return [
    {
      action: "vendedor",
      label: "Cambiar vendedor",
      fields: [select("sellerId", "Vendedor", named(sellers))],
    },
    {
      action: "estado",
      label: "Cambiar estado contable",
      fields: [select("status", "Estado", accounting)],
    },
    { action: "alistar", label: "Marcar como alistados" },
    {
      action: "borrar",
      label: "Anular",
      destructive: true,
      fields: [reason],
      warning:
        "Cancela el pedido (y anula su cotización) y devuelve el inventario. No se puede deshacer.",
    },
    purgeAction(PURGE_WARNING.pedidos),
  ];
}

export async function productBulkActions(): Promise<BulkActionDef[]> {
  const lists = await listPriceLists();
  return [
    { action: "activo", label: "Activar o desactivar", fields: [select("active", "Estado", yesNo)] },
    {
      action: "categoria",
      label: "Cambiar categoría",
      fields: [select("category", "Categoría", toOptions(PRODUCT_CATEGORY_LABEL))],
    },
    {
      action: "iva",
      label: "Cambiar IVA",
      fields: [
        select("taxRate", "IVA", [
          { value: "0", label: "Excluido" },
          { value: "0.05", label: "5 %" },
          { value: "0.19", label: "19 %" },
        ]),
      ],
    },
    {
      action: "precios",
      label: "Ajustar precios en %",
      fields: [
        select("priceListId", "Lista", named(lists)),
        { name: "percent", label: "Porcentaje (-10 baja 10 %)", type: "number" },
      ],
      warning:
        "Cambia todos los precios de esos productos en la lista. Los pedidos ya creados no cambian.",
    },
    {
      action: "borrar",
      label: "Borrar",
      destructive: true,
      warning:
        "Los que no tienen ventas ni inventario se eliminan con sus precios; los demás quedan inactivos.",
    },
    purgeAction(PURGE_WARNING.productos),
  ];
}

export const lotBulkActions: BulkActionDef[] = [
  { action: "bloquear", label: "Bloquear" },
  { action: "desbloquear", label: "Desbloquear" },
  {
    action: "vencimiento",
    label: "Cambiar vencimiento",
    fields: [{ name: "expiryDate", label: "Vence", type: "date" }],
  },
  {
    action: "borrar",
    label: "Borrar",
    destructive: true,
    warning:
      "Los lotes sin movimientos se eliminan junto con su saldo; los demás quedan Bloqueados.",
  },
];

export async function routeBulkActions(): Promise<BulkActionDef[]> {
  const users = await listUsers(userListQuerySchema.parse({}));
  const drivers = users.filter((user) => user.role === "DESPACHO");
  return [
    {
      action: "repartidor",
      label: "Cambiar repartidor",
      fields: [select("driverId", "Repartidor", named(drivers))],
    },
    {
      action: "vehiculo",
      label: "Cambiar vehículo",
      fields: [{ name: "vehicle", label: "Vehículo", type: "text" }],
    },
    {
      action: "cancelar",
      label: "Cancelar",
      destructive: true,
      warning: "Sus pedidos vuelven a preparación.",
    },
    {
      action: "borrar",
      label: "Borrar",
      destructive: true,
      warning: "Las rutas sin pedidos ni intentos de entrega se eliminan (también las recurrentes ya vencidas o pausadas); las demás quedan canceladas.",
    },
    purgeAction(PURGE_WARNING.rutas),
  ];
}

export const userBulkActions: BulkActionDef[] = [
  {
    action: "rol",
    label: "Cambiar rol",
    fields: [
      select(
        "role",
        "Rol",
        toOptions(USER_ROLE_LABEL).filter((option) => isAssignableRole(option.value as never)),
      ),
    ],
  },
  { action: "activo", label: "Activar o desactivar", fields: [select("active", "Estado", yesNo)] },
  {
    action: "borrar",
    label: "Borrar",
    destructive: true,
    warning: "Las cuentas sin registros se eliminan; las demás quedan inactivas.",
  },
];
