export interface ChecklistRow {
  num: number;
  sapCode: string;
  product: string;
  lot: string;
  sourceDate?: string; // ISO YYYY-MM-DD (used for audit/preview detail)
  sourceSheet?: string; // e.g., "24", "25", "01A", "01B"
}

export interface CompactChecklistRow {
  n: number;
  sap: string;
  prod: string;
  lot: string;
}

export interface ExcludedLotDetail {
  sapCode: string;
  product: string;
  lot: string;
  sourceDate: string;
  sourceSheet: string;
  matchedHistoricalDate: string;
  matchedHistoricalSheet: string;
}

export interface ProductionDatePlan {
  isoDate: string; // YYYY-MM-DD
  displayDate: string; // DD/MM/AAAA
  dayName: string; // e.g., "Sábado"
  expectedSheet: string; // e.g., "25", "01A", "01B"
  historicalDates: {
    isoDate: string;
    displayDate: string;
    expectedSheet: string;
  }[];
}

export interface ChecklistDateResolution {
  checklistDateIso: string; // YYYY-MM-DD
  checklistDateDisplay: string; // DD/MM/AAAA
  checklistDayName: string; // e.g., "Lunes"
  isMonday: boolean;
  outputFileName: string; // CHECKLIST_DD-MM-AAAA.xlsx
  productionPlans: ProductionDatePlan[];
  workbookMonth: number; // 1-12
  workbookYear: number; // e.g., 2026
}

export interface WorkbookInfo {
  fileName: string;
  sheetNames: string[];
  dailySheetsDetected: string[];
  detectedMonth: number | null; // 1-12
  detectedYear: number | null;
  has01A: boolean;
  has01B: boolean;
  fileSizeBytes: number;
}

export interface ProcessingResult {
  checklistId: string;
  fileName: string;
  generationDate: string; // YYYY-MM-DD
  generationDateDisplay: string; // DD/MM/AAAA
  generationMonth: string; // YYYY-MM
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
}

export interface ChecklistRecord {
  id: string;
  fileName: string;
  generationDate: string; // YYYY-MM-DD
  generationDateDisplay: string; // DD/MM/AAAA
  generationMonth: string; // YYYY-MM
  productionDates: string[];
  productionDatesDisplay: string;
  productionSheets: string[];
  historicalSheetsChecked: string[];
  sourceFileName: string;
  totalProducts: number;
  totalLots: number;
  excludedDuplicatesCount: number;
  intraProductConsolidatedCount: number;
  storagePath: string;
  storageSynced: boolean;
  createdAt?: { seconds: number; nanoseconds: number } | null;
}

export interface ChecklistValidationIssue {
  code:
    | 'NO_FILE'
    | 'NO_DATE'
    | 'INVALID_FORMAT'
    | 'MISSING_DAILY_SHEETS'
    | 'MISSING_PRODUCTION_SHEET'
    | 'MISSING_HISTORICAL_SHEETS'
    | 'MONTH_MISMATCH'
    | 'NO_LOTS_FOUND'
    | 'ALL_LOTS_DUPLICATED'
    | 'PARSE_ERROR';
  title: string;
  message: string;
  missingSheets?: {
    isoDate: string;
    displayDate: string;
    expectedSheet: string;
    role: 'production' | 'historical';
  }[];
  needsPreviousMonthFile?: boolean;
}

export interface ProcessingProgress {
  percent: number;
  stage: string;
}

export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MAX: 128,
  FILENAME_PATTERN: /^CHECKLIST_\d{2}-\d{2}-\d{4}\.xlsx$/,
  FILENAME_MAX: 64,
  ISO_DATE_PATTERN: /^\d{4}-\d{2}-\d{2}$/,
  DISPLAY_DATE_PATTERN: /^\d{2}\/\d{2}\/\d{4}$/,
  MONTH_PATTERN: /^\d{4}-\d{2}$/,
  PRODUCTION_DATES_MAX: 5,
  PRODUCTION_DATES_DISPLAY_MAX: 120,
  PRODUCTION_SHEETS_MAX: 5,
  HISTORICAL_SHEETS_MAX: 15,
  SOURCE_FILENAME_MAX: 200,
  STORAGE_PATH_MAX: 300,
  COUNT_MAX: 100000,
  CHUNK_SIZE: 150,
} as const;
