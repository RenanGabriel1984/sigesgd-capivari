/**
 * Gestão de Estoque SGGD CAPIVARI — Importação de NF-e XML
 *
 * Núcleo puro e testável da funcionalidade de importação de NF-e:
 *  - parseNfeXml: valida e extrai os dados estruturados do XML da NF-e;
 *  - mapNfeUnit: mapeia a unidade da NF (UN, PC, CX, KIT...) para as unidades do sistema;
 *  - findSupplierMatch: localiza o fornecedor existente (CNPJ ou razão social);
 *  - matchNfeProduct: classifica a correspondência produto da NF ↔ produto Gestão de Estoque SGGD;
 *  - buildEntryDraftFromNfe: monta o rascunho da entrada (NUNCA altera estoque).
 *
 * REGRA FUNDAMENTAL: importar XML NÃO é entrada. Somente a confirmação
 * (entries.confirm) efetiva estoque, lote, movimentação e auditoria.
 */
import type { MaterialType } from "./material-types";

import { XMLParser } from "fast-xml-parser";

// ─── Tipos ───────────────────────────────────────────────────────────────────

export interface NfeItem {
  /** Número do item na NF (nItem) */
  lineNumber: number;
  /** Código do produto do fornecedor (cProd) */
  code: string;
  /** Descrição do produto (xProd) */
  description: string;
  ncm?: string;
  cfop?: string;
  /** CST (C.S.T. da DANFE) — opcional; não é persistido no schema nesta fase. */
  cst?: string;
  /** Unidade informada na NF (uCom) — preservada, sem conversão automática */
  unit: string;
  /** Quantidade (qCom) — preservada exatamente como informada */
  quantity: number;
  unitValue?: number;
  totalValue?: number;
  /** Números de série explicitamente lidos no bloco do item da DANFE. */
  serialNumbers?: string[];
  /** Origem da lista antes da conferência patrimonial. */
  serialNumbersSource?: "danfe_ocr" | "manual";
  /** EAN/GTIN (cEAN) — pode ser "SEM GTIN" */
  ean?: string;
  /** Linha original do OCR quando o item depende de conferência (DANFE). */
  rawLine?: string;
  /** true quando a leitura/reconstrução do OCR não confirmou todos os campos. */
  needsReview?: boolean;
  /** Motivos objetivos da pendência, exibidos na conferência. */
  reviewNotes?: string[];
}

export interface NfeData {
  /** Chave de acesso (44 dígitos) — identificador único da NF */
  accessKey: string;
  /** Número da NF (nNF) */
  number: string;
  /** Série (serie) */
  series: string;
  /** Data de emissão (dhEmi/dEmi) — mantida como string "yyyy-mm-dd" */
  emissionDate: string;
  emitterCnpj?: string;
  emitterName?: string;
  natureOperation?: string;
  totalValue?: number;
  /** Soma dos vProd / subtotal dos produtos, distinto do total da NF-e. */
  productsTotal?: number;
  /** Informações complementares (infCpl) — pode conter pedido/contrato */
  additionalInfo?: string;
  /** Pedido/contrato detectado nas informações adicionais (melhor esforço) */
  orderReference?: string;
  /**
   * Identificadores de compras públicas detectados nas informações adicionais
   * (infAdFisco/infCpl/procRef). São campos DISTINTOS — um nunca preenche o
   * outro — e ficam ausentes quando o documento não traz a informação.
   */
  afNumber?: string;
  processNumber?: string;
  empenhoNumber?: string;
  items: NfeItem[];
}

export type ProductForMatch = {
  _id: string;
  name: string;
  unitOfMeasure?: string | null;
  internalCode?: string | null;
  ean?: string | null;
  brand?: string | null;
  model?: string | null;
  specification?: string | null;
  hasSerial?: boolean;
};

export type Category = {
  _id: string;
  name: string;
  createdAt?: Date;
};

export type ProductAliasForMatch = {
  _id: string;
  supplierId?: string | null;
  supplierCode?: string | null;
  normalizedDescription: string;
  productId: string;
};

export type ProductMatchSource =
  | "ean"
  | "supplier_alias"
  | "internal_code"
  | "brand_model"
  | "normalized_description"
  | "approximate"
  | "manual"
  | "new_product";

export type ProductAssociationType = "automatic" | "manual" | "created";

export type SupplierForMatch = {
  _id: string;
  legalName: string;
  cnpj?: string | null;
};

export type ProductMatchStatus = "found" | "possible" | "not_found";

export interface ProductMatch {
  productId?: string;
  status: ProductMatchStatus;
  /** 0–100. Aproximações são sempre "possible" e exigem confirmação. */
  score: number;
  source?: ProductMatchSource;
  reason?: string;
  /**
   * true quando há mais de um produto igualmente compatível — identificador
   * EXATO (GTIN, alias ou código interno) duplicado ou empate na melhor
   * pontuação. Nunca há `productId` nem tentativa de resolver pela ordem da
   * lista: a linha fica pendente para associação manual.
   */
  ambiguous?: boolean;
}

export interface NfeDraftItem {
  productId: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost?: number;
  totalCost?: number;
  specification?: string;
  locationId?: string;
  areaId?: string;
  supplierLotNumber?: string;
  supplierCode?: string;
  ncm?: string;
  cfop?: string;
  ean?: string;
  /** Séries lidas na nota; preservadas no rascunho para pré-preencher as unidades. */
  documentSerialNumbers?: string[];
  documentSerialNumbersSource?: "danfe_ocr" | "manual";
  matchSource?: ProductMatchSource;
  matchScore?: number;
  associationType?: ProductAssociationType;
  /** Natureza individual da linha; ausente herda a classificação padrão da entrada. */
  materialType?: MaterialType;
}

export interface NfeDraft {
  invoiceNumber: string;
  series?: string;
  invoiceDate?: string;
  accessKey: string;
  supplierId?: string;
  contractNumber?: string;
  observation?: string;
  totalValue?: number;
  documentStorageId?: string;
  xmlStorageId?: string;
  items: NfeDraftItem[];
}

/**
 * Localiza uma entrada já registrada com a mesma chave de acesso (NF duplicada).
 * Usada como verificação prévia na UI; o backend (entries.create) é a garantia final.
 */
export function findEntryByAccessKey(
  entries: { _id: string; entryNumber: string; accessKey?: string | null }[],
  accessKey: string
): { _id: string; entryNumber: string } | undefined {
  const target = digitsOnly(accessKey);
  if (!target) return undefined;
  return entries.find((e) => e.accessKey && digitsOnly(e.accessKey) === target);
}

export interface DuplicateEntryProbe {
  accessKey?: string;
  number?: string;
  series?: string;
  supplierId?: string;
}

/**
 * Checagem prévia de duplicidade de NF (§16), usada pela UI antes de abrir a
 * conferência (XML ou DANFE/OCR):
 *  • com chave de acesso → compara os 44 dígitos;
 *  • sem chave → combinação fornecedor + número + série (quando disponíveis).
 * A GARANTIA FINAL é o backend (entries.create recusa chave repetida); esta
 * função apenas evita que o usuário perca o tempo de uma conferência inútil.
 */
export function findDuplicateEntry(
  entries: Array<{
    _id: string;
    entryNumber: string;
    accessKey?: string | null;
    invoiceNumber?: string | null;
    series?: string | null;
    supplier?: { _id: string } | null;
    supplierId?: string;
  }>,
  probe: DuplicateEntryProbe,
): { _id: string; entryNumber: string } | undefined {
  const key = digitsOnly(probe.accessKey ?? "");
  if (key) return findEntryByAccessKey(entries, key);

  const number = (probe.number ?? "").trim();
  if (!number) return undefined;
  const series = (probe.series ?? "").trim();
  const supplierId = probe.supplierId;

  const hit = entries.find((e) => {
    if ((e.invoiceNumber ?? "").trim() !== number) return false;
    if (series && e.series && e.series.trim() !== series) return false;
    if (supplierId) {
      const entrySupplier = e.supplier?._id ?? e.supplierId;
      // Entrada com OUTRO fornecedor não é a mesma nota.
      if (entrySupplier && entrySupplier !== supplierId) return false;
    }
    return true;
  });
  return hit ? { _id: hit._id, entryNumber: hit.entryNumber } : undefined;
}

// ─── Helpers de texto ────────────────────────────────────────────────────────

const normalizeAccents = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Normaliza texto fiscal para comparação sem apagar identificadores.
 * Abreviações são equivalentes, mas modelo, capacidade, cor e códigos
 * continuam presentes (ex.: "CX-735" e "CX735" convergem para "cx735").
 */
export const normalizeText = (s: string): string => {
  let value = normalizeAccents((s ?? "").toLowerCase());
  value = value
    .replace(/\bcart(?:\.|\s+)/g, "cartucho ")
    .replace(/\bcartuchos?\b/g, "cartucho")
    .replace(/\bp\s*\/\s*/g, " para ")
    .replace(/\bcaixa\s+c\b/g, "caixa")
    .replace(/\bunid(?:ade)?\b/g, "un")
    .replace(/\baltalink\b/g, "alta link")
    .replace(/\bbobina\s+termica\b/g, "papel termico")
    .replace(/([a-z]+)\s+termica\b/g, "$1 termico")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  // Junta apenas prefixos inequívocos de modelo_partículo: CX-735, TN-34925BR...
  const parts = value.split(/\s+/).filter(Boolean);
  const joined: string[] = [];
  const splitModelPrefixes = new Set(["cx", "tn", "006r", "mfc", "mfcl", "c81", "c82"]);
  for (let i = 0; i < parts.length; i++) {
    const current = parts[i];
    const next = parts[i + 1];
    if (next && splitModelPrefixes.has(current) && /^[a-z]*\d[a-z0-9-]*$/.test(next)) {
      joined.push(current + next);
      i++;
    } else {
      joined.push(current);
    }
  }
  return joined.join(" ");
};

export const digitsOnly = (s: string): string => (s ?? "").replace(/\D/g, "");

/** Converte "1.0000", "1,5" ou "0.3333" em número */
export const parseNum = (raw: string | number | undefined | null): number | undefined => {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number") return isFinite(raw) ? raw : undefined;
  const trimmed = String(raw).trim();
  // "12.500,00" → milhar brasileiro: remove pontos, vírgula vira decimal
  const looksLikeThousands = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(trimmed);
  const parsed = parseFloat(looksLikeThousands ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed.replace(",", "."));
  return isFinite(parsed) ? parsed : undefined;
};

// ─── Unidades ────────────────────────────────────────────────────────────────

const NF_UNIT_MAP: Record<string, string> = {
  // Unidades de contagem mais comuns em DANFEs.
  UN: "un", UND: "un", UNID: "un", UNIDADE: "un", UNIDADES: "un", UNI: "un",
  PC: "pc", PÇ: "pc", PEC: "pc", PECA: "pc", PEÇ: "pc", PECAS: "pc",
  CX: "cx", CAIXA: "cx", CAIXAS: "cx",
  KIT: "kt",
  PAR: "par", DZ: "dz", JG: "jg",
  PCT: "pct", PACOTE: "pct",
  FD: "fd", FARDO: "fd",
  RL: "rl", ROLO: "rl", ROLOS: "rl",
  PO: "po", POT: "po", POTE: "po",
  TB: "tb", TUBO: "tb", SC: "sc", SACO: "sc",
  BB: "bb", BOMBONA: "bb", GL: "gl", GALAO: "gl",
  AMP: "amp",
  // Comprimento, área e volume.
  M: "m", METRO: "m", METROS: "m", MT: "m",
  M2: "m2", "M²": "m2", M3: "m3", "M³": "m3",
  CM: "cm", MM: "mm",
  L: "l", LT: "l", LITRO: "l", LITROS: "l", ML: "ml",
  // Massa.
  KG: "kg", KGS: "kg", GR: "g", G: "g", MG: "mg",
  // Unidades técnicas/serviços que aparecem em documentos fiscais.
  KWH: "kwh", MWH: "mwh", MES: "mes", TON: "ton", T: "t",
  HR: "hr", MIN: "min", DIA: "dia", VERBA: "verba", SERV: "serv",
  PT: "pt", FR: "fr", GF: "gf", LA: "la",
};

/**
 * Preserva a unidade informada na NF. Converte apenas a grafia
 * (UN → un, PC → pc, CX → cx, KIT → kt). Unidades desconhecidas
 * caem em "outro" — NUNCA converte quantidade (ex.: 90 UNI ≠ 2.700).
 */
export function mapNfeUnit(raw: string): string {
  const key = (raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
  return NF_UNIT_MAP[key] ?? "outro";
}

/** Unidade desconhecida: preserva a grafia original na especificação */
export function unitNeedsMapping(raw: string): boolean {
  return mapNfeUnit(raw) === "outro";
}

// ─── Parser XML ──────────────────────────────────────────────────────────────

function firstString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return firstString(value[0]);
  return String(value).trim() || undefined;
}

/**
 * Extrai o texto de um nó que pode ser string ou objeto com #text
 * (ocorre quando o nó possui atributos).
 */
function nodeText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value.trim() || undefined;
  if (Array.isArray(value)) return nodeText(value[0]);
  if (typeof value === "object") {
    const any = value as Record<string, unknown>;
    return nodeText(any["#text"] ?? any["@_xText"]);
  }
  return undefined;
}

const PEDIDO_PATTERN = /(?:pedido|contrato|af|empenho|processo)\s*[:\s#º.]*\s*([0-9]{3,}[0-9a-zA-Z\-/]*)/i;

/**
 * Captura um identificador rotulado (AF / Empenho / Processo) preservando o
 * formato usado pela administração pública ("2223/2026", "778/2026").
 * Aceita espaços inseridos pelo OCR/XML ("2223 / 2026") e os normaliza.
 */
const matchLabelledReference = (text: string, pattern: RegExp): string | undefined => {
  const match = text.match(pattern);
  const value = match?.[1]?.trim().replace(/\s*\/\s*/g, "/");
  return value || undefined;
};

const AF_PATTERN = /(?:\bAF\b|Autoriza[çc][ãa]o\s+de\s+Fornecimento)\s*[:\-#º.]*\s*([0-9]{1,6}\s*\/\s*[0-9]{4})/i;
const EMPENHO_PATTERN = /(?:Nota\s+de\s+Empenho|Empenho|\bNE\b)\s*[:\-#º.]*\s*([0-9]{1,6}\s*\/\s*[0-9]{4})/i;
const PROCESSO_PATTERN = /(?:Processo(?:\s+Administrativo)?|Proc\.)\s*[:\-.#º]*\s*([0-9]{4,12}(?:\s*[\/.-]\s*[0-9A-Za-z]{1,8})*)/i;

/**
 * Valida e interpreta um XML de NF-e.
 * Lança erro com mensagem amigável se o arquivo não for uma NF-e válida.
 * NÃO altera estoque — apenas leitura.
 */
export function parseNfeXml(xmlText: string): NfeData {
  if (!xmlText || !xmlText.trim()) throw new Error("Arquivo vazio. Selecione um XML de NF-e.");

  let doc: any;
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      trimValues: true,
      parseTagValue: false,
      parseAttributeValue: false,
      removeNSPrefix: false,
    });
    doc = parser.parse(xmlText);
  } catch {
    throw new Error("Arquivo XML inválido. Não foi possível ler o conteúdo.");
  }

  const nfeProc = doc?.nfeProc;
  const nfe = nfeProc?.NFe ?? doc?.NFe ?? doc?.nfe;
  const infNFe = nfe?.infNFe;

  if (!infNFe || !infNFe.ide || !infNFe.emit || !infNFe.det) {
    throw new Error("O arquivo não é uma NF-e válida (estrutura <NFe>/<infNFe> não encontrada).");
  }

  const idAttr = firstString(infNFe["@_Id"]);
  const accessKey = idAttr ? idAttr.replace(/^NFe/i, "") : "";

  const ide = infNFe.ide;
  const emit = infNFe.emit;

  const dets: any[] = Array.isArray(infNFe.det) ? infNFe.det : infNFe.det ? [infNFe.det] : [];
  if (dets.length === 0) throw new Error("A NF-e não possui itens (det).");

  const items: NfeItem[] = dets.map((det: any, idx: number): NfeItem => {
    const prod = det?.prod ?? {};
    const lineRaw = firstString(det?.["@_nItem"]);
    const lineNumber = lineRaw ? parseInt(lineRaw, 10) : idx + 1;
    const eanRaw = firstString(prod.cEAN);
    return {
      lineNumber,
      code: firstString(prod.cProd) ?? "",
      description: firstString(prod.xProd) ?? "Item sem descrição",
      ncm: firstString(prod.NCM),
      cfop: firstString(prod.CFOP),
      unit: firstString(prod.uCom) ?? "UN",
      quantity: parseNum(prod.qCom) ?? 0,
      unitValue: parseNum(prod.vUnCom),
      totalValue: parseNum(prod.vProd),
      ean: eanRaw && eanRaw.toUpperCase() !== "SEM GTIN" ? eanRaw : undefined,
    };
  });

  const infCpl = nodeText(infNFe?.infAdic?.infCpl);
  const infAdFisco = nodeText(infNFe?.infAdic?.infAdFisco);
  const procRef = nodeText(infNFe?.infAdic?.procRef);
  const additionalText = [procRef, infAdFisco, infCpl].filter(Boolean).join("\n");
  const orderMatch = infCpl ? infCpl.match(PEDIDO_PATTERN) : null;

  const emissionRaw = firstString(ide.dhEmi) ?? firstString(ide.dEmi) ?? "";
  const icmsTotals = nfe?.total?.ICMSTot ?? infNFe?.total?.ICMSTot;
  const productsTotal = parseNum(icmsTotals?.vProd);

  return {
    accessKey,
    number: firstString(ide.nNF) ?? "",
    series: firstString(ide.serie) ?? "",
    emissionDate: emissionRaw.slice(0, 10),
    emitterCnpj: firstString(emit.CNPJ),
    emitterName: firstString(emit.xNome),
    natureOperation: firstString(ide.natOp),
    totalValue: parseNum(icmsTotals?.vNF),
    productsTotal,
    additionalInfo: infCpl,
    orderReference: orderMatch ? orderMatch[1] : undefined,
    // AF / Processo Administrativo / Empenho: só quando rotulados no documento
    // (nunca inventados; nunca preenchem um ao outro).
    afNumber: matchLabelledReference(additionalText, AF_PATTERN),
    processNumber: matchLabelledReference(additionalText, PROCESSO_PATTERN),
    empenhoNumber: matchLabelledReference(additionalText, EMPENHO_PATTERN),
    items,
  };
}

// ─── Correspondência de fornecedor ───────────────────────────────────────────

export interface SupplierMatch {
  supplierId?: string;
  found: boolean;
  byCnpj: boolean;
  /** Complemento visual: cadastro de nome muito similar mas com CNPJ divergente — NUNCA vira vínculo automático. */
  suggestedSupplierId?: string;
  suggestedSupplierName?: string;
  /**
   * true quando o vínculo automático é impossível por ambiguidade: mais de um
   * cadastro com o mesmo CNPJ ou empate na melhor similaridade de razão social.
   * A UI pede seleção manual e NUNCA escolhe pela ordem da lista.
   */
  ambiguous?: boolean;
  /** Identificador que gerou a ambiguidade, para a UI explicar a pendência. */
  ambiguousBy?: "cnpj" | "name";
  ambiguityReason?: string;
}

/**
 * Todos os cadastros empatados na MELHOR similaridade de razão social normalizada
 * (score ≥ 0.9). Devolver a lista inteira — e não o primeiro — é o que impede
 * que duplicidades de razão social sejam resolvidas pela ordem da lista.
 */
function bestNameCandidates(name: string, suppliers: SupplierForMatch[]): SupplierForMatch[] {
  if (!name) return [];
  let bestScore = 0;
  let best: SupplierForMatch[] = [];
  for (const s of suppliers) {
    const score = similarity(normalizeText(s.legalName), name);
    if (score > bestScore) {
      bestScore = score;
      best = [s];
    } else if (score === bestScore && score > 0) {
      best.push(s);
    }
  }
  return bestScore >= 0.9 ? best : [];
}

/**
 * Localiza o fornecedor existente a partir da NF.
 * O CNPJ do emitente é o identificador PRINCIPAL — comparado em só dígitos,
 * portanto aceita tanto com máscara (61.457.941/0001-43) quanto sem
 * (61457941000143), independentemente de como estiver gravado no cadastro.
 * A razão social entra apenas como fallback/complemento visual:
 *  • cadastro sem CNPJ registrado + nome similar → fallback (não há contradição fiscal);
 *  • cadastro com CNPJ DIVERGENTE → nunca vincula; devolve apenas sugestão visual.
 * Nunca cria fornecedor — a UI oferece cadastro com os dados fiscais do XML.
 */
export function findSupplierMatch(parsed: NfeData, suppliers: SupplierForMatch[]): SupplierMatch {
  const cnpj = parsed.emitterCnpj ? digitsOnly(parsed.emitterCnpj) : "";
  const name = normalizeText(parsed.emitterName ?? "");

  if (cnpj) {
    // CNPJ normalizado em só dígitos, comparado contra TODOS os cadastros.
    const cnpjHits = suppliers.filter((s) => s.cnpj && digitsOnly(s.cnpj) === cnpj);
    if (cnpjHits.length > 1) {
      // Duplicidade fiscal: nunca escolher pela ordem da lista.
      return {
        found: false,
        byCnpj: false,
        ambiguous: true,
        ambiguousBy: "cnpj",
        ambiguityReason:
          "Mais de um cadastro corresponde a este CNPJ. Selecione o fornecedor correto manualmente",
      };
    }
    if (cnpjHits.length === 1) {
      const hit = cnpjHits[0];
      return { supplierId: hit._id, found: true, byCnpj: true };
    }

    const candidates = bestNameCandidates(name, suppliers);
    if (candidates.length === 0) return { found: false, byCnpj: false };
    if (candidates.length > 1) {
      // Empate na melhor pontuação: o operador decide.
      return {
        found: false,
        byCnpj: false,
        ambiguous: true,
        ambiguousBy: "name",
        ambiguityReason:
          "Mais de um cadastro corresponde a este nome. Selecione o fornecedor correto manualmente",
      };
    }
    const candidate = candidates[0];
    // Cadastro sem CNPJ: nada contradiz o vínculo → fallback por razão social.
    if (!candidate.cnpj || !digitsOnly(candidate.cnpj)) {
      return { supplierId: candidate._id, found: true, byCnpj: false };
    }
    // CNPJ divergente: apenas sugestão visual, vínculo fica para o usuário.
    return {
      found: false,
      byCnpj: false,
      suggestedSupplierId: candidate._id,
      suggestedSupplierName: candidate.legalName,
    };
  }

  // XML sem CNPJ (caso raro): fallback por razão social normalizada.
  const fallback = bestNameCandidates(name, suppliers);
  if (fallback.length > 1) {
    return {
      found: false,
      byCnpj: false,
      ambiguous: true,
      ambiguousBy: "name",
      ambiguityReason:
        "Mais de um cadastro corresponde a este nome. Selecione o fornecedor correto manualmente",
    };
  }
  if (fallback.length === 1) return { supplierId: fallback[0]._id, found: true, byCnpj: false };
  return { found: false, byCnpj: false };
}

/** Formata CNPJ de 14 dígitos como 00.000.000/0000-00; valores não padronizados voltam como estão. */
export const formatCnpj = (raw?: string | null): string => {
  const d = digitsOnly(raw ?? "");
  if (d.length !== 14) return raw ?? "";
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
};

// ─── Correspondência de produtos ─────────────────────────────────────────────

function tokenize(s: string): string[] {
  return normalizeText(s).split(" ").filter((t) => t.length > 1);
}

function tokenOverlap(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  const union = new Set([...setA, ...setB]);
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  return inter / union.size;
}

/** Similaridade de bigramas; não decide sozinha uma associação automática. */
function similarity(a: string, b: string): number {
  const normA = normalizeText(a);
  const normB = normalizeText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  const bigrams = (s: string): string[] => {
    const out: string[] = [];
    for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  };
  const ba = bigrams(normA);
  const bb = bigrams(normB);
  const inter = ba.filter((g) => bb.includes(g)).length;
  return ba.length + bb.length === 0 ? 0 : (2 * inter) / (ba.length + bb.length);
}

const COLOR_TERMS = new Set(["preto", "branco", "amarelo", "ciano", "magenta", "vermelho", "azul", "verde"]);
const BRAND_TERMS = new Set(["brother", "lexmark", "xerox", "hp", "hewlett", "packard", "canon", "ricoh", "konica", "minolta", "samsung", "epson"]);
const SEMANTIC_STOP_WORDS = new Set([
  "cartucho", "cartucho", "caixa", "kit", "para", "p", "com", "original", "cor",
  "de", "da", "do", "das", "dos", "un", "unidade", "produto", "item",
]);
const DISTINCTIVE_FAMILIES: string[][] = [["sigma"], ["alta", "link"]];

function tokensOf(text: string): Set<string> {
  return new Set(tokenize(text));
}

function extractColors(text: string): Set<string> {
  return new Set(tokenize(text).filter((token) => COLOR_TERMS.has(token)));
}

function extractBrands(text: string): Set<string> {
  return new Set(tokenize(text).filter((token) => BRAND_TERMS.has(token)));
}

/** Códigos de modelo/fabricante com letras e números; capacidades e medidas não entram. */
function extractModelTokens(text: string): Set<string> {
  return new Set(tokenize(text).filter((token) => {
    if (!/^[a-z]*\d[a-z0-9]*$/.test(token) || token.length < 4) return false;
    if (/^\d+x\d+/.test(token)) return false; // dimensão, ex.: 86x54
    if (/^\d{1,3}k$/.test(token)) return false; // capacidade fiscal, ex.: 28k
    return true;
  }));
}

function extractFamilies(text: string): Set<string> {
  const tokens = new Set(tokenize(text));
  const families = new Set<string>();
  for (const family of DISTINCTIVE_FAMILIES) {
    if (family.every((token) => tokens.has(token))) families.add(family.join(" "));
  }
  return families;
}

function intersects(a: Set<string>, b: Set<string>): boolean {
  return [...a].some((value) => b.has(value));
}

function semanticCore(text: string): Set<string> {
  return new Set(tokenize(text).filter((token) => !SEMANTIC_STOP_WORDS.has(token)));
}

/** Equivalências semânticas conservativeas; não genérica por categoria. */
function hasSafeMaterialEquivalence(a: Set<string>, b: Set<string>): boolean {
  const pvcCard = a.has("cartao") && a.has("pvc") && b.has("cartao") && b.has("pvc");
  const thermalPaper = a.has("papel") && a.has("termico") && b.has("papel") && b.has("termico");
  return pvcCard || thermalPaper;
}

function isReliableGtin(value?: string | null): boolean {
  const digits = digitsOnly(value ?? "");
  return [8, 12, 13, 14].includes(digits.length) && !/^0+$/.test(digits);
}

function normalizedCode(value?: string | null): string {
  return normalizeText(value ?? "").replace(/\s+/g, "");
}

/**
 * Correspondência em camadas, da mais forte para a mais frágil:
 * EAN/GTIN → memória do fornecedor → código → marca/modelo/família →
 * núcleo semântico → descrição normalizada → aproximação.
 *
 * Aproximações NUNCA retornam `found`. Modelos e cores conflitantes
 * eliminam o candidato, evitando que qualquer toner preto compatível com
 * outro modelo seja escolhido.
 */
export function matchNfeProduct(
  item: NfeItem,
  products: ProductForMatch[],
  options: { supplierId?: string | null; aliases?: ProductAliasForMatch[] } = {}
): ProductMatch {
  const activeIds = new Set(products.map((product) => product._id));
  const itemEan = digitsOnly(item.ean ?? "");
  if (isReliableGtin(item.ean)) {
    // TODAS as correspondências exatas — nunca a primeira.
    const eanHits = products.filter((product) => isReliableGtin(product.ean) && digitsOnly(product.ean ?? "") === itemEan);
    const distinctEanIds = new Set(eanHits.map((product) => product._id));
    if (distinctEanIds.size > 1) {
      // GTIN ambíguo NÃO recorre a uma correspondência mais fraca para
      // esconder a duplicidade: a linha fica pendente para conferência.
      return {
        status: "possible",
        score: 0,
        source: "ean",
        ambiguous: true,
        reason: "GTIN/EAN duplicado no cadastro — selecione o produto correto",
      };
    }
    if (distinctEanIds.size === 1) {
      const eanHit = eanHits[0];
      return { productId: eanHit._id, status: "found", score: 100, source: "ean", reason: "GTIN/EAN idêntico" };
    }
  }

  const code = normalizedCode(item.code);
  const description = normalizeText(item.description);
  const aliases = options.aliases ?? [];
  // Aliases elegíveis (fornecedor + código/descrição); a decisão usa o
  // conjunto de produtos distintos, não o primeiro alias encontrado.
  const aliasMatches = aliases.filter((candidate) => {
    if (!activeIds.has(candidate.productId)) return false;
    const sameSupplier = !candidate.supplierId || candidate.supplierId === options.supplierId;
    if (!sameSupplier) return false;
    if (code && candidate.supplierCode) return normalizedCode(candidate.supplierCode) === code;
    return candidate.normalizedDescription === description;
  });
  const aliasProductIds = new Set(aliasMatches.map((candidate) => candidate.productId));
  if (aliasProductIds.size > 1) {
    return {
      status: "possible",
      score: 0,
      source: "supplier_alias",
      ambiguous: true,
      reason: "Aliases do fornecedor apontam para produtos diferentes — selecione o produto correto",
    };
  }
  if (aliasProductIds.size === 1) {
    return {
      productId: aliasMatches[0].productId,
      status: "found",
      score: 100,
      source: "supplier_alias",
      reason: "Associação memorizada do fornecedor",
    };
  }

  if (code) {
    // Código interno exige correspondência exata e ÚNICA.
    const codeHits = products.filter((product) => product.internalCode && normalizedCode(product.internalCode) === code);
    const distinctCodeIds = new Set(codeHits.map((product) => product._id));
    if (distinctCodeIds.size > 1) {
      return {
        status: "possible",
        score: 0,
        source: "internal_code",
        ambiguous: true,
        reason: "Código interno duplicado no cadastro — selecione o produto correto",
      };
    }
    if (distinctCodeIds.size === 1) {
      const codeHit = codeHits[0];
      return { productId: codeHit._id, status: "found", score: 100, source: "internal_code", reason: "Código do produto idêntico" };
    }
  }

  const itemColors = extractColors(item.description);
  const itemBrands = extractBrands(item.description);
  const itemModels = extractModelTokens(item.description);
  const itemFamilies = extractFamilies(item.description);
  const itemCore = semanticCore(item.description);
  const candidates: ProductMatch[] = [];

  for (const product of products) {
    const productText = [product.brand, product.name, product.model, product.specification].filter(Boolean).join(" ");
    const productColors = extractColors(productText);
    const productBrands = extractBrands(productText);
    const productModels = extractModelTokens(productText);
    const productFamilies = extractFamilies(productText);
    const productCore = semanticCore(productText);
    const productName = normalizeText(product.name);

    // Guardas explícitas: incompatibilidades de marca/modelo/cor eliminam o candidato.
    if (itemModels.size > 0 && productModels.size > 0 && !intersects(itemModels, productModels)) continue;
    if (itemBrands.size > 0 && productBrands.size > 0 && !intersects(itemBrands, productBrands)) continue;
    if (itemColors.size > 0 && productColors.size > 0 && !intersects(itemColors, productColors)) continue;

    // Ribbon Sigma não pode cair em um produto genérico "Ribbon".
    if (itemFamilies.has("sigma") && !productFamilies.has("sigma")) continue;

    const modelHit = intersects(itemModels, productModels);
    const familyHit = intersects(itemFamilies, productFamilies);
    const brandHit = product.brand ? itemBrands.has(normalizeText(product.brand)) : false;
    const nameSim = similarity(productName, description);
    const overlap = tokenOverlap(tokenize(item.description), tokenize(product.name));
    let score = 0;
    let source: ProductMatchSource = "approximate";
    let reason = "Aproximação — requer confirmação";

    if (productName === description) {
      score = 100;
      source = "normalized_description";
      reason = "Descrição normalizada idêntica";
    } else if (modelHit) {
      const colorsAreSafe = itemColors.size === 0 || productColors.size === 0 || intersects(itemColors, productColors);
      score = colorsAreSafe && itemColors.size > 0 ? 96 : 82;
      source = "brand_model";
      reason = colorsAreSafe ? "Modelo e cor compatíveis" : "Modelo compatível; cor não está cadastrada";
    } else if (familyHit) {
      const colorsAreSafe = itemColors.size === 0 || productColors.size === 0 || intersects(itemColors, productColors);
      score = colorsAreSafe ? 94 : 76;
      source = "brand_model";
      reason = colorsAreSafe ? "Família de produto e cor compatíveis" : "Família compatível; cor não está cadastrada";
    } else if (brandHit && productModels.size > 0) {
      score = 92;
      source = "brand_model";
      reason = "Marca e modelo compatíveis";
    } else if (hasSafeMaterialEquivalence(itemCore, productCore)) {
      // equivalências como cartão PVC↔cartão para crachá e bobina térmica↔papel térmico
      score = 93;
      source = "normalized_description";
      reason = "Descrição fiscal e cadastro referem-se ao mesmo material";
    } else if (nameSim >= 0.8 || overlap >= 0.65) {
      score = Math.max(65, Math.round(Math.max(nameSim, overlap) * 80));
    } else {
      continue;
    }

    const status: ProductMatchStatus = score >= 90 ? "found" : "possible";
    if (status === "possible" && score >= 90) score = 85;
    candidates.push({ productId: product._id, status, score, source, reason });
  }

  if (candidates.length === 0) return { status: "not_found", score: 0, reason: "Nenhum produto seguro ou suficientemente parecido" };
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  // Empate na MELHOR pontuação — inclusive entre candidatos "possible" — é
  // ambiguidade: nenhum produto é selecionado pela ordem da lista. A pontuação
  // original é preservada e o avanço continua bloqueado até a escolha manual.
  const tiedForBest = candidates.filter((candidate) => candidate.score === top.score);
  if (tiedForBest.length > 1) {
    return {
      status: "possible",
      score: top.score,
      source: top.source,
      ambiguous: true,
      reason: "Mais de um produto com a mesma pontuação — selecione o produto correto manualmente",
    };
  }
  return top;
}

/**
 * Patch de UMA linha ao associar o produto manualmente na conferência.
 * Limpa o motivo da pendência (inclusive ambiguidade) e registra a origem
 * como `manual` — nenhuma correspondência automática fica implícita.
 */
export function manualProductAssociationPatch(productId: string): {
  productId: string;
  matchStatus: ProductMatchStatus;
  matchScore: number;
  matchSource?: ProductMatchSource;
  matchReason?: string;
  associationType: ProductAssociationType;
} {
  if (!productId) {
    return {
      productId: "",
      matchStatus: "not_found",
      matchScore: 0,
      matchSource: undefined,
      matchReason: undefined,
      associationType: "manual",
    };
  }
  return {
    productId,
    matchStatus: "found",
    matchScore: 100,
    matchSource: "manual",
    matchReason: undefined,
    associationType: "manual",
  };
}

export interface NfeReviewAssociation {
  productId?: string;
  matchStatus: ProductMatchStatus;
  associationType?: ProductAssociationType;
}

/**
 * Reaplica o matching aos itens ainda sem uma associação definitiva.
 *
 * O catálogo e os aliases são dados reativos: uma associação automática já
 * encontrada não pode desaparecer em um rerender, e uma seleção manual/criada
 * nunca pode ser sobrescrita. Itens ainda não encontrados continuam elegíveis
 * para reaproveitar quando uma consulta que estava indefinida terminar de
 * carregar.
 */
export function reconcileNfeReviewMatches<
  T extends NfeReviewAssociation & { item: NfeItem },
>(reviews: T[], products: ProductForMatch[], options: { supplierId?: string | null; aliases?: ProductAliasForMatch[] } = {}): T[] {
  return reviews.map((review) => {
    const protectedAssociation = review.associationType && review.associationType !== "automatic";
    const foundAlready = Boolean(review.productId) && review.matchStatus === "found";
    if (protectedAssociation || foundAlready) return review;

    const match = matchNfeProduct(review.item, products, options);
    return {
      ...review,
      productId: match.productId ?? "",
      matchStatus: match.status,
      matchScore: match.score,
      matchSource: match.source,
      matchReason: match.reason,
      associationType: "automatic",
    };
  });
}

/** Regra pura testável para o avanço na conferência da NF-e. */
export function canContinueNfeReview(items: NfeReviewAssociation[]): boolean {
  return items.length > 0 && items.every((item) => Boolean(item.productId) && item.matchStatus === "found");
}

/**
 * Rótulos legíveis das linhas que AINDA precisam de associação (R31.9 §2).
 *
 * A conferência usa este resumo para informar QUAIS itens faltam sem fechar
 * o diálogo e sem tocar nos dados fiscais — função pura, sem mutação das
 * linhas recebidas. A condição é exatamente a negação de
 * `canContinueNfeReview`: sem productId ou sem status "found".
 */
export function pendingNfeItemsSummary(
  rows: ReadonlyArray<{
    item: NfeItem;
    productId?: string;
    matchStatus: ProductMatchStatus;
  }>,
): string[] {
  return rows
    .filter((row) => !row.productId || row.matchStatus !== "found")
    .map((row) => {
      const line = row.item.lineNumber ?? "?";
      const code = row.item.code ? `cód. ${row.item.code} — ` : "";
      const description = (row.item.description || "sem descrição").slice(0, 60);
      return `linha ${line} — ${code}${description}`;
    });
}

export interface NfeProductHints {
  brand?: string;
  model?: string;
  ean?: string;
  unitOfMeasure: string;
}

/** Sugestões para o formulário controlado; não executa cadastro. */
export function extractNfeProductHints(item: NfeItem): NfeProductHints {
  const brand = [...extractBrands(item.description)][0];
  const model = [...extractModelTokens(item.description)].sort((a, b) => b.length - a.length)[0];
  return {
    brand: brand ? brand.toUpperCase() : undefined,
    model: model ? model.toUpperCase() : undefined,
    ean: isReliableGtin(item.ean) ? item.ean : undefined,
    unitOfMeasure: mapNfeUnit(item.unit),
  };
}

// ─── Montagem do rascunho ────────────────────────────────────────────────────

/**
 * Monta os argumentos de entries.create a partir da NF interpretada.
 * Função pura — NÃO altera estoque, lote, movimentação ou auditoria.
 * A efetivação ocorre somente em entries.confirm (fluxo existente).
 */
export function buildEntryDraftFromNfe(
  parsed: NfeData,
  mapped: {
    productId: string;
    locationId?: string;
    areaId?: string;
    supplierLotNumber?: string;
    matchSource?: ProductMatchSource;
    matchScore?: number;
    associationType?: ProductAssociationType;
    materialType?: MaterialType;
  }[],
  opts: {
    supplierId?: string;
    contractNumber?: string;
    observation?: string;
    documentStorageId?: string;
    xmlStorageId?: string;
  } = {}
): NfeDraft {
  if (parsed.items.length !== mapped.length || mapped.some((m) => !m.productId)) {
    throw new Error("Todos os itens da NF precisam de um produto associado.");
  }

  const observations: string[] = [];
  if (parsed.orderReference) observations.push(`Pedido/contrato da NF: ${parsed.orderReference}`);
  if (parsed.natureOperation) observations.push(`Natureza da operação: ${parsed.natureOperation}`);
  if (parsed.additionalInfo && !parsed.orderReference) {
    observations.push(`Informações adicionais: ${parsed.additionalInfo.slice(0, 300)}`);
  }
  if (opts.observation) observations.push(opts.observation);

  const items: NfeDraftItem[] = parsed.items.map((item, idx) => {
    const m = mapped[idx];
    const specs: string[] = [];
    if (unitNeedsMapping(item.unit)) specs.push(`Unidade na NF: ${item.unit}`);
    if (item.ean) specs.push(`EAN: ${item.ean}`);
    return {
      productId: m.productId,
      quantity: item.quantity,
      unitOfMeasure: mapNfeUnit(item.unit),
      unitCost: item.unitValue,
      totalCost: item.totalValue,
      specification: specs.length > 0 ? specs.join(" · ") : undefined,
      locationId: m.locationId,
      areaId: m.areaId || undefined,
      supplierLotNumber: m.supplierLotNumber || undefined,
      supplierCode: item.code || undefined,
      ncm: item.ncm,
      cfop: item.cfop,
      ean: item.ean,
      documentSerialNumbers: item.serialNumbers?.length ? item.serialNumbers : undefined,
      documentSerialNumbersSource: item.serialNumbers?.length ? item.serialNumbersSource ?? "danfe_ocr" : undefined,
      matchSource: m.matchSource,
      matchScore: m.matchScore,
      associationType: m.associationType ?? "automatic",
      materialType: m.materialType,
    };
  });

  return {
    invoiceNumber: parsed.number,
    series: parsed.series || undefined,
    invoiceDate: parsed.emissionDate || undefined,
    accessKey: parsed.accessKey,
    supplierId: opts.supplierId,
    contractNumber: opts.contractNumber || parsed.orderReference,
    observation: observations.join(". ") || undefined,
    totalValue: parsed.totalValue,
    documentStorageId: opts.documentStorageId,
    xmlStorageId: opts.xmlStorageId,
    items,
  };
}