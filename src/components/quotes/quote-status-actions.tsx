"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiClientError } from "@/lib/api-client";
import { QUOTE_STATUS_LABEL } from "@/lib/labels";
import { nextQuoteStatuses } from "@/lib/quote-rules";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/field";
import type { QuoteStatus } from "@/generated/prisma/enums";

/**
 * Cambio de estado contable de la cotización. Solo lo ve un administrador y
 * las transiciones salen de la misma tabla que usa el servidor. Anular exige
 * motivo, cancela el pedido y devuelve el inventario.
 */
export function QuoteStatusActions({
  quoteId,
  status,
  delivered = false,
}: {
  quoteId: string;
  status: QuoteStatus;
  /** El pedido ya se entregó: anular es anular la factura y la pulpa vuelve. */
  delivered?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [isVoiding, setIsVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [condition, setCondition] = useState<"VENDIBLE" | "DANADA">("VENDIBLE");

  const transitions = nextQuoteStatuses(status);
  if (transitions.length === 0) return null;

  async function changeStatus(next: QuoteStatus, voidReason?: string) {
    setError(null);
    setBusy(true);
    try {
      await api.post(`/api/cotizaciones/${quoteId}/estado`, {
        status: next,
        reason: voidReason,
        ...(next === "ANULADO" && delivered ? { returnCondition: condition } : {}),
      });
      setIsVoiding(false);
      setReason("");
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof ApiClientError
          ? caught.message
          : "No se pudo cambiar el estado de la cotización.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {transitions
          .filter((next) => next !== "ANULADO")
          .map((next) => (
            <Button key={next} size="sm" disabled={busy} onClick={() => changeStatus(next)}>
              Pasar a {QUOTE_STATUS_LABEL[next].toLowerCase()}
            </Button>
          ))}

        {transitions.includes("ANULADO") && (
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => setIsVoiding(true)}>
            Anular
          </Button>
        )}
      </div>

      {isVoiding && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">
            {delivered
              ? "Anula la factura: el pedido sale de cartera, metas y reportes, y la pulpa vuelve a bodega. Si ya tiene pagos no se puede; usa cambio o reprogramación en el pedido."
              : "Anular cancela el pedido y devuelve el inventario reservado."}
          </p>
          {delivered && (
            <label className="block text-xs font-medium text-muted-foreground">
              ¿Cómo vuelve la pulpa?
              <Select
                value={condition}
                onChange={(event) => setCondition(event.target.value as "VENDIBLE" | "DANADA")}
                className="mt-1"
              >
                <option value="VENDIBLE">Vendible: reingresa a su lote</option>
                <option value="DANADA">Dañada: solo queda registrada</option>
              </Select>
            </label>
          )}
          <Field id="voidReason" label="Motivo de la anulación" required>
            {(props) => (
              <Textarea
                {...props}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Error de digitación, el cliente canceló…"
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy || reason.trim() === ""}
              onClick={() => changeStatus("ANULADO", reason)}
            >
              Confirmar anulación
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setIsVoiding(false)}>
              Volver
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-md bg-destructive-subtle px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
