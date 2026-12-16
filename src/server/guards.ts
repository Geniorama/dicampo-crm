import { cache } from "react";
import { redirect } from "next/navigation";
import { prisma } from "./db";
import { auth } from "./auth";
import { ForbiddenError, UnauthorizedError } from "./errors";
import { UserRole } from "@/generated/prisma/enums";
import { homePathForRole } from "@/lib/role-home";

/**
 * Autorización de la aplicación.
 *
 * El MVP no usa RLS de Supabase: Prisma conecta con un rol privilegiado y los
 * permisos se aplican aquí. Por eso **todo** route handler y toda página del
 * área privada debe empezar llamando a `requireUser`.
 */

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
};

/**
 * Devuelve el usuario de la sesión, o `null` si no hay sesión.
 *
 * El rol y el estado se leen de la base, no del JWT: el token guarda el rol
 * con que se inició sesión, así que a quien se le subía el rol a ADMIN
 * seguía bloqueado (y a quien se desactivaba seguía entrando) hasta volver a
 * iniciar sesión. `cache` hace una sola consulta por petición.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  if (!session?.user?.id) return null;

  const current = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { name: true, email: true, role: true, active: true },
  });
  if (!current?.active) return null;

  return {
    id: session.user.id,
    name: current.name,
    email: current.email,
    role: current.role,
  };
});

/**
 * Exige sesión iniciada y, opcionalmente, uno de los roles indicados.
 * ADMIN siempre pasa: es el rol con acceso total.
 */
export async function requireUser(
  allowedRoles?: readonly UserRole[],
): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();

  if (allowedRoles && allowedRoles.length > 0) {
    const permitted =
      user.role === UserRole.ADMIN || allowedRoles.includes(user.role);
    if (!permitted) throw new ForbiddenError();
  }

  return user;
}

/**
 * Las rutas `/api/agente/*` no usan sesión: exigen la API key de n8n.
 * Ver `agent-auth.ts`.
 */
export { requireAgent } from "./agent-auth";

export function isAdmin(user: SessionUser): boolean {
  return user.role === UserRole.ADMIN;
}

/**
 * Variante de `requireUser` para **páginas**.
 *
 * En un route handler, lanzar `ForbiddenError` produce un 403 con cuerpo JSON,
 * que es lo correcto. En un Server Component, en cambio, la excepción llega al
 * límite de error y la respuesta sale con estado 500: un rechazo de permisos
 * acabaría contabilizado como un fallo del servidor. Aquí se redirige, que
 * además es mejor experiencia — la persona vuelve a donde sí puede estar.
 */
export async function requireUserPage(
  allowedRoles?: readonly UserRole[],
): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (allowedRoles && allowedRoles.length > 0) {
    const permitted =
      user.role === UserRole.ADMIN || allowedRoles.includes(user.role);
    if (!permitted) redirect(homePathForRole(user.role));
  }

  return user;
}

/** Igual que `requireUserPage`, pero exigiendo rol ADMIN. */
export async function requireAdminPage(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== UserRole.ADMIN) redirect(homePathForRole(user.role));

  return user;
}

/**
 * Exige rol ADMIN. Existe como función propia porque `requireUser([])` NO
 * restringe: una lista de roles vacía significa "cualquier usuario con sesión".
 */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  if (user.role !== UserRole.ADMIN) throw new ForbiddenError();

  return user;
}

/**
 * Un VENDEDOR solo ve la cartera que tiene asignada; los demás roles ven todo.
 * Devuelve el filtro de Prisma correspondiente, para componerlo en las
 * consultas de clientes, oportunidades y pedidos.
 */
export function scopeToOwnPortfolio(
  user: SessionUser,
): { ownerId: string } | Record<string, never> {
  return user.role === UserRole.VENDEDOR ? { ownerId: user.id } : {};
}

/**
 * Clientes a los que un VENDEDOR le puede vender: los de su cartera y aquellos
 * donde un ADMIN lo nombró vendedor delegado (`Client.salesDelegates`).
 * Para filtrar `Client`.
 */
export function scopeToSellableClients(
  user: SessionUser,
): { OR: [{ ownerId: string }, { salesDelegates: { some: { id: string } } }] } | Record<string, never> {
  return user.role === UserRole.VENDEDOR
    ? { OR: [{ ownerId: user.id }, { salesDelegates: { some: { id: user.id } } }] }
    : {};
}

/**
 * Ventas (cotizaciones o pedidos) que ve un VENDEDOR: las suyas y las de los
 * clientes donde es delegado, que quedan a nombre del responsable.
 */
export function scopeToOwnSales(
  user: SessionUser,
):
  | { OR: [{ sellerId: string }, { client: { salesDelegates: { some: { id: string } } } }] }
  | Record<string, never> {
  return user.role === UserRole.VENDEDOR
    ? {
        OR: [
          { sellerId: user.id },
          { client: { salesDelegates: { some: { id: user.id } } } },
        ],
      }
    : {};
}

/**
 * ¿Puede este usuario ver una venta? Un VENDEDOR, si es suya o si es
 * delegado del cliente. Los demás roles con acceso al módulo, siempre.
 */
export async function canSeeSale(
  user: SessionUser,
  sale: { sellerId: string | null; clientId: string },
): Promise<boolean> {
  if (user.role !== UserRole.VENDEDOR || sale.sellerId === user.id) return true;
  const delegated = await prisma.client.count({
    where: { id: sale.clientId, salesDelegates: { some: { id: user.id } } },
  });
  return delegated > 0;
}

/** Roles que pueden operar inventario. */
export const INVENTORY_ROLES = [UserRole.BODEGA] as const;

/** Roles que registran compras de fruta y ven sus costos. */
export const PURCHASING_ROLES = [UserRole.COMPRAS] as const;

/** Roles que pueden planear y ejecutar despachos. */
export const DISPATCH_ROLES = [UserRole.DESPACHO, UserRole.BODEGA] as const;

/** Pedidos: ventas los consulta y producción los alista. */
export const ORDER_ROLES = [UserRole.VENDEDOR, UserRole.BODEGA] as const;

/** Existencias: ventas consulta, producción opera. */
export const STOCK_VIEW_ROLES = [UserRole.VENDEDOR, UserRole.BODEGA] as const;

/** Planeación de rutas (pantallas /rutas): producción y administración. */
export const ROUTE_PLANNING_ROLES = [UserRole.BODEGA] as const;

/** Mi ruta: el domiciliario con sus rutas asignadas. */
export const DRIVER_ROLES = [UserRole.DESPACHO] as const;

/** Roles que pueden gestionar clientes y pedidos. */
export const SALES_ROLES = [UserRole.VENDEDOR] as const;
