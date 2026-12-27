import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import {
  ChecklistDateResolution,
  ChecklistRow,
  ChecklistValidationIssue,
  ExcludedLotDetail,
  ProcessingProgress,
  WorkbookInfo,
} from '../types/checklist';
import {
  detectMonthYearFromText,
  findMatchingSheetName,
  getCanonicalSheetForDate,
  getPreviousMonth,
  isDateInWorkbookMonth,
  MONTH_NAMES_ES,
  parseIsoDate,
  resolveChecklistDates,
} from './dateRules';

export interface ParsedWorkbook {
  workbook: XLSX.WorkBook;
  info: WorkbookInfo;
}

const INVALID_LOT_TOKENS = new Set([
  'LOTE',
  'LOTE 1',
  'LOTE 2',
  'LOTE 3',
  'LOTE1',
  'LOTE2',
  'LOTE3',
  'LOTES',
  'CANTIDAD',
  'CANT',
  'ACIDA',
  'ÁCIDA',
  'ENZIMATICA',
  'ENZIMÁTICA',
  'MAIZ TRACKING',
  'MAÍZ TRACKING',
  'ACTUAL',
  'TOTAL',
  'TOTALES',
  'SUBTOTAL',
  'HORA',
  'HORAS',
  'N/A',
  'NA',
  'S/L',
  'SIN LOTE',
  'NINGUNO',
  'NINGUNA',
  'NO',
  'SI',
  'OK',
  'X',
  '-',
  '--',
  '---',
  '—',
  '–',
  '.',
  'TURNOS',
  'TURNO',
  '1ER TURNO',
  '2DO TURNO',
  '3ER TURNO',
  '1° TURNO',
  '2° TURNO',
  '3° TURNO',
  'TOTAL 1ER TURNO',
  'TOTAL 2DO TURNO',
  'TOTAL 3ER TURNO',
  'FECHA',
  'COMENTARIO',
  'COMENTARIOS',
  'OBSERVACION',
  'OBSERVACIONES',
  'SUPERVISOR',
  'DESCRIPCION',
  'DESCRIPCIÓN',
  'PRODUCTO',
  'CODIGO SAP',
  'CÓDIGO SAP',
]);

const SECTION_SAP_PREFIXES = [
  'MOL.HUM',
  'MOL.SEC',
  'R.P.M.H',
  'R.P.M.S',
  'H.S.S.G',
  'H.S.S.R',
  'H.S.S.M',
  'H.P.M.H',
  'H.P.M.S',
  'CODIGO',
  'CÓDIGO',
  'SUPERVISOR',
  'OBSERVACION',
  'OBSERVACIÓN',
  'TOTAL',
  'SUBTOTAL',
  'REPORTE',
];

const NON_PRODUCT_PHRASES = [
  'MAIZ OFICIAL MOLIENDA',
  'MAÍZ OFICIAL MOLIENDA',
  'MAIZ CRUDO TRANSFERIDO',
  'MAÍZ CRUDO TRANSFERIDO',
  'HORAS PARADAS DE SECADO',
  'HORAS DE SECADO POR',
  'SUPERVISOR DE PRODUCCION',
  'SUPERVISOR DE PRODUCCIÓN',
  'REPORTE DIARIO DE PRODUCCION',
  'REPORTE DIARIO DE PRODUCCIÓN',
];

function cleanSpaces(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Reads an Excel cell as exact display text, preserving leading zeros whenever
 * stored as text or formatted with leading-zero number formats (e.g. "0000000000").
 */
export function readCellText(sheet: XLSX.WorkSheet, row: number, col: number): string {
  const addr = XLSX.utils.encode_cell({ r: row, c: col });
  const cell = sheet[addr] as XLSX.CellObject | undefined;
  if (!cell) return '';
  if (cell.t === 'e' || cell.t === 'z') return '';

  // For string cells, keep exact raw string trimmed
  if (cell.t === 's') {
    return cleanSpaces(String(cell.v ?? ''));
  }

  // For numeric cells, preserve formatted text (.w) if it carries leading zeros or non-scientific string
  if (cell.t === 'n') {
    const formatted = cell.w !== undefined ? cleanSpaces(String(cell.w)) : '';
    const numVal = cell.v as number;
    if (formatted && !/[eE][+-]?\d+/.test(formatted) && !formatted.startsWith('#')) {
      return formatted;
    }
    if (Number.isInteger(numVal)) {
      return String(numVal);
    }
    return formatted || String(numVal);
  }

  return cleanSpaces(String(cell.w ?? cell.v ?? ''));
}

export function sanitizeLotValue(raw: string): string | null {
  const trimmed = cleanSpaces(raw);
  if (!trimmed) return null;
  if (trimmed.startsWith('#') || trimmed.startsWith('=')) return null;

  const upper = trimmed.toUpperCase();
  if (INVALID_LOT_TOKENS.has(upper)) return null;
  if (upper.startsWith('ACTUAL ') || upper.startsWith('LOTE ')) return null;
  if (upper.includes('TRACKING') || upper.includes('SIN LOTE')) return null;

  // Exclude pure zero values ("0", "0.0", "0.000", "0000" ONLY if decimal; keep alphanumeric or real lot numbers!)
  if (/^0+([.,]0+)?$/.test(trimmed)) return null;

  // Exclude pure decimal tonnage quantities like "12.500", "3.71", "0.025" accidentally parsed
  if (/^\d+[.,]\d+$/.test(trimmed)) return null;

  // Require at least 2 characters for valid lot code (avoids stray "1" or "-" markers)
  if (trimmed.length < 2) return null;

  return trimmed;
}

function isValidProductRow(sap: string, product: string): boolean {
  if (!sap || !product) return false;
  const sapUpper = sap.toUpperCase();
  const prodUpper = product.toUpperCase();

  if (sapUpper.startsWith('#') || prodUpper.startsWith('#')) return false;
  if (SECTION_SAP_PREFIXES.some((prefix) => sapUpper.startsWith(prefix))) return false;
  if (prodUpper === 'PRODUCTO' || prodUpper === 'DESCRIPCION' || prodUpper === 'DESCRIPCIÓN') {
    return false;
  }
  if (NON_PRODUCT_PHRASES.some((phrase) => prodUpper.includes(phrase))) return false;
  if (prodUpper === 'TOTAL' || prodUpper === 'SUBTOTAL' || prodUpper.startsWith('TOTAL ')) {
    return false;
  }

  // Real Ingredion SAP codes contain digits (e.g., 17800000AO, 01140000AB, 23120000AO)
  if (!/\d/.test(sap) || sap.length < 4) return false;

  return true;
}

function isFooterStopRow(sap: string, product: string): boolean {
  const combined = `${sap} ${product}`.toUpperCase();
  return (
    combined.includes('SUPERVISOR DE PRODUCCI') ||
    combined.startsWith('OBSERVACIONES')
  );
}

/**
 * Finds the start row right after the main production table header row containing
 * "CÓDIGO SAP" / "PRODUCTO".
 */
function findDataStartRow(sheet: XLSX.WorkSheet): number {
  const ref = sheet['!ref'];
  if (!ref) return 0;
  const range = XLSX.utils.decode_range(ref);
  const maxScan = Math.min(range.e.r, 15);

  for (let r = range.s.r; r <= maxScan; r++) {
    const colA = readCellText(sheet, r, 0).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const colB = readCellText(sheet, r, 1).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (colA.includes('CODIGO SAP') || (colA.includes('SAP') && colB.includes('PRODUCTO'))) {
      // Skip sub-header row if next row says "Cantidad" / "Lote"
      const nextE = readCellText(sheet, r + 1, 4).toUpperCase();
      if (nextE.includes('LOTE')) {
        return r + 2;
      }
      return r + 1;
    }
  }
  return 4;
}

interface RawExtractedProductRow {
  sapCode: string;
  product: string;
  lots: string[];
  consolidatedCount: number;
}

function extractSheetProductionRecords(sheet: XLSX.WorkSheet): {
  records: RawExtractedProductRow[];
  removedEmptyRows: number;
} {
  const ref = sheet['!ref'];
  if (!ref) return { records: [], removedEmptyRows: 0 };

  const range = XLSX.utils.decode_range(ref);
  const startRow = findDataStartRow(sheet);
  const records: RawExtractedProductRow[] = [];
  let removedEmptyRows = 0;

  for (let r = startRow; r <= range.e.r; r++) {
    const sap = readCellText(sheet, r, 0);
    const product = readCellText(sheet, r, 1);

    if (isFooterStopRow(sap, product)) break;
    if (!isValidProductRow(sap, product)) continue;

    // Columns E (4), H (7), K (10) strictly — never read quantities or totals
    const rawLot1 = readCellText(sheet, r, 4);
    const rawLot2 = readCellText(sheet, r, 7);
    const rawLot3 = readCellText(sheet, r, 10);

    const validLots = [rawLot1, rawLot2, rawLot3]
      .map(sanitizeLotValue)
      .filter((l): l is string => l !== null);

    // Step 3: Remove products with zero lots
    if (validLots.length === 0) {
      removedEmptyRows += 1;
      continue;
    }

    // Step 4: Consolidate duplicate lots within the same product row (Cases 1–4)
    const seen = new Set<string>();
    const uniqueLots: string[] = [];
    for (const lot of validLots) {
      const key = lot.toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueLots.push(lot);
      }
    }

    records.push({
      sapCode: sap,
      product,
      lots: uniqueLots,
      consolidatedCount: validLots.length - uniqueLots.length,
    });
  }

  return { records, removedEmptyRows };
}

/**
 * Extracts ALL valid lot identifiers from columns E, H, K of a historical sheet
 * (independent of product code/name) for Section 6 anti-duplication.
 */
function extractHistoricalLotSet(sheet: XLSX.WorkSheet): Set<string> {
  const lotSet = new Set<string>();
  const ref = sheet['!ref'];
  if (!ref) return lotSet;

  const range = XLSX.utils.decode_range(ref);
  const startRow = findDataStartRow(sheet);

  for (let r = startRow; r <= range.e.r; r++) {
    const sap = readCellText(sheet, r, 0);
    const product = readCellText(sheet, r, 1);

    if (isFooterStopRow(sap, product)) break;
    if (!isValidProductRow(sap, product)) continue;

    for (const colIdx of [4, 7, 10]) {
      const lot = sanitizeLotValue(readCellText(sheet, r, colIdx));
      if (lot) {
        lotSet.add(lot.toUpperCase());
      }
    }
  }

  return lotSet;
}

function isDailySheetLabel(name: string): boolean {
  const clean = name
    .replace(/\u00a0/g, ' ')
    .trim()
    .replace(/\.+$/, '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(DIA|HOJA|FECHA|D)\s*[-_.]?\s*/, '');
  if (clean === '01A' || clean === '01B') return true;
  if (/^0*([1-9]|[12]\d|3[01])$/.test(clean)) return true;
  return false;
}

function detectWorkbookMonthYear(wb: XLSX.WorkBook, fileName: string): {
  month: number | null;
  year: number | null;
} {
  // 1. Check filename first (e.g., "10_OCTUBRE_PARTE_DIARIO_DE_PRODUCCIÓN.xlsx")
  const fromFile = detectMonthYearFromText(fileName);

  // 2. Scan first 3 non-daily sheets for month/year clues (skip bogus 1899/1900 Excel epoch dates)
  let fromSheetMonth: number | null = null;
  let fromSheetYear: number | null = null;
  for (const name of wb.SheetNames.slice(0, 5)) {
    if (isDailySheetLabel(name)) continue;
    const sheet = wb.Sheets[name];
    if (!sheet || !sheet['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    for (let r = range.s.r; r <= Math.min(range.e.r, 8); r++) {
      for (let c = range.s.c; c <= Math.min(range.e.c, 18); c++) {
        const txt = readCellText(sheet, r, c);
        if (!txt || txt.includes('1899') || txt.includes('1900')) continue;
        const parsed = detectMonthYearFromText(txt);
        if (parsed.month && !fromSheetMonth) fromSheetMonth = parsed.month;
        if (parsed.year && !fromSheetYear) fromSheetYear = parsed.year;
      }
    }
  }

  return {
    month: fromFile.month ?? fromSheetMonth,
    year: fromFile.year ?? fromSheetYear,
  };
}

export async function parseExcelFile(file: File): Promise<{
  parsed?: ParsedWorkbook;
  issue?: ChecklistValidationIssue;
}> {
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.xls')) {
    return {
      issue: {
        code: 'INVALID_FORMAT',
        title: 'Formato de archivo no válido',
        message: 'Por favor, seleccione un archivo de Excel válido con extensión .xlsx o .xls.',
      },
    };
  }

  try {
    // Read into an independent memory buffer — never modifies original file
    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(new Uint8Array(arrayBuffer), {
      type: 'array',
      cellNF: true,
      cellText: true,
      cellDates: false,
    });

    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
      return {
        issue: {
          code: 'INVALID_FORMAT',
          title: 'El archivo Excel no contiene hojas',
          message: 'El documento cargado está vacío o no tiene hojas legibles.',
        },
      };
    }

    const dailySheets = workbook.SheetNames.filter((name) => isDailySheetLabel(name));
    if (dailySheets.length === 0) {
      return {
        issue: {
          code: 'MISSING_DAILY_SHEETS',
          title: 'No se encontraron hojas diarias de producción',
          message:
            'El archivo no contiene hojas identificadas por número de día (01 al 31, 01A o 01B). Verifique que sea el Parte Diario de Producción correcto.',
        },
      };
    }

    const detected = detectWorkbookMonthYear(workbook, file.name);
    const has01A = Boolean(findMatchingSheetName(workbook.SheetNames, '01A', false));
    const has01B = Boolean(findMatchingSheetName(workbook.SheetNames, '01B', false));

    return {
      parsed: {
        workbook,
        info: {
          fileName: file.name,
          sheetNames: workbook.SheetNames,
          dailySheetsDetected: dailySheets,
          detectedMonth: detected.month,
          detectedYear: detected.year,
          has01A,
          has01B,
          fileSizeBytes: file.size,
        },
      },
    };
  } catch (error) {
    return {
      issue: {
        code: 'PARSE_ERROR',
        title: 'Error al leer el archivo Excel',
        message:
          error instanceof Error
            ? `No se pudo procesar el archivo "${file.name}". Verifique que no esté dañado ni protegido con contraseña. (${error.message})`
            : `No se pudo leer el archivo "${file.name}". Verifique que no esté dañado.`,
      },
    };
  }
}

function locateSheetAcrossWorkbooks(
  isoDate: string,
  primary: ParsedWorkbook,
  primaryYear: number,
  primaryMonth: number,
  previous?: ParsedWorkbook | null,
  previousYear?: number | null,
  previousMonth?: number | null,
): { workbook: XLSX.WorkBook; sheetName: string; label: string } | null {
  const targetDate = parseIsoDate(isoDate);

  // Check primary workbook first when date belongs to primary workbook window (01A..31)
  if (isDateInWorkbookMonth(targetDate, primaryYear, primaryMonth)) {
    const canonical = getCanonicalSheetForDate(targetDate, primaryYear, primaryMonth);
    const matched = findMatchingSheetName(primary.info.sheetNames, canonical, true);
    if (matched) {
      return { workbook: primary.workbook, sheetName: matched, label: matched };
    }
  }

  // Check optional previous-month workbook when date crosses month/year boundary
  if (previous && previousYear && previousMonth) {
    if (isDateInWorkbookMonth(targetDate, previousYear, previousMonth)) {
      const canonical = getCanonicalSheetForDate(targetDate, previousYear, previousMonth);
      const matched = findMatchingSheetName(previous.info.sheetNames, canonical, true);
      if (matched) {
        return {
          workbook: previous.workbook,
          sheetName: matched,
          label: `${matched} (mes ant.)`,
        };
      }
    }
  }

  return null;
}

export interface ProcessChecklistOptions {
  primaryWorkbook: ParsedWorkbook;
  previousWorkbook?: ParsedWorkbook | null;
  checklistDateIso: string;
  workbookMonthOverride?: number | null;
  workbookYearOverride?: number | null;
  onProgress?: (progress: ProcessingProgress) => void;
}

export interface ProcessChecklistOutcome {
  ok: boolean;
  result?: {
    checklistId: string;
    fileName: string;
    generationDate: string;
    generationDateDisplay: string;
    generationMonth: string;
    productionDates: string[];
    productionDatesDisplay: string;
    productionSheets: string[];
    historicalSheetsChecked: string[];
    sourceFileName: string;
    rows: ChecklistRow[];
    totalProducts: number;
    totalLots: number;
    excludedDuplicatesCount: number;
    excludedLots: ExcludedLotDetail[];
    intraProductConsolidatedCount: number;
    removedEmptyProductRows: number;
    excelBlob: Blob;
    warnings: string[];
  };
  issue?: ChecklistValidationIssue;
  dateResolution?: ChecklistDateResolution;
}

function generateChecklistId(checklistDateIso: string): string {
  const cleanDate = checklistDateIso.replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 8);
  return `chk_${cleanDate}_${Date.now()}_${rand}`;
}

export async function generateCorporateExcelBlob(params: {
  fileName: string;
  generationDateDisplay: string;
  productionDatesDisplay: string;
  productionSheets: string[];
  historicalSheetsChecked: string[];
  rows: ChecklistRow[];
  totalProducts: number;
  totalLots: number;
  excludedDuplicatesCount: number;
}): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Ingredion — Generador de Checklist';
  wb.created = new Date();

  const ws = wb.addWorksheet('Checklist de Liberación', {
    views: [{ state: 'frozen', ySplit: 6 }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
    },
  });

  // Explicit column widths
  ws.columns = [
    { key: 'num', width: 9 },
    { key: 'sapCode', width: 22 },
    { key: 'product', width: 48 },
    { key: 'lot', width: 22 },
  ];

  // Row 1: Corporate green banner
  ws.mergeCells('A1:D1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'INGREDION — CHECKLIST DE LIBERACIÓN DE CALIDAD';
  titleCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF007A33' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 36;

  // Row 2: Subtitle strip
  ws.mergeCells('A2:D2');
  const subtitleCell = ws.getCell('A2');
  subtitleCell.value = 'Aseguramiento de la Calidad · Productos y lotes pendientes de revisión';
  subtitleCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF005C26' } };
  subtitleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF7F2' } };
  subtitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 22;

  // Row 3: Generation date & Production source dates
  ws.getCell('A3').value = 'Fecha:';
  ws.getCell('A3').font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
  ws.getCell('B3').value = params.generationDateDisplay;
  ws.getCell('B3').font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
  ws.getCell('C3').value = `Producción origen: ${params.productionDatesDisplay}`;
  ws.getCell('C3').font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
  ws.getCell('D3').value = `Hojas: ${params.productionSheets.join(', ')}`;
  ws.getCell('D3').font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
  ws.getCell('D3').alignment = { horizontal: 'right', vertical: 'middle' };
  ws.getRow(3).height = 22;

  // Row 4: Historical verification summary
  ws.mergeCells('A4:D4');
  const histCell = ws.getCell('A4');
  histCell.value = `Verificación histórica (5 días anteriores): ${params.historicalSheetsChecked.join(', ')}  |  Productos: ${params.totalProducts}  |  Lotes válidos: ${params.totalLots}  |  Excluidos por duplicidad histórica: ${params.excludedDuplicatesCount}`;
  histCell.font = { name: 'Calibri', size: 9, color: { argb: 'FF475569' } };
  histCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(4).height = 20;

  // Thin green divider below metadata
  for (let col = 1; col <= 4; col++) {
    ws.getCell(4, col).border = {
      bottom: { style: 'medium', color: { argb: 'FF007A33' } },
    };
  }

  // Row 5: Blank spacer
  ws.getRow(5).height = 10;

  // Row 6: Table headers
  const headers = ['N°', 'CÓDIGO SAP', 'PRODUCTO', 'LOTE'];
  const headerRow = ws.getRow(6);
  headerRow.height = 26;
  headers.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF005C26' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: idx === 0 || idx === 3 ? 'center' : 'left',
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF00471D' } },
      bottom: { style: 'thin', color: { argb: 'FF00471D' } },
      left: { style: 'thin', color: { argb: 'FF00471D' } },
      right: { style: 'thin', color: { argb: 'FF00471D' } },
    };
  });

  // AutoFilter on headers
  ws.autoFilter = 'A6:D6';

  // Data rows (preserving SAP code & Lot strictly as text '@')
  params.rows.forEach((row, index) => {
    const excelRow = ws.getRow(7 + index);
    excelRow.height = 21;
    const isEven = index % 2 === 1;
    const rowBg = isEven ? 'FFF4F7F5' : 'FFFFFFFF';

    const cNum = excelRow.getCell(1);
    cNum.value = row.num;
    cNum.numFmt = '0';
    cNum.alignment = { vertical: 'middle', horizontal: 'center' };

    const cSap = excelRow.getCell(2);
    cSap.value = String(row.sapCode);
    cSap.numFmt = '@'; // Explicit text format to preserve leading zeros
    cSap.alignment = { vertical: 'middle', horizontal: 'left' };

    const cProd = excelRow.getCell(3);
    cProd.value = String(row.product);
    cProd.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

    const cLot = excelRow.getCell(4);
    cLot.value = String(row.lot);
    cLot.numFmt = '@'; // Explicit text format to preserve leading zeros
    cLot.alignment = { vertical: 'middle', horizontal: 'center' };

    for (let col = 1; col <= 4; col++) {
      const cell = excelRow.getCell(col);
      cell.font = {
        name: col === 2 || col === 4 ? 'Consolas' : 'Calibri',
        size: 10,
        color: { argb: 'FF0F172A' },
      };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
        bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
        left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
        right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      };
    }
  });

  // Footer summary row
  const footerRowIdx = 7 + params.rows.length;
  ws.mergeCells(`A${footerRowIdx}:D${footerRowIdx}`);
  const footerCell = ws.getCell(`A${footerRowIdx}`);
  footerCell.value = `Total: ${params.totalProducts} producto(s) · ${params.totalLots} lote(s) válido(s) para revisión de liberación`;
  footerCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF005C26' } };
  footerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF7F2' } };
  footerCell.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(footerRowIdx).height = 24;
  for (let col = 1; col <= 4; col++) {
    ws.getCell(footerRowIdx, col).border = {
      top: { style: 'medium', color: { argb: 'FF007A33' } },
      bottom: { style: 'thin', color: { argb: 'FFC4DFCE' } },
    };
  }

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Main end-to-end processor following Sections 3, 4, 5, 6, 7 & 12 strictly.
 */
export async function processProductionChecklist(
  options: ProcessChecklistOptions,
): Promise<ProcessChecklistOutcome> {
  const {
    primaryWorkbook,
    previousWorkbook,
    checklistDateIso,
    workbookMonthOverride,
    workbookYearOverride,
    onProgress,
  } = options;

  if (!checklistDateIso) {
    return {
      ok: false,
      issue: {
        code: 'NO_DATE',
        title: 'Fecha requerida',
        message: 'Seleccione la fecha para la cual desea generar el checklist.',
      },
    };
  }

  onProgress?.({ percent: 10, stage: 'Calculando fechas de producción y hojas requeridas...' });

  const checklistDateObj = parseIsoDate(checklistDateIso);
  const refYear =
    workbookYearOverride ??
    primaryWorkbook.info.detectedYear ??
    checklistDateObj.getFullYear();
  const refMonth =
    workbookMonthOverride ??
    primaryWorkbook.info.detectedMonth ??
    checklistDateObj.getMonth() + 1;

  const prevYM = getPreviousMonth(refYear, refMonth);
  const prevWbYear = previousWorkbook?.info.detectedYear ?? prevYM.year;
  const prevWbMonth = previousWorkbook?.info.detectedMonth ?? prevYM.month;

  const dateResolution = resolveChecklistDates(checklistDateIso, refYear, refMonth);

  // 0. Check if the selected date belongs to a different month/year than the uploaded workbook
  const selYear = checklistDateObj.getFullYear();
  const selMonth = checklistDateObj.getMonth() + 1;
  const monthDiff = (selYear - refYear) * 12 + (selMonth - refMonth);
  const isAdjacentStartOfNextMonth =
    monthDiff === 1 && checklistDateObj.getDate() === 1;

  if (monthDiff !== 0 && !isAdjacentStartOfNextMonth) {
    return {
      ok: false,
      dateResolution,
      issue: {
        code: 'MONTH_MISMATCH',
        title: 'La fecha seleccionada no coincide con el mes del archivo',
        message: `El archivo cargado corresponde a ${MONTH_NAMES_ES[refMonth - 1]} ${refYear}, pero seleccionó una fecha de ${MONTH_NAMES_ES[selMonth - 1]} ${selYear} (${dateResolution.checklistDateDisplay}). Cambie el calendario a ${MONTH_NAMES_ES[refMonth - 1]} ${refYear} o ajuste el "Mes del Parte Diario" si el archivo pertenece a otro mes.`,
      },
    };
  }

  // 1. Validate ALL required production sheets & historical sheets exist before processing
  const missingProductionSheets: ChecklistValidationIssue['missingSheets'] = [];
  const missingHistoricalSheets: ChecklistValidationIssue['missingSheets'] = [];

  for (const plan of dateResolution.productionPlans) {
    const prodMatch = locateSheetAcrossWorkbooks(
      plan.isoDate,
      primaryWorkbook,
      refYear,
      refMonth,
      previousWorkbook,
      prevWbYear,
      prevWbMonth,
    );
    if (!prodMatch) {
      missingProductionSheets.push({
        isoDate: plan.isoDate,
        displayDate: plan.displayDate,
        expectedSheet: plan.expectedSheet,
        role: 'production',
      });
    }

    for (const h of plan.historicalDates) {
      const hMatch = locateSheetAcrossWorkbooks(
        h.isoDate,
        primaryWorkbook,
        refYear,
        refMonth,
        previousWorkbook,
        prevWbYear,
        prevWbMonth,
      );
      if (!hMatch) {
        missingHistoricalSheets.push({
          isoDate: h.isoDate,
          displayDate: h.displayDate,
          expectedSheet: h.expectedSheet,
          role: 'historical',
        });
      }
    }
  }

  if (missingProductionSheets.length > 0) {
    const listText = missingProductionSheets
      .map((m) => `hoja "${m.expectedSheet}" (${m.displayDate})`)
      .join(', ');
    return {
      ok: false,
      dateResolution,
      issue: {
        code: 'MISSING_PRODUCTION_SHEET',
        title: 'Hoja de producción no encontrada',
        message: `No se encontró la ${listText} en el archivo adjunto. Verifique la fecha seleccionada o el archivo Excel cargado.`,
        missingSheets: missingProductionSheets,
      },
    };
  }

  if (missingHistoricalSheets.length > 0) {
    // Deduplicate missing historical list
    const uniqueMissing = Array.from(
      new Map(missingHistoricalSheets.map((m) => [m.isoDate, m])).values(),
    );
    const listText = uniqueMissing
      .map((m) => `"${m.expectedSheet}" (${m.displayDate})`)
      .join(', ');
    const needsPrev = uniqueMissing.some(
      (m) => !isDateInWorkbookMonth(parseIsoDate(m.isoDate), refYear, refMonth),
    );
    return {
      ok: false,
      dateResolution,
      issue: {
        code: 'MISSING_HISTORICAL_SHEETS',
        title: 'Faltan hojas históricas para verificación antiduplicidad',
        message: needsPrev
          ? `Para verificar los 5 días anteriores sin riesgo de repetir lotes, faltan las hojas del mes anterior: ${listText}. Adjunte el Parte Diario del mes anterior en la sección opcional.`
          : `Faltan las siguientes hojas históricas requeridas para la verificación de 5 días: ${listText}. Por seguridad, no se genera un checklist incompleto asumiendo que no hay lotes repetidos.`,
        missingSheets: uniqueMissing,
        needsPreviousMonthFile: needsPrev,
      },
    };
  }

  onProgress?.({ percent: 35, stage: 'Extrayendo registros de producción (columnas A, B, E, H, K)...' });

  // 2. Process each production date independently against its OWN 5 historical dates
  const finalRows: ChecklistRow[] = [];
  const excludedLots: ExcludedLotDetail[] = [];
  const productionDates: string[] = [];
  const productionSheetsUsed: string[] = [];
  const allHistoricalSheetsChecked = new Set<string>();
  const emittedSapLotKeys = new Set<string>();
  let totalIntraProductConsolidated = 0;
  let totalRemovedEmpty = 0;
  const warnings: string[] = [];

  for (let pIdx = 0; pIdx < dateResolution.productionPlans.length; pIdx++) {
    const plan = dateResolution.productionPlans[pIdx];
    const prodLoc = locateSheetAcrossWorkbooks(
      plan.isoDate,
      primaryWorkbook,
      refYear,
      refMonth,
      previousWorkbook,
      prevWbYear,
      prevWbMonth,
    )!;

    productionDates.push(plan.isoDate);
    productionSheetsUsed.push(prodLoc.label);

    const { records, removedEmptyRows } = extractSheetProductionRecords(
      prodLoc.workbook.Sheets[prodLoc.sheetName],
    );
    totalRemovedEmpty += removedEmptyRows;

    // Build historical lookup map for THIS production date's 5 preceding days
    onProgress?.({
      percent: 55 + pIdx * 12,
      stage: `Verificando duplicados históricos (5 días anteriores a hoja ${prodLoc.sheetName})...`,
    });

    const historicalMap = new Map<string, { isoDate: string; displayDate: string; sheetName: string }>();
    for (const h of plan.historicalDates) {
      const hLoc = locateSheetAcrossWorkbooks(
        h.isoDate,
        primaryWorkbook,
        refYear,
        refMonth,
        previousWorkbook,
        prevWbYear,
        prevWbMonth,
      )!;
      allHistoricalSheetsChecked.add(hLoc.label);

      const hLotSet = extractHistoricalLotSet(hLoc.workbook.Sheets[hLoc.sheetName]);
      hLotSet.forEach((lotKey) => {
        if (!historicalMap.has(lotKey)) {
          historicalMap.set(lotKey, {
            isoDate: h.isoDate,
            displayDate: h.displayDate,
            sheetName: hLoc.label,
          });
        }
      });
    }

    // Apply Step 4 consolidation across same product & Section 6 historical filter
    for (const rec of records) {
      totalIntraProductConsolidated += rec.consolidatedCount;

      for (const lot of rec.lots) {
        const lotKey = lot.toUpperCase();
        const sapLotKey = `${rec.sapCode.toUpperCase()}||${lotKey}`;

        const historicalHit = historicalMap.get(lotKey);
        if (historicalHit) {
          excludedLots.push({
            sapCode: rec.sapCode,
            product: rec.product,
            lot,
            sourceDate: plan.displayDate,
            sourceSheet: prodLoc.label,
            matchedHistoricalDate: historicalHit.displayDate,
            matchedHistoricalSheet: historicalHit.sheetName,
          });
          continue;
        }

        // Prevent duplicate (SAP, LOTE) if repeated across two rows on the same sheet
        if (emittedSapLotKeys.has(sapLotKey)) {
          totalIntraProductConsolidated += 1;
          continue;
        }

        emittedSapLotKeys.add(sapLotKey);
        finalRows.push({
          num: finalRows.length + 1,
          sapCode: rec.sapCode,
          product: rec.product,
          lot,
          sourceDate: plan.isoDate,
          sourceSheet: prodLoc.label,
        });
      }
    }
  }

  // Check empty outcomes
  if (finalRows.length === 0) {
    if (excludedLots.length > 0) {
      return {
        ok: false,
        dateResolution,
        issue: {
          code: 'ALL_LOTS_DUPLICATED',
          title: 'Sin lotes nuevos para liberación',
          message: `Se encontraron ${excludedLots.length} lote(s) en la hoja de producción, pero todos ya habían sido registrados en los 5 días históricos anteriores. No hay lotes nuevos pendientes.`,
        },
      };
    }
    return {
      ok: false,
      dateResolution,
      issue: {
        code: 'NO_LOTS_FOUND',
        title: 'No se encontraron lotes registrados',
        message: `Las hojas de producción consultadas (${productionSheetsUsed.join(', ')}) no contienen productos con lotes válidos en las columnas E, H o K.`,
      },
    };
  }

  const distinctProducts = new Set(finalRows.map((r) => `${r.sapCode.toUpperCase()}||${r.product.toUpperCase()}`));
  const totalProducts = distinctProducts.size;
  const totalLots = finalRows.length;
  const productionDatesDisplay = dateResolution.productionPlans.map((p) => p.displayDate).join(', ');
  const historicalSheetsChecked = Array.from(allHistoricalSheetsChecked);

  onProgress?.({ percent: 82, stage: 'Generando archivo Excel con formato corporativo...' });

  const excelBlob = await generateCorporateExcelBlob({
    fileName: dateResolution.outputFileName,
    generationDateDisplay: dateResolution.checklistDateDisplay,
    productionDatesDisplay,
    productionSheets: productionSheetsUsed,
    historicalSheetsChecked,
    rows: finalRows,
    totalProducts,
    totalLots,
    excludedDuplicatesCount: excludedLots.length,
  });

  onProgress?.({ percent: 100, stage: 'Checklist completado.' });

  return {
    ok: true,
    dateResolution,
    result: {
      checklistId: generateChecklistId(checklistDateIso),
      fileName: dateResolution.outputFileName,
      generationDate: checklistDateIso,
      generationDateDisplay: dateResolution.checklistDateDisplay,
      generationMonth: checklistDateIso.slice(0, 7),
      productionDates,
      productionDatesDisplay,
      productionSheets: productionSheetsUsed,
      historicalSheetsChecked,
      sourceFileName: primaryWorkbook.info.fileName.slice(0, 200),
      rows: finalRows,
      totalProducts,
      totalLots,
      excludedDuplicatesCount: excludedLots.length,
      excludedLots,
      intraProductConsolidatedCount: totalIntraProductConsolidated,
      removedEmptyProductRows: totalRemovedEmpty,
      excelBlob,
      warnings,
    },
  };
}
