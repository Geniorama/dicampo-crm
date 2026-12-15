import { redirect } from "next/navigation";

/**
 * Los pedidos solo nacen de una venta (R·P-38): esta dirección vieja lleva al
 * formulario de venta, que crea el pedido con su reserva FEFO.
 */
export default function NewOrderPage() {
  redirect("/cotizaciones/nuevo");
}
