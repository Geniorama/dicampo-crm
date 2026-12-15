"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiClientError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/field";

type Line = { variantId: string; label: string; quantity: number };

const KINDS = [
  { value: "CAMBIO", label: "Cambio de producto" },
  { value: "REPROGRAMACION", label: "Reprogramación" },
  { value: "OTRO", label: "Otra devolución" },
] as const;

/**
 * Cambio o reprogramación de un pedido entregado: solo mueve inventario.
 * La factura, el total y la cartera no cambian (para eso está anular la venta).
 */
export function OrderExchangeForm({ orderId, lines }: { orderId: string; lines: Line[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<(typeof KINDS)[number]["value"]>("CAMBIO");
  const [reason, setReason] = useState("");
  const [values, setValues] = useState(() =>
    Object.fromEntries(
      lines.map((line) => [line.variantId, { returned: "", condition: "VENDIBLE", replaced: "" }]),
    ) as Record<string, { returned: string; condition: "VENDIBLE" | "DANADA"; replaced: string }>,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  function set(variantId: string, patch: Partial<(typeof values)[string]>) {
    setValues((current) => ({ ...current, [variantId]: { ...current[variantId], ...patch } }));
  }

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      await api.post(`/api/pedidos/${orderId}/cambio`, {
        kind,
        reason: reason || undefined,
        lines: lines
          .map((line) => ({
            variantId: line.variantId,
            returned: Number(values[line.variantId].returned.replace(",", ".")) || 0,
            condition: values[line.variantId].condition,
            replaced: Number(values[line.variantId].replaced.replace(",", ".")) || 0,
          }))
          .filter((line) => line.returned > 0 || line.replaced > 0),
      });
      setDone(true);
      setOpen(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "No se pudo registrar el cambio.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="space-y-2">
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
          Registrar cambio o reprogramación
        </Button>
        {done && <p className="text-xs text-success">Cambio registrado en el inventario.</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-md border border-border p-3 text-sm">
      <p className="text-xs text-muted-foreground">
        No cambia la factura ni la cartera. Lo devuelto vendible reingresa a bodega; lo dañado solo
        queda registrado. La reposición sale por FEFO.
      </p>
      <label className="block text-xs font-medium text-muted-foreground">
        Tipo
        <Select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)} className="mt-1">
          {KINDS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </label>

      <div className="space-y-2">
        {lines.map((line) => (
          <div key={line.variantId} className="rounded-md bg-muted p-2">
            <p className="text-xs font-medium text-foreground">
              {line.label} · pedido {line.quantity}
            </p>
            <div className="mt-1 grid grid-cols-3 gap-2">
              <Input
                aria-label={`Devuelve de ${line.label}`}
                placeholder="Devuelve"
                inputMode="decimal"
                value={values[line.variantId].returned}
                onChange={(event) => set(line.variantId, { returned: event.target.value })}
              />
              <Select
                aria-label={`Estado de lo devuelto de ${line.label}`}
                value={values[line.variantId].condition}
                onChange={(event) =>
                  set(line.variantId, { condition: event.target.value as "VENDIBLE" | "DANADA" })
                }
              >
                <option value="VENDIBLE">Vendible</option>
                <option value="DANADA">Dañada</option>
              </Select>
              <Input
                aria-label={`Repone de ${line.label}`}
                placeholder="Repone"
                inputMode="decimal"
                value={values[line.variantId].replaced}
                onChange={(event) => set(line.variantId, { replaced: event.target.value })}
              />
            </div>
          </div>
        ))}
      </div>

      <Textarea
        aria-label="Observaciones del cambio"
        placeholder="Observaciones (opcional)"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />

      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={submit}>
          {busy ? "Guardando…" : "Guardar cambio"}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>
          Volver
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-destructive-subtle px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
