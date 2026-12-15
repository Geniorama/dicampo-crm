import {
  CLIENT_STATUS_LABEL,
  CLIENT_TYPE_LABEL,
  DOC_TYPE_LABEL,
  OPPORTUNITY_STAGE_LABEL,
  ORDER_CHANNEL_LABEL,
  PAYMENT_METHOD_LABEL,
  PAYMENT_TERMS_LABEL,
  BILLING_MODE_LABEL,
  PRESENTATION_LABEL,
  PRODUCT_CATEGORY_LABEL,
  toOptions,
} from "@/lib/labels";
import { MAX_ROWS_PER_REQUEST, type ImportBatchConfig } from "./batches";
import type { ImportMode } from "./types";

/**
 * Catálogo de lo que se puede cargar de forma masiva.
 *
 * Es solo descripción — etiquetas, alias y ejemplos —, sin una sola consulta:
 * así lo puede leer tanto la pantalla de cotejo en el navegador como el motor
 * del servidor, y la lista de campos que ve la persona es exactamente la que
 * se va a importar.
 *
 * Los **alias** son el corazón del asunto: son los encabezados con los que la
 * misma cosa aparece en las hojas reales ("Razón social", "Cliente",
 * "Empresa"). Cuantos más haya, menos cotejo manual queda por hacer.
 */

export type ImportFieldOption = { value: string; label: string };

export type ImportField = {
  key: string;
  label: string;
  required?: boolean;
  hint?: string;
  /** Encabezados equivalentes reconocidos al cotejar. */
  aliases?: string[];
  /** Lista cerrada: además de una columna, permite fijar un valor único. */
  options?: ImportFieldOption[];
  /** Valor de muestra para la plantilla descargable. */
  example?: string;
  /** Agrupa los campos en la pantalla de cotejo. */
  group?: string;
};

export type ImportEntity = {
  key: ImportEntityKey;
  label: string;
  description: string;
  /** Módulo al que pertenece, para volver a él al terminar. */
  moduleHref: string;
  moduleLabel: string;
  /** Cómo se reconoce una fila que ya existe en la base. */
  identity: string;
  /** Modos admitidos; los lotes, por ejemplo, solo se crean. */
  modes: ImportMode[];
  fields: ImportField[];
  /** Advertencias que conviene leer antes de cargar. */
  notes?: string[];
  /**
   * Cargas pesadas: el navegador las envía por lotes y el servidor procesa
   * una unidad (varias filas con la misma llave) por resultado.
   */
  batch?: ImportBatchConfig;
};

export const IMPORT_ENTITY_KEYS = [
  "clientes",
  "contactos",
  "sedes",
  "productos",
  "precios",
  "lotes",
  "compras",
  "oportunidades",
  "pedidos",
  "ventas",
] as const;

export type ImportEntityKey = (typeof IMPORT_ENTITY_KEYS)[number];

export function isImportEntityKey(value: string): value is ImportEntityKey {
  return (IMPORT_ENTITY_KEYS as readonly string[]).includes(value);
}

/** Campos con los que se localiza al cliente dueño de la fila. */
const CLIENT_REFERENCE_FIELDS: ImportField[] = [
  {
    key: "clientNit",
    label: "NIT del cliente",
    aliases: ["nit", "documento", "identificacion", "nit cliente"],
    hint: "Se ignoran puntos y guiones.",
    example: "900123456",
  },
  {
    key: "clientName",
    label: "Cliente (razón social)",
    aliases: ["cliente", "razon social", "empresa", "negocio", "establecimiento"],
    hint: "Alternativa al NIT. Se compara contra la razón social y el nombre comercial.",
    example: "Panadería El Trigo SAS",
  },
];

/** Campos con los que se localiza la variante vendible. */
const VARIANT_REFERENCE_FIELDS: ImportField[] = [
  {
    key: "sku",
    label: "SKU",
    aliases: ["codigo", "referencia", "cod", "item", "codigo producto"],
    example: "MANGO-K",
  },
  {
    key: "flavor",
    label: "Sabor",
    aliases: ["fruta", "producto", "nombre"],
    hint: "Alternativa al SKU: sabor más presentación.",
    example: "Mango",
  },
  {
    key: "presentation",
    label: "Presentación",
    aliases: ["unidad", "empaque", "medida"],
    options: toOptions(PRESENTATION_LABEL),
    example: "Kilo",
  },
];

const clientes: ImportEntity = {
  key: "clientes",
  label: "Clientes",
  description:
    "Da de alta la cartera completa. Cada fila puede traer además la sede de entrega y el contacto principal, que es como suelen venir las listas.",
  moduleHref: "/clientes",
  moduleLabel: "Clientes",
  identity: "NIT. Si la fila no lo trae, por razón social exacta.",
  modes: ["mezclar", "crear", "actualizar"],
  notes: [
    "La sede solo se crea si la fila trae dirección, y el contacto solo si trae nombre.",
    "Si el NIT viene sin dígito de verificación, se calcula con el algoritmo de la DIAN.",
  ],
  fields: [
    {
      key: "businessName",
      label: "Razón social",
      required: true,
      group: "Cliente",
      aliases: ["nombre", "cliente", "empresa", "nombre legal", "negocio"],
      example: "Panadería El Trigo SAS",
    },
    {
      key: "tradeName",
      label: "Nombre comercial",
      group: "Cliente",
      aliases: ["establecimiento", "marca", "nombre del negocio"],
      example: "El Trigo",
    },
    {
      key: "nit",
      label: "NIT",
      group: "Cliente",
      aliases: ["documento", "identificacion", "rut", "cedula", "nit sin dv"],
      hint: "Se ignoran puntos y guiones.",
      example: "900123456",
    },
    {
      key: "nitDv",
      label: "Dígito de verificación",
      group: "Cliente",
      aliases: ["dv", "digito", "digito verificacion"],
      hint: "Si falta, se calcula.",
      example: "7",
    },
    {
      key: "type",
      label: "Tipo de cliente",
      group: "Cliente",
      aliases: ["tipo", "categoria", "segmento", "canal", "giro"],
      options: toOptions(CLIENT_TYPE_LABEL),
      example: "Panadería",
    },
    {
      key: "status",
      label: "Estado",
      group: "Cliente",
      aliases: ["situacion", "estado cliente"],
      options: toOptions(CLIENT_STATUS_LABEL),
      example: "Activo",
    },
    {
      key: "email",
      label: "Correo",
      group: "Cliente",
      aliases: ["email", "correo electronico", "e mail"],
      example: "compras@eltrigo.co",
    },
    {
      key: "phone",
      label: "Teléfono",
      group: "Cliente",
      aliases: ["telefono", "celular", "movil", "fijo", "tel"],
      example: "3101234567",
    },
    {
      key: "paymentTerms",
      label: "Condición de pago",
      group: "Cliente",
      aliases: ["forma de pago", "pago", "plazo", "condiciones"],
      options: toOptions(PAYMENT_TERMS_LABEL),
      example: "Crédito 15 días",
    },
    {
      key: "negotiation",
      label: "Negociación especial",
      group: "Cliente",
      aliases: ["negociacion", "negociación"],
      hint: "15-10: 15 % el primer pedido de cada sede, 10 % después. Solo la aplica un administrador.",
      example: "15-10",
    },
    {
      key: "billingMode",
      label: "Forma de facturación",
      group: "Cliente",
      aliases: ["facturacion", "factura o remision", "documento"],
      options: toOptions(BILLING_MODE_LABEL),
      example: "Remisión",
    },
    {
      key: "creditLimit",
      label: "Cupo de crédito",
      group: "Cliente",
      aliases: ["cupo", "credito", "limite de credito"],
      example: "1.500.000",
    },
    {
      key: "ownerRef",
      label: "Vendedor",
      group: "Cliente",
      aliases: ["asesor", "responsable", "comercial", "ejecutivo", "vendedora"],
      hint: "Correo o nombre de un usuario del CRM.",
      example: "vendedor@dicampo.co",
    },
    {
      key: "priceListName",
      label: "Lista de precios",
      group: "Cliente",
      aliases: ["lista", "tarifa"],
      hint: "Si se deja vacía, aplica la lista por defecto.",
      example: "General",
    },
    {
      key: "notes",
      label: "Notas",
      group: "Cliente",
      aliases: ["observaciones", "comentarios"],
    },
    {
      key: "addressLabel",
      label: "Sede: nombre",
      group: "Sede de entrega",
      aliases: ["sede", "sucursal", "punto"],
      hint: "Si falta y hay dirección, se usa “Sede principal”.",
      example: "Sede Chapinero",
    },
    {
      key: "address",
      label: "Sede: dirección",
      group: "Sede de entrega",
      aliases: ["direccion", "domicilio", "direccion de entrega"],
      example: "Calle 53 # 13-40",
    },
    {
      key: "neighborhood",
      label: "Sede: barrio",
      group: "Sede de entrega",
      aliases: ["barrio", "sector"],
      example: "Chapinero",
    },
    {
      key: "locality",
      label: "Sede: localidad",
      group: "Sede de entrega",
      aliases: ["localidad"],
      hint: "Agrupa el despacho: Engativá, Suba, Kennedy…",
      example: "Engativá",
    },
    {
      key: "city",
      label: "Sede: ciudad",
      group: "Sede de entrega",
      aliases: ["ciudad", "municipio"],
      example: "Bogotá",
    },
    {
      key: "zoneName",
      label: "Sede: zona",
      group: "Sede de entrega",
      aliases: ["zona", "localidad", "zona de reparto"],
      hint: "Debe existir en las zonas de despacho.",
      example: "Chapinero",
    },
    {
      key: "deliveryNotes",
      label: "Sede: indicaciones",
      group: "Sede de entrega",
      aliases: ["indicaciones", "horario", "observaciones de entrega"],
      example: "Recibe portería hasta las 11 a. m.",
    },
    {
      key: "contactFirstName",
      label: "Contacto: nombre",
      group: "Contacto",
      aliases: ["contacto", "persona de contacto", "encargado", "nombre contacto"],
      example: "María",
    },
    {
      key: "contactLastName",
      label: "Contacto: apellido",
      group: "Contacto",
      aliases: ["apellido", "apellidos"],
      example: "Rodríguez",
    },
    {
      key: "contactJobTitle",
      label: "Contacto: cargo",
      group: "Contacto",
      aliases: ["cargo", "rol", "puesto"],
      example: "Administradora",
    },
    {
      key: "contactPhone",
      label: "Contacto: teléfono",
      group: "Contacto",
      aliases: ["telefono contacto", "celular contacto"],
      example: "3109876543",
    },
    {
      key: "contactWhatsapp",
      label: "Contacto: WhatsApp",
      group: "Contacto",
      aliases: ["whatsapp", "wasap", "wpp"],
      example: "573109876543",
    },
    {
      key: "contactEmail",
      label: "Contacto: correo",
      group: "Contacto",
      aliases: ["correo contacto", "email contacto"],
      example: "maria@eltrigo.co",
    },
  ],
};

const contactos: ImportEntity = {
  key: "contactos",
  label: "Contactos",
  description:
    "Agenda de personas por cliente. Sirve cuando un cliente tiene varios interlocutores y vienen en una hoja aparte.",
  moduleHref: "/clientes",
  moduleLabel: "Clientes",
  identity: "Cliente más nombre y apellido.",
  modes: ["mezclar", "crear", "actualizar"],
  notes: [
    "Marcar a alguien como principal desmarca al anterior: el principal es excluyente.",
  ],
  fields: [
    ...CLIENT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Cliente" })),
    {
      key: "firstName",
      label: "Nombre",
      required: true,
      group: "Contacto",
      aliases: ["nombres", "nombre contacto", "contacto"],
      example: "María",
    },
    {
      key: "lastName",
      label: "Apellido",
      group: "Contacto",
      aliases: ["apellidos"],
      example: "Rodríguez",
    },
    {
      key: "jobTitle",
      label: "Cargo",
      group: "Contacto",
      aliases: ["rol", "puesto", "ocupacion"],
      example: "Chef",
    },
    {
      key: "email",
      label: "Correo",
      group: "Contacto",
      aliases: ["email", "correo electronico"],
      example: "maria@eltrigo.co",
    },
    {
      key: "phone",
      label: "Teléfono",
      group: "Contacto",
      aliases: ["telefono", "celular", "movil", "fijo"],
      example: "3109876543",
    },
    {
      key: "whatsapp",
      label: "WhatsApp",
      group: "Contacto",
      aliases: ["wasap", "wpp", "numero whatsapp"],
      example: "573109876543",
    },
    {
      key: "docType",
      label: "Tipo de documento",
      group: "Contacto",
      aliases: ["tipo documento", "tipo id"],
      options: toOptions(DOC_TYPE_LABEL),
      example: "Cédula de ciudadanía",
    },
    {
      key: "docNumber",
      label: "Número de documento",
      group: "Contacto",
      aliases: ["documento", "cedula", "identificacion"],
      example: "52123456",
    },
    {
      key: "isPrimary",
      label: "¿Es el contacto principal?",
      group: "Contacto",
      aliases: ["principal", "contacto principal"],
      hint: "Acepta Sí, X o 1.",
      example: "Sí",
    },
    {
      key: "notes",
      label: "Notas",
      group: "Contacto",
      aliases: ["observaciones", "comentarios"],
    },
  ],
};

const sedes: ImportEntity = {
  key: "sedes",
  label: "Sedes de entrega",
  description:
    "Direcciones a las que se despacha. Un cliente con varios puntos necesita una fila por punto.",
  moduleHref: "/clientes",
  moduleLabel: "Clientes",
  identity: "Cliente más dirección.",
  modes: ["mezclar", "crear", "actualizar"],
  notes: [
    "La primera sede de un cliente queda como principal, aunque la columna diga lo contrario: sin sede no se le puede despachar.",
    "La zona debe existir en las zonas de despacho; si no coincide ninguna, la sede entra sin zona.",
  ],
  fields: [
    ...CLIENT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Cliente" })),
    {
      key: "label",
      label: "Nombre de la sede",
      required: true,
      group: "Sede",
      aliases: ["sede", "sucursal", "etiqueta", "punto"],
      example: "Sede Chapinero",
    },
    {
      key: "address",
      label: "Dirección",
      required: true,
      group: "Sede",
      aliases: ["direccion", "domicilio", "direccion de entrega"],
      example: "Calle 53 # 13-40",
    },
    {
      key: "neighborhood",
      label: "Barrio",
      group: "Sede",
      aliases: ["barrio", "sector"],
      example: "Chapinero",
    },
    {
      key: "locality",
      label: "Localidad",
      group: "Sede",
      aliases: ["localidad"],
      hint: "Agrupa el despacho: Engativá, Suba, Kennedy…",
      example: "Engativá",
    },
    {
      key: "city",
      label: "Ciudad",
      group: "Sede",
      aliases: ["ciudad", "municipio"],
      example: "Bogotá",
    },
    {
      key: "zoneName",
      label: "Zona",
      group: "Sede",
      aliases: ["zona", "localidad", "zona de reparto"],
      example: "Chapinero",
    },
    {
      key: "deliveryNotes",
      label: "Indicaciones de entrega",
      group: "Sede",
      aliases: ["indicaciones", "horario", "observaciones"],
      example: "Timbre 2, preguntar por el chef",
    },
    {
      key: "isPrimary",
      label: "¿Es la sede principal?",
      group: "Sede",
      aliases: ["principal", "sede principal"],
      example: "Sí",
    },
    {
      key: "lat",
      label: "Latitud",
      group: "Sede",
      aliases: ["latitud"],
      example: "4.6486",
    },
    {
      key: "lng",
      label: "Longitud",
      group: "Sede",
      aliases: ["longitud", "lon"],
      example: "-74.0626",
    },
  ],
};

const productos: ImportEntity = {
  key: "productos",
  label: "Productos y presentaciones",
  description:
    "Sabores del catálogo con su presentación vendible y, si viene, el precio de la lista por defecto.",
  moduleHref: "/catalogo",
  moduleLabel: "Catálogo",
  identity: "Sabor, que es único. La presentación decide qué variante se crea.",
  modes: ["mezclar", "crear", "actualizar"],
  notes: [
    "El IVA se escribe como porcentaje (0, 5 o 19) o como fracción (0,19). Solo se admiten esas tres tarifas.",
    "Sin SKU en el archivo, se genera del sabor: Limón Hierbabuena + Kilo → LIMHIE-K.",
    "Los productos no se borran: para retirar uno se desactiva, porque los pedidos históricos lo referencian.",
  ],
  fields: [
    {
      key: "name",
      label: "Nombre del producto",
      required: true,
      aliases: ["producto", "descripcion", "articulo"],
      example: "Pulpa de mango",
    },
    {
      key: "flavor",
      label: "Sabor",
      required: true,
      aliases: ["fruta", "sabor del producto"],
      example: "Mango",
    },
    {
      key: "category",
      label: "Categoría",
      aliases: ["linea", "tipo", "familia"],
      options: toOptions(PRODUCT_CATEGORY_LABEL),
      example: "Pulpa",
    },
    {
      key: "description",
      label: "Descripción",
      aliases: ["detalle", "observaciones"],
    },
    {
      key: "taxRate",
      label: "IVA",
      aliases: ["impuesto", "tarifa iva"],
      hint: "0, 5 o 19.",
      example: "0",
    },
    {
      key: "active",
      label: "¿Activo?",
      aliases: ["activo", "estado", "vigente"],
      example: "Sí",
    },
    {
      key: "baseFruit",
      label: "Fruta base",
      aliases: ["fruta base", "materia prima", "fruta de origen"],
      hint: "Con ella se costea la producción (Limón para las limonadas). Vacío: se usa el sabor.",
      example: "Limón",
    },
    {
      key: "expectedYieldPct",
      label: "Rendimiento esperado (%)",
      aliases: ["rendimiento", "rendimiento esperado", "rend esperado"],
      hint: "Kilos de pulpa por cada 100 de fruta.",
      example: "60",
    },
    {
      key: "presentation",
      label: "Presentación",
      aliases: ["unidad", "empaque", "medida"],
      options: toOptions(PRESENTATION_LABEL),
      hint: "Sin presentación se crea solo el sabor, que todavía no se puede vender.",
      example: "Kilo",
    },
    {
      key: "sku",
      label: "SKU",
      aliases: ["codigo", "referencia", "cod"],
      example: "MANGO-K",
    },
    {
      key: "price",
      label: "Precio",
      aliases: ["valor", "precio unitario", "precio de venta", "pvp"],
      example: "12.500",
    },
    {
      key: "priceListName",
      label: "Lista de precios",
      aliases: ["lista", "tarifa"],
      hint: "Si se deja vacía, aplica la lista por defecto.",
      example: "General",
    },
  ],
};

const precios: ImportEntity = {
  key: "precios",
  label: "Lista de precios",
  description:
    "Sube una lista completa de una vez. Es la forma práctica de aplicar un ajuste sin tocar producto por producto.",
  moduleHref: "/catalogo/precios",
  moduleLabel: "Catálogo",
  identity:
    "SKU (o sabor más presentación) dentro de la lista y la cantidad mínima.",
  modes: ["mezclar", "crear", "actualizar"],
  notes: [
    "Cambiar un precio no altera ningún pedido ya creado: cada pedido guarda el precio con el que se tomó.",
    "La cantidad mínima permite escalones por volumen; si se omite, es 1.",
  ],
  fields: [
    ...VARIANT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Producto" })),
    {
      key: "price",
      label: "Precio",
      required: true,
      group: "Precio",
      aliases: ["valor", "precio unitario", "precio de venta", "pvp", "nuevo precio"],
      example: "12.500",
    },
    {
      key: "minQty",
      label: "Cantidad mínima",
      group: "Precio",
      aliases: ["cantidad minima", "desde", "escalon"],
      hint: "Escalón por volumen. Por defecto 1.",
      example: "1",
    },
    {
      key: "priceListName",
      label: "Lista de precios",
      group: "Precio",
      aliases: ["lista", "tarifa"],
      hint: "Si se deja vacía, aplica la lista por defecto.",
      example: "General",
    },
  ],
};

const lotes: ImportEntity = {
  key: "lotes",
  label: "Lotes de inventario",
  description:
    "Entrada de producción por lote, con su fecha de vencimiento. Es lo que alimenta la rotación FEFO.",
  moduleHref: "/inventario",
  moduleLabel: "Inventario",
  identity: "Producto más código de lote.",
  // Un lote solo se crea: el saldo se mueve por kardex, nunca reescribiéndolo.
  modes: ["crear"],
  notes: [
    "Un lote no se actualiza. El saldo cambia por entradas, ajustes y mermas, que quedan en el kardex; reescribir la cantidad descuadraría la auditoría.",
    "Cada lote cargado escribe su movimiento de entrada de producción a tu nombre.",
    "El vencimiento debe ser posterior a la producción.",
  ],
  fields: [
    ...VARIANT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Producto" })),
    {
      key: "lotCode",
      label: "Código de lote",
      required: true,
      group: "Lote",
      aliases: ["lote", "batch", "codigo de lote"],
      example: "L-20260901-MAN",
    },
    {
      key: "productionDate",
      label: "Fecha de producción",
      required: true,
      group: "Lote",
      aliases: ["produccion", "elaboracion", "fabricacion"],
      hint: "Admite 05/09/2026 o 2026-09-05.",
      example: "01/09/2026",
    },
    {
      key: "expiryDate",
      label: "Fecha de vencimiento",
      required: true,
      group: "Lote",
      aliases: ["vencimiento", "caducidad", "expira", "vence"],
      example: "01/03/2027",
    },
    {
      key: "quantity",
      label: "Cantidad",
      required: true,
      group: "Lote",
      aliases: ["unidades", "kilos", "saldo", "existencia"],
      example: "120",
    },
    {
      key: "notes",
      label: "Notas",
      group: "Lote",
      aliases: ["observaciones", "comentarios"],
    },
  ],
};

const compras: ImportEntity = {
  key: "compras",
  label: "Compras de fruta",
  description:
    "Compras de materia prima, una fila por lote comprado. De ellas sale el costo de la fruta con que se mide la rentabilidad.",
  moduleHref: "/compras",
  moduleLabel: "Compras de fruta",
  identity: "Fecha, fruta, proveedor, kilos y costo: una compra idéntica no se repite.",
  // Una compra solo se crea: es un hecho contable, no un dato editable.
  modes: ["crear"],
  notes: [
    "El costo es el del lote tal como lo facturó el proveedor, sin excipientes: el CRM le suma el 5 % al guardar.",
    "Una compra no se actualiza. Si una cifra quedó mal, se registra de nuevo con la correcta y se avisa a administración.",
    "No mueve el inventario de pulpa.",
  ],
  fields: [
    {
      key: "date",
      label: "Fecha",
      required: true,
      aliases: ["fecha de compra", "dia", "fecha compra"],
      hint: "Admite 05/09/2026 o 2026-09-05.",
      example: "03/05/2026",
    },
    {
      key: "fruit",
      label: "Fruta",
      required: true,
      aliases: ["producto", "sabor", "materia prima"],
      example: "Mango",
    },
    {
      key: "supplier",
      label: "Proveedor",
      required: true,
      aliases: ["vendedor", "tercero", "prov"],
      example: "Frutas del Valle",
    },
    {
      key: "kg",
      label: "Kilos",
      required: true,
      aliases: ["kg", "cantidad", "peso", "kilos del lote"],
      example: "600",
    },
    {
      key: "baseCost",
      label: "Costo del lote",
      required: true,
      aliases: ["costo", "valor", "total", "precio", "valor del lote", "costo total"],
      hint: "Lo que se pagó por el lote, sin el recargo de excipientes.",
      example: "1.620.000",
    },
    {
      key: "notes",
      label: "Notas",
      aliases: ["observaciones", "comentarios"],
    },
  ],
};

const oportunidades: ImportEntity = {
  key: "oportunidades",
  label: "Oportunidades",
  description:
    "Embudo comercial: negocios en curso por cliente, con su etapa y su valor estimado.",
  moduleHref: "/pipeline",
  moduleLabel: "Pipeline",
  identity: "Cliente más título de la oportunidad.",
  modes: ["mezclar", "crear", "actualizar"],
  notes: [
    "Una fila en etapa Perdida necesita motivo.",
    "Una fila en etapa Ganada activa al cliente si seguía como prospecto.",
  ],
  fields: [
    ...CLIENT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Cliente" })),
    {
      key: "title",
      label: "Título",
      required: true,
      group: "Oportunidad",
      aliases: ["oportunidad", "asunto", "negocio", "descripcion"],
      example: "Suministro mensual de pulpa",
    },
    {
      key: "stage",
      label: "Etapa",
      group: "Oportunidad",
      aliases: ["fase", "estado", "etapa del embudo"],
      options: toOptions(OPPORTUNITY_STAGE_LABEL),
      example: "Pendiente / seguimiento",
    },
    {
      key: "estimatedValue",
      label: "Valor estimado",
      group: "Oportunidad",
      aliases: ["valor", "monto", "potencial", "venta mensual"],
      hint: "Valor mensual estimado en pesos.",
      example: "2.400.000",
    },
    {
      key: "expectedCloseDate",
      label: "Cierre estimado",
      group: "Oportunidad",
      aliases: ["fecha de cierre", "cierre", "fecha estimada"],
      example: "30/11/2026",
    },
    {
      key: "ownerRef",
      label: "Vendedor",
      group: "Oportunidad",
      aliases: ["asesor", "responsable", "comercial", "ejecutivo"],
      hint: "Correo o nombre de un usuario del CRM.",
      example: "vendedor@dicampo.co",
    },
    {
      key: "lostReason",
      label: "Motivo de pérdida",
      group: "Oportunidad",
      aliases: ["motivo", "razon", "causa"],
      hint: "Obligatorio si la etapa es Perdida.",
    },
    {
      key: "notes",
      label: "Notas",
      group: "Oportunidad",
      aliases: ["observaciones", "comentarios"],
    },
  ],
};

const pedidos: ImportEntity = {
  key: "pedidos",
  label: "Ventas históricas",
  description:
    "Ventas que ya ocurrieron, una fila por producto vendido. Entran entregadas, aparecen en Ventas con su estado de facturación y cuentan para las ventas de cada vendedor, sus metas, los reportes y la cartera.",
  moduleHref: "/cotizaciones",
  moduleLabel: "Ventas",
  identity: "Número de pedido: las filas con el mismo número forman un pedido, y un número ya cargado no se repite.",
  // Una venta pasada es un hecho: no se reescribe por archivo.
  modes: ["crear"],
  notes: [
    "No descuentan inventario: esa mercancía ya salió. Las ventas por despachar se registran en Nueva venta.",
    "Entregado: Sí (o vacío). Una fila con Entregado = No se rechaza: regístrala en Nueva venta para que reserve inventario.",
    "Facturado: Sí la deja como Facturada; No o vacío, Pendiente por facturar.",
    "Si falta el vendedor, la venta es del responsable del cliente.",
    "Sin precio unitario se usa la lista de precios actual del cliente. El precio va sin IVA: el CRM lo suma según el producto.",
    "Sin columna de pagado, el pedido se toma como pagado completo. Escribe No (o lo abonado) para que quede en cartera.",
    "Se envía por lotes de pocos pedidos. Si se corta a mitad, vuelve a subir el mismo archivo: lo ya cargado se omite.",
  ],
  batch: { groupBy: "externalRef", maxGroups: 25, maxRows: MAX_ROWS_PER_REQUEST },
  fields: [
    {
      key: "externalRef",
      label: "Número de pedido",
      required: true,
      group: "Pedido",
      aliases: [
        "pedido",
        "numero",
        "numero de pedido",
        "no pedido",
        "consecutivo",
        "factura",
        "numero factura",
        "remision",
        "orden",
      ],
      hint: "Las filas con el mismo número son renglones de un mismo pedido.",
      example: "F-1024",
    },
    {
      key: "orderDate",
      label: "Fecha del pedido",
      required: true,
      group: "Pedido",
      aliases: ["fecha", "fecha pedido", "fecha de venta", "fecha factura"],
      hint: "Admite 05/09/2026 o 2026-09-05.",
      example: "05/09/2026",
    },
    {
      key: "deliveredAt",
      label: "Fecha de entrega",
      group: "Pedido",
      aliases: ["entrega", "fecha entrega", "fecha de entrega"],
      hint: "Sin ella, la del pedido. De aquí corre el plazo de pago.",
      example: "06/09/2026",
    },
    ...CLIENT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Pedido" })),
    {
      key: "address",
      label: "Sede",
      group: "Pedido",
      aliases: ["sede", "sucursal", "punto", "punto de entrega"],
      hint: "Nombre de la sede del cliente. Sin ella, la principal.",
      example: "Principal",
    },
    {
      key: "seller",
      label: "Vendedor",
      group: "Pedido",
      aliases: ["asesor", "comercial", "ejecutivo", "vendedor"],
      hint: "Correo o nombre de un usuario del CRM.",
      example: "vendedor@dicampo.co",
    },
    {
      key: "channel",
      label: "Canal",
      group: "Pedido",
      aliases: ["canal", "medio"],
      options: toOptions(ORDER_CHANNEL_LABEL),
      example: "WhatsApp",
    },
    {
      key: "paymentTerms",
      label: "Condición de pago",
      group: "Pedido",
      aliases: ["forma de pago", "plazo", "condiciones"],
      options: toOptions(PAYMENT_TERMS_LABEL),
      hint: "Sin ella, la del cliente.",
    },
    {
      key: "delivered",
      label: "Entregado",
      group: "Pedido",
      aliases: ["entregado", "entregada", "despachado", "estado entrega"],
      hint: "Sí o No. Sin dato: entregado.",
      example: "Sí",
    },
    {
      key: "invoiced",
      label: "Facturado",
      group: "Pedido",
      aliases: ["facturado", "facturada", "estado factura", "estado facturacion"],
      hint: "Sí o No. Sin dato: pendiente por facturar.",
      example: "No",
    },
    {
      key: "paid",
      label: "Pagado",
      group: "Pedido",
      aliases: ["pagado", "pago", "abono", "valor pagado", "estado de pago"],
      hint: "Sí, No o el valor abonado. Sin dato: pagado completo.",
      example: "Sí",
    },
    {
      key: "paymentMethod",
      label: "Medio de pago",
      group: "Pedido",
      aliases: ["medio de pago", "metodo de pago"],
      options: toOptions(PAYMENT_METHOD_LABEL),
      example: "Transferencia",
    },
    {
      key: "notes",
      label: "Notas",
      group: "Pedido",
      aliases: ["observaciones", "comentarios"],
    },
    ...VARIANT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Producto" })),
    {
      key: "quantity",
      label: "Cantidad",
      required: true,
      group: "Producto",
      aliases: ["cant", "unidades", "kilos", "kg"],
      example: "10",
    },
    {
      key: "unitPrice",
      label: "Precio unitario",
      group: "Producto",
      aliases: ["precio", "valor unitario", "precio unidad", "vr unitario"],
      hint: "Sin IVA. Sin dato: el de la lista del cliente.",
      example: "14.500",
    },
    {
      key: "discount",
      label: "Descuento del renglón",
      group: "Producto",
      aliases: ["descuento", "dcto"],
      hint: "En pesos, sobre el renglón completo.",
      example: "0",
    },
  ],
};

const ventas: ImportEntity = {
  key: "ventas",
  label: "Ventas nuevas",
  description:
    "Ventas por despachar, una fila por producto. Cada venta pasa por las mismas reglas de Nueva venta: lista de precios del cliente, política de descuento, bloqueo por mora y reserva de inventario por FEFO. Quedan En preparación y Pendientes por facturar.",
  moduleHref: "/cotizaciones",
  moduleLabel: "Ventas",
  identity:
    "Número de venta: las filas con el mismo número forman una venta y ese número queda como el de la cotización. Un número ya cargado se omite.",
  modes: ["crear"],
  notes: [
    "El precio lo pone la lista del cliente, como en Nueva venta. Si el archivo trae otro precio, el informe lo avisa, pero manda la lista.",
    "Descuento en porcentaje para toda la venta. Cliente nuevo: 15 % fijo en su primer pedido, lo diga o no el archivo. Cliente actual: 0 a 8 %, o el de su negociación especial.",
    "Reserva inventario por FEFO: si no alcanza el stock de un producto, esa venta se rechaza y las demás siguen.",
    "Sin fecha de entrega, el siguiente día hábil.",
    "Entregado = Sí se rechaza: las ventas ya entregadas van por Ventas históricas.",
    "Se envía por lotes de pocas ventas. Si se corta a mitad, vuelve a subir el mismo archivo: lo ya cargado se omite.",
  ],
  batch: { groupBy: "externalRef", maxGroups: 25, maxRows: MAX_ROWS_PER_REQUEST },
  fields: [
    {
      key: "externalRef",
      label: "Número de venta",
      required: true,
      group: "Venta",
      aliases: [
        "pedido",
        "numero",
        "numero de pedido",
        "numero de venta",
        "no pedido",
        "cotizacion",
        "numero de cotizacion",
        "codigo",
        "consecutivo",
        "orden",
      ],
      hint: "Las filas con el mismo número son renglones de una misma venta. Queda como número de la cotización (p. ej. COT-20261215-001).",
      example: "COT-20261215-001",
    },
    {
      key: "requestedDeliveryDate",
      label: "Fecha de entrega",
      group: "Venta",
      aliases: ["entrega", "fecha entrega", "fecha de entrega", "entrega pedida"],
      hint: "Desde hoy. Sin ella, el siguiente día hábil.",
      example: "16/12/2026",
    },
    ...CLIENT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Venta" })),
    {
      key: "address",
      label: "Sede",
      group: "Venta",
      aliases: ["sede", "sucursal", "punto", "punto de entrega"],
      hint: "Nombre de la sede del cliente. Sin ella, la principal.",
      example: "Principal",
    },
    {
      key: "seller",
      label: "Vendedor",
      group: "Venta",
      aliases: ["asesor", "comercial", "ejecutivo", "vendedor"],
      hint: "Correo o nombre de un usuario activo. Sin él, el responsable del cliente.",
      example: "vendedor@dicampo.co",
    },
    {
      key: "delivered",
      label: "Entregado",
      group: "Venta",
      aliases: ["entregado", "entregada", "despachado", "estado entrega"],
      hint: "Debe ser No o ir vacío.",
      example: "No",
    },
    {
      key: "notes",
      label: "Notas",
      group: "Venta",
      aliases: ["observaciones", "comentarios"],
    },
    {
      key: "discountPercent",
      label: "Descuento (%)",
      group: "Venta",
      aliases: [
        "descuento",
        "dcto",
        "descuento %",
        "porcentaje de descuento",
        "descuento del renglon",
      ],
      hint: "Porcentaje para toda la venta (igual en todos sus renglones). Sin dato, el que propone el CRM.",
      example: "5",
    },
    ...VARIANT_REFERENCE_FIELDS.map((field) => ({ ...field, group: "Producto" })),
    {
      key: "quantity",
      label: "Cantidad",
      required: true,
      group: "Producto",
      aliases: ["cant", "unidades", "kilos", "kg"],
      example: "10",
    },
    {
      key: "unitPrice",
      label: "Precio unitario (referencia)",
      group: "Producto",
      aliases: ["precio", "precio unitario", "valor unitario", "precio unidad", "vr unitario"],
      hint: "Solo se compara: el precio lo pone la lista del cliente.",
      example: "16.450",
    },
  ],
};

export const IMPORT_ENTITIES: Record<ImportEntityKey, ImportEntity> = {
  clientes,
  contactos,
  sedes,
  productos,
  precios,
  lotes,
  compras,
  oportunidades,
  pedidos,
  ventas,
};

/** Agrupa los campos para pintarlos por bloques en la pantalla de cotejo. */
export function groupFields(
  fields: readonly ImportField[],
): { group: string; fields: ImportField[] }[] {
  const groups: { group: string; fields: ImportField[] }[] = [];

  for (const field of fields) {
    const name = field.group ?? "Datos";
    const current = groups.find((entry) => entry.group === name);
    if (current) current.fields.push(field);
    else groups.push({ group: name, fields: [field] });
  }

  return groups;
}
