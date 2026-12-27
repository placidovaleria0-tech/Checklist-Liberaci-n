import { ChecklistDateResolution, ProductionDatePlan } from '../types/checklist';

const DAY_NAMES_ES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];

const MONTH_NAMES_MAP: Record<string, number> = {
  enero: 1,
  ene: 1,
  jan: 1,
  january: 1,
  febrero: 2,
  feb: 2,
  february: 2,
  marzo: 3,
  mar: 3,
  march: 3,
  abril: 4,
  abr: 4,
  apr: 4,
  april: 4,
  mayo: 5,
  may: 5,
  junio: 6,
  jun: 6,
  june: 6,
  julio: 7,
  jul: 7,
  july: 7,
  agosto: 8,
  ago: 8,
  aug: 8,
  august: 8,
  septiembre: 9,
  setiembre: 9,
  sep: 9,
  sept: 9,
  september: 9,
  octubre: 10,
  oct: 10,
  october: 10,
  noviembre: 11,
  nov: 11,
  november: 11,
  diciembre: 12,
  dic: 12,
  dec: 12,
  december: 12,
};

export const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function parseIsoDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDisplayDate(date: Date): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
}

export function formatFileNameDate(date: Date): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}-${m}-${y}`;
}

export function addDays(date: Date, delta: number): Date {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + delta);
  return copy;
}

export function getLastDayOfMonth(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

export function getPreviousMonth(year: number, month1To12: number): { year: number; month: number } {
  if (month1To12 === 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month1To12 - 1 };
}

export function getNextMonth(year: number, month1To12: number): { year: number; month: number } {
  if (month1To12 === 12) {
    return { year: year + 1, month: 1 };
  }
  return { year, month: month1To12 + 1 };
}

/**
 * Returns the canonical Ingredion sheet label for a calendar date relative to
 * a workbook covering `workbookYear`-`workbookMonth`:
 * - Last day of (workbookMonth - 1) => "01A"
 * - Day 1 of workbookMonth => "01B"
 * - Days 2..31 of workbookMonth => "02".."31"
 * - Other dates outside that workbook => zero-padded day string (e.g., "29") with note
 */
export function getCanonicalSheetForDate(
  targetDate: Date,
  workbookYear: number,
  workbookMonth: number,
): string {
  const tYear = targetDate.getFullYear();
  const tMonth = targetDate.getMonth() + 1;
  const tDay = targetDate.getDate();

  const prev = getPreviousMonth(workbookYear, workbookMonth);
  const lastDayPrev = getLastDayOfMonth(prev.year, prev.month);

  if (tYear === prev.year && tMonth === prev.month && tDay === lastDayPrev) {
    return '01A';
  }
  if (tYear === workbookYear && tMonth === workbookMonth && tDay === 1) {
    return '01B';
  }
  return String(tDay).padStart(2, '0');
}

export function isDateInWorkbookMonth(
  targetDate: Date,
  workbookYear: number,
  workbookMonth: number,
): boolean {
  const tYear = targetDate.getFullYear();
  const tMonth = targetDate.getMonth() + 1;
  const tDay = targetDate.getDate();

  if (tYear === workbookYear && tMonth === workbookMonth) {
    return true;
  }
  const prev = getPreviousMonth(workbookYear, workbookMonth);
  const lastDayPrev = getLastDayOfMonth(prev.year, prev.month);
  return tYear === prev.year && tMonth === prev.month && tDay === lastDayPrev;
}

/**
 * Detects month/year from workbook filename (e.g. "10_OCTUBRE_PARTE_DIARIO_2026.xlsx")
 * or summary sheet text.
 */
export function detectMonthYearFromText(text: string): { month: number | null; year: number | null } {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  let detectedMonth: number | null = null;
  let detectedYear: number | null = null;

  const yearMatch = normalized.match(/\b(20\d{2})\b/);
  if (yearMatch) {
    detectedYear = Number(yearMatch[1]);
  }

  // Look for explicit month names first
  for (const [token, monthNum] of Object.entries(MONTH_NAMES_MAP)) {
    const regex = new RegExp(`(^|[^a-z])${token}([^a-z]|$)`, 'i');
    if (regex.test(normalized)) {
      detectedMonth = monthNum;
      break;
    }
  }

  // Fallback: leading prefix like "10_..." or "01-..."
  if (!detectedMonth) {
    const prefixMatch = normalized.match(/^(0?[1-9]|1[0-2])[_\-\s]/);
    if (prefixMatch) {
      detectedMonth = Number(prefixMatch[1]);
    }
  }

  return { month: detectedMonth, year: detectedYear };
}

/**
 * Normalizes a sheet name to check against canonical names ("01A", "01B", "02".."31").
 * Never confuses "01A" with "01B" or "01".
 */
export function findMatchingSheetName(
  sheetNames: string[],
  expectedCanonical: string,
  allow01FallbackFor01B = true,
): string | null {
  const target = expectedCanonical.trim().toUpperCase();

  // 1. Exact trimmed case-insensitive match (strip trailing dots/spaces)
  for (const name of sheetNames) {
    const clean = name.replace(/\u00a0/g, ' ').trim().replace(/\.+$/, '').toUpperCase();
    if (clean === target) {
      return name;
    }
  }

  // 2. Numeric padding match (ONLY for pure digits like "2" <-> "02" <-> "002")
  if (/^\d{1,2}$/.test(target)) {
    const targetNum = Number(target);
    for (const name of sheetNames) {
      const clean = name.replace(/\u00a0/g, ' ').trim().replace(/\.+$/, '').toUpperCase();
      if (/^0*\d{1,2}$/.test(clean) && Number(clean) === targetNum) {
        return name;
      }
    }
  }

  // 3. Prefix stripped ("DIA 05" / "DÍA 5" / "DIA05" / "HOJA 05" / "D 01A" / "DIA 01B")
  for (const name of sheetNames) {
    const stripped = name
      .replace(/\u00a0/g, ' ')
      .trim()
      .replace(/\.+$/, '')
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/^(DIA|HOJA|FECHA|D)\s*[-_.]?\s*/, '');
    if (stripped === target) {
      return name;
    }
    if (/^\d{1,2}$/.test(target)) {
      if (/^0*\d{1,2}$/.test(stripped) && Number(stripped) === Number(target)) {
        return name;
      }
      // Match day-month style like "25-10" or "25_10" or "25 OCT"
      const datePrefix = stripped.match(/^0*(\d{1,2})\s*[-_/.\s]/);
      if (datePrefix && Number(datePrefix[1]) === Number(target)) {
        // Ensure we don't accidentally match "01A" or "01B"
        if (!/^0*1[AB]\b/i.test(stripped)) {
          return name;
        }
      }
    }
  }

  // 4. Special case: if workbook doesn't have "01B" at all, allow "01" ONLY for "01B" (never for "01A")
  if (target === '01B' && allow01FallbackFor01B) {
    for (const name of sheetNames) {
      const clean = name.replace(/\u00a0/g, ' ').trim().replace(/\.+$/, '').toUpperCase();
      if (clean === '01' || clean === '1') {
        return name;
      }
    }
  }

  return null;
}

/**
 * Resolves a checklist generation date into:
 * - Source production dates (Tuesday–Sunday: D-1; Monday: D-2 and D-1)
 * - 5 immediately preceding historical dates for EACH production date
 * - Exact canonical sheet names respecting 01A (last day of previous month) and 01B (day 1 of month)
 */
export function resolveChecklistDates(
  checklistDateIso: string,
  workbookYear?: number | null,
  workbookMonth?: number | null,
): ChecklistDateResolution {
  const checklistDate = parseIsoDate(checklistDateIso);
  const dayOfWeek = checklistDate.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const isMonday = dayOfWeek === 1;

  const refYear = workbookYear ?? checklistDate.getFullYear();
  const refMonth = workbookMonth ?? checklistDate.getMonth() + 1;

  const prodOffsets = isMonday ? [-2, -1] : [-1];
  const productionPlans: ProductionDatePlan[] = prodOffsets.map((offset) => {
    const prodDate = addDays(checklistDate, offset);
    const historicalDates = [-5, -4, -3, -2, -1].map((hOffset) => {
      const hDate = addDays(prodDate, hOffset);
      return {
        isoDate: formatIsoDate(hDate),
        displayDate: formatDisplayDate(hDate),
        expectedSheet: getCanonicalSheetForDate(hDate, refYear, refMonth),
      };
    });

    return {
      isoDate: formatIsoDate(prodDate),
      displayDate: formatDisplayDate(prodDate),
      dayName: DAY_NAMES_ES[prodDate.getDay()],
      expectedSheet: getCanonicalSheetForDate(prodDate, refYear, refMonth),
      historicalDates,
    };
  });

  return {
    checklistDateIso,
    checklistDateDisplay: formatDisplayDate(checklistDate),
    checklistDayName: DAY_NAMES_ES[dayOfWeek],
    isMonday,
    outputFileName: `CHECKLIST_${formatFileNameDate(checklistDate)}.xlsx`,
    productionPlans,
    workbookMonth: refMonth,
    workbookYear: refYear,
  };
}

export function getTodayIso(): string {
  return formatIsoDate(new Date());
}

export function getDayNameEs(isoDate: string): string {
  return DAY_NAMES_ES[parseIsoDate(isoDate).getDay()];
}
