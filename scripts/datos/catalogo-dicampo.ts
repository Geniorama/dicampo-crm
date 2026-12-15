/**
 * Catálogo y listas de precios de Dicampo, tomados de la hoja `Config` del
 * Excel comercial (precios por kilo, IVA incluido; la pulpa va excluida de
 * IVA, así que el precio es el mismo sin impuestos) y de la app de inventario
 * (rendimientos esperados, sabores y presentaciones).
 *
 * Es solo datos: lo lee `scripts/cargar-catalogo.ts` y lo prueba
 * `catalogo-dicampo.test.ts`.
 */

export type PriceTier = readonly [distribuidor: number, mayorista: number, publico: number];

export const PRICE_LIST_NAMES = ["Distribuidor", "Mayorista", "Público general"] as const;

/** Lista general existente: sus precios por defecto no se tocan. */
export const DEFAULT_LIST_NAME = "Lista General";

export type CatalogVariant = {
  presentation: "KILO" | "LIBRA" | "MEDIO_LITRO" | "LITRO" | "TRES_LITROS";
  sku: string;
  /** Precios por nivel; sin ellos, la variante se crea sin precio. */
  tiers?: PriceTier;
};

export type CatalogProduct = {
  /** Sabor, que es la identidad del producto (único en el CRM). */
  flavor: string;
  name: string;
  category: "PULPA" | "LIMONADA" | "MEZCLA" | "ZUMO";
  baseFruit?: string;
  /** Rendimiento esperado al despulpar, de la app de inventario. */
  expectedYieldPct?: number;
  variants: CatalogVariant[];
};

const kilo = (sku: string, tiers?: PriceTier): CatalogVariant => ({ presentation: "KILO", sku, tiers });

export const CATALOG: CatalogProduct[] = [
  // ── Pulpas ────────────────────────────────────────────────
  { flavor: "Mango", name: "Mango", category: "PULPA", expectedYieldPct: 60, variants: [kilo("MANGO-K", [13260, 15450, 16450]), { presentation: "LIBRA", sku: "MANGO-B500", tiers: [6450, 7550, 8000] }] },
  { flavor: "Fresa", name: "Fresa", category: "PULPA", expectedYieldPct: 62, variants: [kilo("FRESA-K", [12760, 14950, 15950]), { presentation: "LIBRA", sku: "FRESA-B500", tiers: [5880, 6975, 7475] }] },
  { flavor: "Lulo", name: "Lulo", category: "PULPA", variants: [kilo("LULO-K", [13200, 14950, 15950]), { presentation: "LIBRA", sku: "LULO-B500", tiers: [6100, 6975, 7475] }] },
  { flavor: "Mora", name: "Mora", category: "PULPA", expectedYieldPct: 65, variants: [kilo("MORA-K", [13700, 15450, 16450]), { presentation: "LIBRA", sku: "MORA-B500", tiers: [6600, 7475, 7975] }] },
  { flavor: "Guanábana", name: "Guanábana", category: "PULPA", variants: [kilo("GUANABANA-K", [14850, 17700, 18700]), { presentation: "LIBRA", sku: "GUANABANA-B500", tiers: [6925, 8350, 8850] }] },
  { flavor: "Maracuyá", name: "Maracuyá", category: "PULPA", expectedYieldPct: 34, variants: [kilo("MARACUYA-K", [20350, 22100, 23100]), { presentation: "LIBRA", sku: "MARACUYA-B500", tiers: [9675, 10550, 11050] }] },
  { flavor: "Mandarina", name: "Mandarina", category: "PULPA", variants: [kilo("MANDARINA-K", [19250, 21000, 22000])] },
  { flavor: "Uva", name: "Uva", category: "PULPA", variants: [kilo("UVA-K", [11500, 13000, 14000])] },
  { flavor: "Piña", name: "Piña", category: "PULPA", variants: [kilo("PINA-K", [13750, 14950, 15950]), { presentation: "LIBRA", sku: "PINA-B500", tiers: [6375, 6975, 7475] }] },
  { flavor: "Naranja", name: "Naranja", category: "PULPA", variants: [kilo("NARANJA-K", [15000, 17000, 18000])] },

  // Productos aparte del histórico comercial: solo se cotizaron a Super distribuidor,
  // así que no hay tarifa por nivel (los precios van en la lista de ese cliente).
  { flavor: "Maracuyá Semilla", name: "Maracuyá semilla", category: "PULPA", variants: [kilo("MARACUYA-SEMILLA-K", [18000, 18000, 18000])] },
  { flavor: "Mora Despitonada", name: "Mora despitonada", category: "PULPA", variants: [kilo("MORA-DESPITONADA-K")] },

  // ── Mezclas ───────────────────────────────────────────────
  { flavor: "Frutos Rojos", name: "Frutos rojos", category: "MEZCLA", variants: [kilo("FRUTOSROJOS-K", [14800, 15500, 16500])] },
  { flavor: "Frutos Amarillos", name: "Frutos amarillos", category: "MEZCLA", variants: [kilo("FRUTOSAMARILLOS-K", [15675, 17150, 18150])] },
  { flavor: "Piña Colada", name: "Piña colada", category: "MEZCLA", variants: [kilo("PINACOLADA-K", [20350, 22100, 23100])] },
  // El Excel solo registra una venta suelta a $25.000 por unidad; sin tarifa por nivel.
  { flavor: "Mix Pulpas", name: "Mix de Pulpas", category: "MEZCLA", variants: [kilo("MIX-K")] },

  // ── Limonadas ─────────────────────────────────────────────
  { flavor: "Limonada", name: "Limonada natural", category: "LIMONADA", baseFruit: "Limón", variants: [kilo("LIM-NATURAL-K", [13200, 14400, 15400])] },
  { flavor: "Limón Hierbabuena", name: "Limonada hierbabuena", category: "LIMONADA", baseFruit: "Limón", variants: [kilo("LIM-HIERBABUENA-K", [18480, 19900, 20900])] },
  { flavor: "Limón Cereza", name: "Limonada cerezada", category: "LIMONADA", baseFruit: "Limón", variants: [kilo("LIM-CEREZADA-K", [18480, 19900, 20900])] },
  { flavor: "Limón Mango Biche", name: "Limonada mango biche", category: "LIMONADA", baseFruit: "Limón", variants: [kilo("LIM-MANGOBICHE-K", [18480, 19900, 20900])] },
  { flavor: "Limón Coco", name: "Limonada de coco", category: "LIMONADA", baseFruit: "Limón", variants: [kilo("LIM-COCO-K", [26400, 27600, 28600])] },
  { flavor: "Limonada Panelada", name: "Limonada panelada", category: "LIMONADA", baseFruit: "Limón", variants: [kilo("LIM-PANELADA-K", [14950, 16000, 17000])] },

  // ── Zumos (se venden por litros; mismo precio para todos los niveles) ──
  {
    flavor: "Zumo de Naranja",
    name: "Zumo de Naranja",
    category: "ZUMO",
    baseFruit: "Naranja",
    variants: [
      { presentation: "LITRO", sku: "ZUMO-NARANJA-1L", tiers: [8000, 8000, 8000] },
      { presentation: "TRES_LITROS", sku: "ZUMO-NARANJA-3L", tiers: [24000, 24000, 24000] },
    ],
  },
  {
    flavor: "Zumo de Limón",
    name: "Zumo de Limón",
    category: "ZUMO",
    baseFruit: "Limón",
    variants: [
      { presentation: "MEDIO_LITRO", sku: "ZUMO-LIMON-500ML", tiers: [9000, 9000, 9000] },
      { presentation: "LITRO", sku: "ZUMO-LIMON-1L", tiers: [18000, 18000, 18000] },
    ],
  },
  // El histórico solo registra 2 ventas a $11.000 el litro (Público general): se asume el mismo precio en todos los niveles, como los demás zumos.
  {
    flavor: "Zumo de Mandarina",
    name: "Zumo de Mandarina",
    category: "ZUMO",
    baseFruit: "Mandarina",
    variants: [{ presentation: "LITRO", sku: "ZUMO-MANDARINA-1L", tiers: [11000, 11000, 11000] }],
  },
];

/**
 * Los "Bloques de pulpa x 500 g" de la app de inventario son la presentación
 * Libra (500 g) de estos sabores; este catálogo la crea en cada uno. Sus
 * precios por nivel no están en la hoja Config.
 */
export const BLOCK_500G_FLAVORS = ["Mango", "Fresa", "Lulo", "Mora", "Guanábana", "Maracuyá", "Piña"] as const;
