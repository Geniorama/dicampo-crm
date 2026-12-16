"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { api, ApiClientError } from "@/lib/api-client";
import {
  PURGE_BATCH_SIZE,
  PURGE_WORD,
  toBatches,
  type BulkActionDef,
  type BulkRowResult,
} from "@/lib/bulk";

type Selection = {
  enabled: boolean;
  selected: ReadonlySet<string>;
  ids: string[];
  toggle: (ids: string[], on: boolean) => void;
  disabled: boolean;
};

const SelectionContext = createContext<Selection | null>(null);

function useSelection() {
  const context = useContext(SelectionContext);
  if (!context) throw new Error("Las casillas van dentro de <BulkTable>.");
  return context;
}

const OUTCOME_LABEL: Record<BulkRowResult["outcome"], string> = {
  actualizado: "actualizados",
  borrado: "borrados",
  desactivado: "desactivados o bloqueados",
  anulado: "anulados o cancelados",
  error: "con error",
};

/**
 * Selección de filas y barra de acciones masivas. La tabla la sigue pintando
 * el servidor; esto solo la envuelve y aporta las casillas.
 */
export function BulkTable({
  entity,
  ids,
  actions,
  purgeAll,
  children,
}: {
  entity: string;
  /** Filas visibles: la selección nunca incluye algo que no se vea. */
  ids: string[];
  actions: BulkActionDef[];
  /** Ofrece "Eliminar todo el módulo" (solo ADMIN; el servidor lo vuelve a exigir). */
  purgeAll?: { warning: string };
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [actionKey, setActionKey] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<BulkRowResult[] | null>(null);
  const [typed, setTyped] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  /** Panel de "Eliminar todo": null cerrado; count = registros del módulo. */
  const [purgePanel, setPurgePanel] = useState<{ count: number } | null>(null);

  const selected = new Set(ids.filter((id) => picked.has(id)));
  const definition = actions.find((item) => item.action === actionKey);
  const missing = definition?.fields?.some((field) => !values[field.name]?.trim()) ?? false;

  const selection: Selection = {
    enabled: actions.length > 0,
    selected,
    ids,
    disabled: busy,
    toggle: (targets, on) => {
      setConfirming(false);
      setResults(null);
      setError(null);
      setPicked((current) => {
        const next = new Set(current);
        for (const id of targets) {
          if (on) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    },
  };

  function choose(key: string) {
    setActionKey(key);
    setValues({});
    setConfirming(false);
    setTyped("");
    setError(null);
  }

  /** Ejecuta una acción sobre ids, por lotes, juntando el informe. */
  async function runBatches(def: BulkActionDef, targets: string[], extra: Record<string, string>) {
    const done: BulkRowResult[] = [];
    const total = targets.length;
    setProgress({ done: 0, total });
    try {
      // Por lotes, para no rebasar el tiempo de una función del servidor.
      for (const batch of toBatches(targets, def.batchSize)) {
        done.push(
          ...(await api.post<BulkRowResult[]>(`/api/masivo/${entity}`, {
            ...extra,
            action: def.action,
            ids: batch,
          })),
        );
        setProgress({ done: done.length, total });
      }
      return { done, failed: null as string | null };
    } catch (cause) {
      return {
        done,
        failed:
          cause instanceof ApiClientError ? cause.message : "No se pudo completar la operación.",
      };
    } finally {
      setProgress(null);
    }
  }

  async function openPurgeAll() {
    setBusy(true);
    setError(null);
    setResults(null);
    setTyped("");
    try {
      const { count } = await api.get<{ count: number }>(`/api/masivo/${entity}/todo`);
      setPurgePanel({ count });
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : "No se pudo contar el módulo.");
    } finally {
      setBusy(false);
    }
  }

  async function applyPurgeAll() {
    setBusy(true);
    setError(null);
    let done: BulkRowResult[] = [];
    try {
      const { ids: all } = await api.post<{ ids: string[] }>(`/api/masivo/${entity}/todo`, {
        confirm: typed,
      });
      const outcome = await runBatches(
        {
          action: "eliminar",
          label: "Eliminar definitivamente",
          batchSize: PURGE_BATCH_SIZE,
        },
        all,
        { confirm: typed },
      );
      done = outcome.done;
      if (outcome.failed) setError(outcome.failed);
      setPurgePanel(null);
      setPicked(new Set());
      setTyped("");
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : "No se pudo eliminar el módulo.");
    } finally {
      setBusy(false);
      setResults(done.length > 0 ? done : null);
      if (done.length > 0) router.refresh();
    }
  }

  function setValue(name: string, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setConfirming(false);
  }

  async function apply() {
    if (!definition) return;
    setBusy(true);
    setError(null);
    const extra = definition.confirmWord ? { ...values, confirm: typed } : values;
    const { done, failed } = await runBatches(definition, [...selected], extra);
    if (failed) {
      setError(failed);
      setConfirming(false);
    } else {
      setPicked(new Set());
      choose("");
    }
    setBusy(false);
    setResults(done.length > 0 ? done : null);
    if (done.length > 0) router.refresh();
  }

  const wordOk = (word?: string) => !word || typed.trim() === word;

  const detail = results?.filter((row) => row.outcome === "error" || row.message) ?? [];
  const totals = (Object.keys(OUTCOME_LABEL) as BulkRowResult["outcome"][])
    .map((outcome) => ({
      outcome,
      count: results?.filter((row) => row.outcome === outcome).length ?? 0,
    }))
    .filter((total) => total.count > 0);

  return (
    <SelectionContext.Provider value={selection}>
      {purgeAll && selection.enabled && (
        <div className="border-b border-border px-4 py-2">
          {!purgePanel ? (
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" disabled={busy} onClick={openPurgeAll}>
                Eliminar todo el módulo
              </Button>
            </div>
          ) : (
            <div
              role="alertdialog"
              aria-label="Eliminar todo el módulo"
              className="flex flex-wrap items-center gap-3 rounded-md bg-destructive-subtle px-4 py-3 text-sm text-destructive"
            >
              <p className="min-w-56 flex-1">
                <strong>
                  Eliminar todo el módulo: {purgePanel.count}{" "}
                  {purgePanel.count === 1 ? "registro" : "registros"}, no solo los de esta página.
                </strong>{" "}
                {purgeAll.warning}
              </p>
              <ConfirmWordInput
                word={PURGE_WORD}
                value={typed}
                onChange={setTyped}
                disabled={busy}
              />
              <Button
                variant="destructive"
                disabled={busy || purgePanel.count === 0 || !wordOk(PURGE_WORD)}
                onClick={applyPurgeAll}
              >
                {busy ? <ProgressLabel progress={progress} /> : "Eliminar todo"}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setPurgePanel(null);
                  setTyped("");
                }}
              >
                Volver
              </Button>
            </div>
          )}
        </div>
      )}

      {selected.size > 0 && (
        <div
          role="region"
          aria-label="Acciones masivas"
          className="space-y-3 border-b border-border bg-muted px-4 py-3"
        >
          <div className="flex flex-wrap items-end gap-3">
            <p className="py-2 text-sm font-medium text-foreground">
              {selected.size} {selected.size === 1 ? "seleccionado" : "seleccionados"}
            </p>
            <label className="text-xs font-medium text-muted-foreground">
              Acción
              <Select
                value={actionKey}
                onChange={(event) => choose(event.target.value)}
                disabled={busy}
                className="mt-1"
              >
                <option value="">Elegir…</option>
                {actions.map((item) => (
                  <option key={item.action} value={item.action}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </label>
            {definition?.fields?.map((field) => (
              <label key={field.name} className="text-xs font-medium text-muted-foreground">
                {field.label}
                {field.type === "select" ? (
                  <Select
                    value={values[field.name] ?? ""}
                    onChange={(event) => setValue(field.name, event.target.value)}
                    disabled={busy}
                    className="mt-1"
                  >
                    <option value="">Elegir…</option>
                    {field.options?.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input
                    type={field.type}
                    step={field.type === "number" ? "any" : undefined}
                    value={values[field.name] ?? ""}
                    onChange={(event) => setValue(field.name, event.target.value)}
                    disabled={busy}
                    className="mt-1"
                  />
                )}
              </label>
            ))}
            {definition && !confirming && (
              <Button
                variant={definition.destructive ? "destructive" : "primary"}
                disabled={busy || missing}
                onClick={() => setConfirming(true)}
              >
                Revisar
              </Button>
            )}
            <Button variant="ghost" disabled={busy} onClick={() => selection.toggle(ids, false)}>
              Quitar selección
            </Button>
          </div>

          {definition && confirming && (
            <div className="flex flex-wrap items-center gap-3 rounded-md bg-warning-subtle px-4 py-3 text-sm text-warning">
              <p className="min-w-56 flex-1">
                {definition.label}: se aplicará a {selected.size}{" "}
                {selected.size === 1 ? "registro" : "registros"}. {definition.warning}
              </p>
              {definition.confirmWord && (
                <ConfirmWordInput
                  word={definition.confirmWord}
                  value={typed}
                  onChange={setTyped}
                  disabled={busy}
                />
              )}
              <Button
                variant={definition.destructive ? "destructive" : "primary"}
                disabled={busy || !wordOk(definition.confirmWord)}
                onClick={apply}
              >
                {busy ? <ProgressLabel progress={progress} /> : "Confirmar"}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
                Volver
              </Button>
            </div>
          )}
        </div>
      )}

      {(error || results) && (
        <div role="status" className="space-y-1 border-b border-border px-4 py-3 text-sm">
          {error && <p className="text-destructive">{error}</p>}
          {results && (
            <p className="font-medium text-foreground">
              Resultado:{" "}
              {totals.map((total) => `${total.count} ${OUTCOME_LABEL[total.outcome]}`).join(" · ")}
            </p>
          )}
          {detail.length > 0 && (
            <ul className="max-h-40 overflow-y-auto text-xs">
              {detail.map((row) => (
                <li
                  key={row.id}
                  className={row.outcome === "error" ? "text-destructive" : "text-muted-foreground"}
                >
                  {row.label}: {row.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {children}
    </SelectionContext.Provider>
  );
}

/** Casilla de texto donde se escribe la palabra que confirma. */
function ConfirmWordInput({
  word,
  value,
  onChange,
  disabled,
}: {
  word: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <label className="text-xs font-medium">
      Escribe {word} para confirmar
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        placeholder={word}
        className="mt-1 w-40"
      />
    </label>
  );
}

function ProgressLabel({ progress }: { progress: { done: number; total: number } | null }) {
  if (!progress || progress.total === 0) return <>Aplicando…</>;
  return (
    <>
      Aplicando {progress.done} de {progress.total}…
    </>
  );
}

/** Encabezado con "seleccionar todo" (todas las filas, o las de una tabla). */
export function BulkHeaderCell({ ids: subset }: { ids?: string[] }) {
  const { enabled, selected, ids: all, toggle, disabled } = useSelection();
  const ids = subset ?? all;
  const ref = useRef<HTMLInputElement>(null);
  const count = ids.filter((id) => selected.has(id)).length;

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = count > 0 && count < ids.length;
  }, [count, ids.length]);

  if (!enabled) return null;
  return (
    <th scope="col" className="w-10 px-4 py-2">
      <input
        ref={ref}
        type="checkbox"
        aria-label="Seleccionar todo"
        checked={ids.length > 0 && count === ids.length}
        disabled={disabled}
        onChange={(event) => toggle(ids, event.target.checked)}
        className="size-4 accent-primary align-middle"
      />
    </th>
  );
}

/** Celda con la casilla de una fila. Sin acciones disponibles no pinta nada. */
export function BulkCell({ id, label }: { id: string; label: string }) {
  const { enabled, selected, toggle, disabled } = useSelection();
  if (!enabled) return null;
  return (
    <td className="w-10 px-4 py-2.5">
      <input
        type="checkbox"
        aria-label={`Seleccionar ${label}`}
        checked={selected.has(id)}
        disabled={disabled}
        onChange={(event) => toggle([id], event.target.checked)}
        className="size-4 accent-primary align-middle"
      />
    </td>
  );
}
