import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  FileSpreadsheet,
  Info,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { ChecklistPreviewModal } from './components/ChecklistPreviewModal';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { HistorySection } from './components/HistorySection';
import { IngredionLogo } from './components/IngredionLogo';
import {
  findMatchingSheetName,
  formatIsoDate,
  getCanonicalSheetForDate,
  getLastDayOfMonth,
  getPreviousMonth,
  getTodayIso,
  isDateInWorkbookMonth,
  MONTH_NAMES_ES,
  parseIsoDate,
  resolveChecklistDates,
} from './lib/dateRules';
import {
  deleteChecklistFromCloud,
  getChecklistDownloadBlob,
  loadChecklistRowsFromCloud,
  saveChecklistToCloud,
  subscribeToChecklists,
} from './lib/checklistService';
import {
  ParsedWorkbook,
  parseExcelFile,
  processProductionChecklist,
  triggerBlobDownload,
} from './lib/excelProcessor';
import {
  ChecklistRecord,
  ChecklistRow,
  ChecklistValidationIssue,
  ExcludedLotDetail,
  ProcessingProgress,
  ProcessingResult,
} from './types/checklist';

interface PreviewState {
  isOpen: boolean;
  fileName: string;
  generationDateDisplay: string;
  productionDatesDisplay: string;
  productionSheets: string[];
  historicalSheetsChecked: string[];
  rows: ChecklistRow[];
  excludedLots?: ExcludedLotDetail[];
  totalProducts: number;
  totalLots: number;
  excludedDuplicatesCount: number;
  loading: boolean;
  sourceRecord?: ChecklistRecord;
  localResult?: ProcessingResult;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function App() {
  // Shared cloud history state (no login required)
  const [historyRecords, setHistoryRecords] = useState<ChecklistRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [historyMonthKey, setHistoryMonthKey] = useState<string | null>(null);

  // Primary Excel upload state
  const [primaryWorkbook, setPrimaryWorkbook] = useState<ParsedWorkbook | null>(null);
  const [previousWorkbook, setPreviousWorkbook] = useState<ParsedWorkbook | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [readingPrevFile, setReadingPrevFile] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showPrevUploader, setShowPrevUploader] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevFileInputRef = useRef<HTMLInputElement | null>(null);
  const generatedSectionRef = useRef<HTMLElement | null>(null);
  const [readyToast, setReadyToast] = useState<string | null>(null);

  // Date & month reference state
  const [checklistDate, setChecklistDate] = useState<string>(getTodayIso());
  const [monthOverride, setMonthOverride] = useState<number | ''>('');
  const [yearOverride, setYearOverride] = useState<number | ''>('');
  const [autoAlignedNotice, setAutoAlignedNotice] = useState<string | null>(null);

  // Processing state
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<ProcessingProgress>({ percent: 0, stage: '' });
  const [issue, setIssue] = useState<ChecklistValidationIssue | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const [generatedResult, setGeneratedResult] = useState<ProcessingResult | null>(null);
  const [generatedCloudSynced, setGeneratedCloudSynced] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Modals
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    record?: ChecklistRecord;
    isCurrentGenerated?: boolean;
    fileName: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Auto-hide "Listo" notification toast
  useEffect(() => {
    if (!readyToast) return;
    const timer = window.setTimeout(() => setReadyToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [readyToast]);

  // Subscribe to shared Firestore checklist history (latest 100 or exact selected month/year)
  useEffect(() => {
    setHistoryLoading(true);
    setSyncError(null);
    const unsubscribe = subscribeToChecklists(
      (records) => {
        setHistoryRecords(records);
        setHistoryLoading(false);
      },
      (errMessage) => {
        setSyncError(`Error de sincronización con Firebase: ${errMessage}`);
        setHistoryLoading(false);
      },
      { monthKey: historyMonthKey, maxResults: 100 },
    );

    return unsubscribe;
  }, [historyMonthKey]);

  // Compute effective workbook reference month/year
  const effectiveMonthYear = useMemo(() => {
    const baseDate = checklistDate ? parseIsoDate(checklistDate) : new Date();
    const year =
      typeof yearOverride === 'number'
        ? yearOverride
        : primaryWorkbook?.info.detectedYear ?? baseDate.getFullYear();
    const month =
      typeof monthOverride === 'number'
        ? monthOverride
        : primaryWorkbook?.info.detectedMonth ?? baseDate.getMonth() + 1;
    return { year, month };
  }, [checklistDate, monthOverride, yearOverride, primaryWorkbook]);

  // Detect whether selected calendar date matches workbook month (allowing 1st of next month)
  const isMonthMismatch = useMemo(() => {
    if (!primaryWorkbook || !checklistDate) return false;
    const sel = parseIsoDate(checklistDate);
    const diff =
      (sel.getFullYear() - effectiveMonthYear.year) * 12 +
      (sel.getMonth() + 1 - effectiveMonthYear.month);
    if (diff === 0) return false;
    if (diff === 1 && sel.getDate() === 1) return false;
    return true;
  }, [primaryWorkbook, checklistDate, effectiveMonthYear]);

  // Live date & sheet resolution preview
  const dateResolution = useMemo(() => {
    if (!checklistDate) return null;
    return resolveChecklistDates(checklistDate, effectiveMonthYear.year, effectiveMonthYear.month);
  }, [checklistDate, effectiveMonthYear]);

  // Live check: which sheets are available vs missing across loaded workbooks
  const sheetAvailability = useMemo(() => {
    if (!dateResolution || !primaryWorkbook || isMonthMismatch) return null;
    const prevYM = getPreviousMonth(effectiveMonthYear.year, effectiveMonthYear.month);
    const prevWbYear = previousWorkbook?.info.detectedYear ?? prevYM.year;
    const prevWbMonth = previousWorkbook?.info.detectedMonth ?? prevYM.month;

    const checkDate = (isoDate: string): { found: boolean; label: string; external: boolean } => {
      const dt = parseIsoDate(isoDate);
      const inPrimary = isDateInWorkbookMonth(dt, effectiveMonthYear.year, effectiveMonthYear.month);
      if (inPrimary) {
        const canonical = getCanonicalSheetForDate(dt, effectiveMonthYear.year, effectiveMonthYear.month);
        const match = findMatchingSheetName(primaryWorkbook.info.sheetNames, canonical, true);
        if (match) return { found: true, label: match, external: false };
      }

      if (previousWorkbook && isDateInWorkbookMonth(dt, prevWbYear, prevWbMonth)) {
        const canonical = getCanonicalSheetForDate(dt, prevWbYear, prevWbMonth);
        const match = findMatchingSheetName(previousWorkbook.info.sheetNames, canonical, true);
        if (match) return { found: true, label: `${match} (mes ant.)`, external: false };
      }

      const fallbackLabel = getCanonicalSheetForDate(dt, effectiveMonthYear.year, effectiveMonthYear.month);
      return { found: false, label: fallbackLabel, external: !inPrimary };
    };

    const needsPrevMonthFile = dateResolution.productionPlans.some((p) =>
      p.historicalDates.some((h) => {
        const status = checkDate(h.isoDate);
        return !status.found && status.external;
      }),
    );

    return { checkDate, needsPrevMonthFile };
  }, [dateResolution, primaryWorkbook, previousWorkbook, effectiveMonthYear, isMonthMismatch]);

  const alignDateToMonthYear = (targetYear: number, targetMonth: number) => {
    const current = checklistDate ? parseIsoDate(checklistDate) : new Date();
    const maxDay = getLastDayOfMonth(targetYear, targetMonth);
    const safeDay = Math.min(current.getDate(), maxDay);
    const aligned = new Date(targetYear, targetMonth - 1, safeDay, 12, 0, 0);
    setChecklistDate(formatIsoDate(aligned));
    setIssue(null);
    setSuccessMessage(null);
  };

  const handleLoadPrimaryFile = async (file: File) => {
    setReadingFile(true);
    setIssue(null);
    setSuccessMessage(null);
    setCloudNotice(null);
    setAutoAlignedNotice(null);

    const { parsed, issue: fileIssue } = await parseExcelFile(file);
    setReadingFile(false);

    if (fileIssue || !parsed) {
      setPrimaryWorkbook(null);
      setIssue(
        fileIssue ?? {
          code: 'PARSE_ERROR',
          title: 'Error al leer el archivo',
          message: 'No se pudo interpretar el archivo Excel seleccionado.',
        },
      );
      return;
    }

    setPrimaryWorkbook(parsed);
    const detMonth = parsed.info.detectedMonth;
    const detYear = parsed.info.detectedYear;
    setMonthOverride(detMonth ?? '');
    setYearOverride(detYear ?? '');

    // Automatically align calendar to the workbook's month/year if they differ
    if (detMonth && checklistDate) {
      const sel = parseIsoDate(checklistDate);
      const targetYear = detYear ?? sel.getFullYear();
      if (sel.getMonth() + 1 !== detMonth || (detYear && sel.getFullYear() !== detYear)) {
        const maxDay = getLastDayOfMonth(targetYear, detMonth);
        const safeDay = Math.min(sel.getDate(), maxDay);
        const aligned = new Date(targetYear, detMonth - 1, safeDay, 12, 0, 0);
        setChecklistDate(formatIsoDate(aligned));
        setAutoAlignedNotice(
          `El archivo cargado corresponde a ${MONTH_NAMES_ES[detMonth - 1]} ${targetYear}. Se ajustó el calendario a ese mes.`,
        );
      }
    }
  };

  const handleLoadPreviousFile = async (file: File) => {
    setReadingPrevFile(true);
    setIssue(null);

    const { parsed, issue: fileIssue } = await parseExcelFile(file);
    setReadingPrevFile(false);

    if (fileIssue || !parsed) {
      setPreviousWorkbook(null);
      setIssue(
        fileIssue ?? {
          code: 'PARSE_ERROR',
          title: 'Error al leer el archivo del mes anterior',
          message: 'No se pudo interpretar el archivo Excel del mes anterior.',
        },
      );
      return;
    }

    setPreviousWorkbook(parsed);
  };

  const handlePrimaryInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleLoadPrimaryFile(file);
    e.target.value = '';
  };

  const handlePrevInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleLoadPreviousFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleLoadPrimaryFile(file);
  };

  const handleGenerateChecklist = async () => {
    setIssue(null);
    setSuccessMessage(null);
    setCloudNotice(null);

    if (!primaryWorkbook) {
      setIssue({
        code: 'NO_FILE',
        title: 'Archivo Excel requerido',
        message: 'Por favor, adjunte la hoja de producción (.xlsx o .xls) antes de generar el checklist.',
      });
      return;
    }

    if (!checklistDate) {
      setIssue({
        code: 'NO_DATE',
        title: 'Fecha requerida',
        message: 'Seleccione la fecha para la cual desea generar el checklist.',
      });
      return;
    }

    setIsProcessing(true);
    setProgress({ percent: 5, stage: 'Iniciando procesamiento en memoria...' });

    try {
      const outcome = await processProductionChecklist({
        primaryWorkbook,
        previousWorkbook,
        checklistDateIso: checklistDate,
        workbookMonthOverride: typeof monthOverride === 'number' ? monthOverride : null,
        workbookYearOverride: typeof yearOverride === 'number' ? yearOverride : null,
        onProgress: (p) => setProgress(p),
      });

      if (!outcome.ok || !outcome.result) {
        setIsProcessing(false);
        setProgress({ percent: 0, stage: '' });
        if (outcome.issue?.needsPreviousMonthFile) {
          setShowPrevUploader(true);
        }
        setIssue(
          outcome.issue ?? {
            code: 'PARSE_ERROR',
            title: 'Error durante el procesamiento',
            message: 'No se pudo completar el checklist.',
          },
        );
        return;
      }

      const result = outcome.result;
      setGeneratedResult(result);
      setGeneratedCloudSynced(false);
      setSuccessMessage('¡Listo! Checklist generado exitosamente.');
      setReadyToast(`Listo · ${result.fileName}`);

      // Smoothly scroll down to reveal the generated checklist card
      window.setTimeout(() => {
        generatedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 180);

      // Always persist to shared Firebase history
      setProgress({ percent: 95, stage: 'Guardando checklist en la nube...' });
      try {
        const saveStatus = await saveChecklistToCloud(result);
        setGeneratedCloudSynced(true);
        if (saveStatus.storageWarning) {
          setCloudNotice(saveStatus.storageWarning);
        } else {
          setCloudNotice('Sincronizado en Firestore y Firebase Storage entre todos los dispositivos.');
        }
      } catch (cloudErr) {
        setCloudNotice(
          `El checklist se generó correctamente y puede descargarlo ahora, pero ocurrió un problema al guardar en Firebase: ${
            cloudErr instanceof Error ? cloudErr.message : 'Verifique conexión o permisos.'
          }`,
        );
      }
    } catch (error) {
      setIssue({
        code: 'PARSE_ERROR',
        title: 'Error al generar el checklist',
        message:
          error instanceof Error
            ? `Ocurrió un error inesperado: ${error.message}`
            : 'No se pudo completar la generación del archivo Excel.',
      });
    } finally {
      setIsProcessing(false);
      setProgress({ percent: 0, stage: '' });
    }
  };

  const handleOpenPreviewGenerated = () => {
    if (!generatedResult) return;
    setPreview({
      isOpen: true,
      fileName: generatedResult.fileName,
      generationDateDisplay: generatedResult.generationDateDisplay,
      productionDatesDisplay: generatedResult.productionDatesDisplay,
      productionSheets: generatedResult.productionSheets,
      historicalSheetsChecked: generatedResult.historicalSheetsChecked,
      rows: generatedResult.rows,
      excludedLots: generatedResult.excludedLots,
      totalProducts: generatedResult.totalProducts,
      totalLots: generatedResult.totalLots,
      excludedDuplicatesCount: generatedResult.excludedDuplicatesCount,
      loading: false,
      localResult: generatedResult,
    });
  };

  const handleOpenPreviewRecord = async (record: ChecklistRecord) => {
    setPreview({
      isOpen: true,
      fileName: record.fileName,
      generationDateDisplay: record.generationDateDisplay,
      productionDatesDisplay: record.productionDatesDisplay,
      productionSheets: record.productionSheets,
      historicalSheetsChecked: record.historicalSheetsChecked,
      rows: [],
      totalProducts: record.totalProducts,
      totalLots: record.totalLots,
      excludedDuplicatesCount: record.excludedDuplicatesCount,
      loading: true,
      sourceRecord: record,
    });

    try {
      const rows = await loadChecklistRowsFromCloud(record.id);
      setPreview((prev) =>
        prev && prev.sourceRecord?.id === record.id
          ? { ...prev, rows, loading: false }
          : prev,
      );
    } catch {
      setPreview(null);
      setSyncError('No se pudo cargar la vista previa desde Firebase.');
    }
  };

  const handleDownloadGenerated = () => {
    if (!generatedResult) return;
    triggerBlobDownload(generatedResult.excelBlob, generatedResult.fileName);
  };

  const handleDownloadRecord = async (record: ChecklistRecord) => {
    setDownloadingId(record.id);
    setSyncError(null);
    try {
      const blob = await getChecklistDownloadBlob(record);
      triggerBlobDownload(blob, record.fileName);
    } catch {
      setSyncError(`No se pudo descargar el archivo ${record.fileName}. Intente nuevamente.`);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);

    try {
      if (deleteTarget.record) {
        await deleteChecklistFromCloud(deleteTarget.record);
        if (generatedResult?.checklistId === deleteTarget.record.id) {
          setGeneratedResult(null);
          setSuccessMessage(null);
          setCloudNotice(null);
        }
      } else if (deleteTarget.isCurrentGenerated) {
        if (generatedCloudSynced && generatedResult) {
          const matchingRecord = historyRecords.find((r) => r.id === generatedResult.checklistId);
          if (matchingRecord) {
            await deleteChecklistFromCloud(matchingRecord);
          }
        }
        setGeneratedResult(null);
        setSuccessMessage(null);
        setCloudNotice(null);
      }
      setDeleteTarget(null);
    } catch {
      setSyncError('No se pudo eliminar el registro de Firebase. Intente nuevamente.');
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const prevMonthInfo = getPreviousMonth(effectiveMonthYear.year, effectiveMonthYear.month);

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* Corporate green top horizontal line */}
      <div className="h-1.5 w-full bg-[#007A33]" />

      {/* Clean single-row header (no login required) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-[72px] max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          <a href="#generador" className="whitespace-nowrap shrink-0" aria-label="Ingredion inicio">
            <IngredionLogo />
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600 sm:gap-8">
            <a
              href="#generador"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#005C26]"
            >
              Generador
            </a>
            <a
              href="#historial"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#005C26]"
            >
              Historial
            </a>
            <a
              href="#importante"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#005C26]"
            >
              Reglas
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-20 pt-10 sm:px-6 lg:px-8">
        {/* Hero Heading */}
        <section id="generador" className="scroll-mt-24 pb-10 text-center sm:text-left">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#007A33]">
            Aseguramiento de la Calidad
          </p>
          <h1 className="mt-2 max-w-3xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
            Bienvenido al Generador de Checklist
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-600">
            Automatiza la identificación de productos y lotes pendientes de revisión para su
            liberación.
          </p>
        </section>

        {/* Main 2-step workflow */}
        <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
          {/* Step 1: Upload Excel */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  1. Adjuntar hoja de producción
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Por favor, adjunte la hoja de producción
                </p>
              </div>
              {primaryWorkbook && (
                <button
                  type="button"
                  onClick={() => {
                    setPrimaryWorkbook(null);
                    setMonthOverride('');
                    setYearOverride('');
                    setAutoAlignedNotice(null);
                    setShowPrevUploader(false);
                    setPreviousWorkbook(null);
                    setIssue(null);
                  }}
                  className="text-xs font-medium text-slate-500 transition-colors hover:text-red-600 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Quitar archivo
                </button>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handlePrimaryInputChange}
              className="hidden"
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`mt-5 flex min-h-[176px] flex-col items-center justify-center rounded-lg border-2 border-dashed px-5 py-8 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-[#007A33] bg-[#EFF7F2]'
                  : primaryWorkbook
                  ? 'border-[#007A33]/40 bg-[#EFF7F2]/60 hover:bg-[#EFF7F2]'
                  : 'border-slate-300 bg-slate-50/50 hover:border-[#007A33]/60 hover:bg-[#EFF7F2]/40'
              }`}
            >
              {readingFile ? (
                <>
                  <Loader2 className="mb-3 h-8 w-8 animate-spin text-[#007A33]" />
                  <p className="text-sm font-semibold text-slate-800">
                    Analizando hojas de producción...
                  </p>
                </>
              ) : primaryWorkbook ? (
                <>
                  <CheckCircle2 className="mb-2.5 h-8 w-8 text-[#007A33]" />
                  <p className="max-w-full truncate font-mono text-xs font-semibold text-[#005C26]">
                    {primaryWorkbook.info.fileName}
                  </p>
                  <p className="mt-1.5 text-xs text-slate-600 tabular-nums">
                    {formatFileSize(primaryWorkbook.info.fileSizeBytes)}
                    <span className="mx-1.5 text-slate-300">·</span>
                    {primaryWorkbook.info.dailySheetsDetected.length} hojas diarias detectadas
                    {(primaryWorkbook.info.has01A || primaryWorkbook.info.has01B) && (
                      <>
                        <span className="mx-1.5 text-slate-300">·</span>
                        Incluye {primaryWorkbook.info.has01A ? '01A' : ''}
                        {primaryWorkbook.info.has01A && primaryWorkbook.info.has01B ? ' y ' : ''}
                        {primaryWorkbook.info.has01B ? '01B' : ''}
                      </>
                    )}
                  </p>
                  <p className="mt-3 text-xs font-medium text-[#007A33] underline-offset-2 hover:underline">
                    Haga clic o arrastre otro archivo para reemplazar
                  </p>
                </>
              ) : (
                <>
                  <Upload className="mb-3 h-8 w-8 text-slate-400" />
                  <p className="text-sm font-semibold text-slate-800">
                    Arrastre su archivo Excel aquí o haga clic para seleccionar
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Formatos admitidos: .xlsx y .xls (procesamiento en memoria sin modificar el
                    original)
                  </p>
                </>
              )}
            </div>

            {/* Reference month/year selector for 01A / 01B accuracy */}
            {primaryWorkbook && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600">
                    Mes del Parte Diario (para 01A / 01B):
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Mes del archivo Excel"
                      value={monthOverride === '' ? effectiveMonthYear.month : monthOverride}
                      onChange={(e) => {
                        setMonthOverride(Number(e.target.value));
                        setAutoAlignedNotice(null);
                        setIssue(null);
                      }}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-[#007A33] focus:outline-none cursor-pointer"
                    >
                      {MONTH_NAMES_ES.map((label, idx) => (
                        <option key={label} value={idx + 1}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      aria-label="Año del archivo Excel"
                      min={2026}
                      max={2040}
                      value={yearOverride === '' ? effectiveMonthYear.year : yearOverride}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (val >= 2026 && val <= 2100) {
                          setYearOverride(val);
                          setAutoAlignedNotice(null);
                          setIssue(null);
                        }
                      }}
                      className="w-20 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-medium text-slate-800 tabular-nums focus:border-[#007A33] focus:outline-none"
                    />
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  01A corresponde al último día de {MONTH_NAMES_ES[prevMonthInfo.month - 1]}{' '}
                  {prevMonthInfo.year}; 01B al día 1 de{' '}
                  {MONTH_NAMES_ES[effectiveMonthYear.month - 1]} {effectiveMonthYear.year}.
                </p>
              </div>
            )}

            {/* Early-month crossover uploader (ONLY shown when days 2-6 actually cross into previous month!) */}
            {primaryWorkbook &&
              !isMonthMismatch &&
              (sheetAvailability?.needsPrevMonthFile || showPrevUploader || previousWorkbook) && (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5">
                  <input
                    ref={prevFileInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handlePrevInputChange}
                    className="hidden"
                  />
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-amber-950">
                        Cruce de inicio de mes — Adjuntar archivo de{' '}
                        {MONTH_NAMES_ES[prevMonthInfo.month - 1]} {prevMonthInfo.year}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900/80">
                        Solo se requiere cuando elige una fecha de inicio de mes (días 2 al 6) y
                        la revisión de los 5 días anteriores retrocede al mes previo.
                      </p>
                    </div>
                    {previousWorkbook ? (
                      <button
                        type="button"
                        onClick={() => setPreviousWorkbook(null)}
                        className="text-xs font-medium text-red-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Quitar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => prevFileInputRef.current?.click()}
                        disabled={readingPrevFile}
                        className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:border-[#007A33] hover:text-[#005C26] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {readingPrevFile ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Upload className="h-3.5 w-3.5" />
                        )}
                        Adjuntar
                      </button>
                    )}
                  </div>
                  {previousWorkbook && (
                    <p className="mt-2 truncate font-mono text-[11px] font-medium text-[#005C26]">
                      Cargado: {previousWorkbook.info.fileName} (
                      {previousWorkbook.info.dailySheetsDetected.length} hojas diarias)
                    </p>
                  )}
                </div>
              )}
          </section>

          {/* Step 2: Date selection */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-bold text-slate-900">
              2. Seleccionar fecha del checklist
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Seleccione la fecha para la cual desea generar el checklist
            </p>

            <div className="mt-5">
              <label
                htmlFor="checklist-date-input"
                className="mb-1.5 block text-xs font-semibold text-slate-700"
              >
                Fecha de emisión del checklist
              </label>
              <div className="relative">
                <Calendar className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#007A33]" />
                <input
                  id="checklist-date-input"
                  type="date"
                  min="2026-01-01"
                  value={checklistDate}
                  onChange={(e) => {
                    setChecklistDate(e.target.value);
                    setAutoAlignedNotice(null);
                    setIssue(null);
                    setSuccessMessage(null);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 font-mono text-sm font-medium text-slate-900 tabular-nums focus:border-[#007A33] focus:outline-none focus:ring-2 focus:ring-[#007A33]/20"
                />
              </div>

              {autoAlignedNotice && (
                <p className="mt-2 text-xs font-medium text-[#005C26]">
                  {autoAlignedNotice}
                </p>
              )}

              {isMonthMismatch && primaryWorkbook && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                  <span>
                    El archivo es de{' '}
                    <strong>
                      {MONTH_NAMES_ES[effectiveMonthYear.month - 1]} {effectiveMonthYear.year}
                    </strong>
                    , pero la fecha elegida está en otro mes.
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      alignDateToMonthYear(effectiveMonthYear.year, effectiveMonthYear.month)
                    }
                    className="rounded-md bg-[#007A33] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#005C26] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cambiar a {MONTH_NAMES_ES[effectiveMonthYear.month - 1]} {effectiveMonthYear.year}
                  </button>
                </div>
              )}
            </div>

            {dateResolution && (
              <div className="mt-5 space-y-4 border-t border-slate-100 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    {dateResolution.checklistDayName} {dateResolution.checklistDateDisplay}
                  </span>
                  <span className="font-medium text-[#005C26]">
                    {dateResolution.isMonday
                      ? 'Regla de lunes: 2 días anteriores'
                      : 'Regla general: 1 día anterior'}
                  </span>
                </div>

                <div className="space-y-3">
                  {dateResolution.productionPlans.map((plan) => {
                    const prodStatus = sheetAvailability?.checkDate(plan.isoDate);
                    return (
                      <div
                        key={plan.isoDate}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-900">
                            Producción: {plan.dayName}{' '}
                            <span className="font-mono tabular-nums">{plan.displayDate}</span>
                          </p>
                          <span
                            className={`font-mono text-xs font-semibold ${
                              !prodStatus
                                ? 'text-slate-600'
                                : prodStatus.found
                                ? 'text-[#005C26]'
                                : 'text-red-600'
                            }`}
                          >
                            Hoja {prodStatus ? prodStatus.label : plan.expectedSheet}
                            {prodStatus && (prodStatus.found ? ' · OK' : ' · Faltante')}
                          </span>
                        </div>

                        <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
                          <span className="font-medium text-slate-700">
                            Verificación histórica (5 días):{' '}
                          </span>
                          {plan.historicalDates.map((h, i) => {
                            const hStatus = sheetAvailability?.checkDate(h.isoDate);
                            return (
                              <span key={h.isoDate}>
                                <span
                                  className={`font-mono tabular-nums ${
                                    hStatus && !hStatus.found ? 'font-semibold text-red-600' : ''
                                  }`}
                                >
                                  {hStatus ? hStatus.label : h.expectedSheet}
                                </span>
                                {i < plan.historicalDates.length - 1 ? ', ' : ''}
                              </span>
                            );
                          })}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                  <span>Archivo a generar:</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {dateResolution.outputFileName}
                  </span>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Generate CTA & Progress / Alerts */}
        <div className="mt-8 flex flex-col items-center">
          <button
            type="button"
            onClick={() => void handleGenerateChecklist()}
            disabled={isProcessing || readingFile || readingPrevFile}
            className="inline-flex min-h-[48px] w-full max-w-sm items-center justify-center gap-2.5 rounded-lg bg-[#007A33] px-8 py-3 text-sm font-bold tracking-[0.04em] text-white transition-colors hover:bg-[#005C26] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007A33] focus-visible:ring-offset-2 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isProcessing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Generando checklist...
              </>
            ) : (
              'GENERAR CHECKLIST'
            )}
          </button>

          {isProcessing && (
            <div className="mt-4 w-full max-w-md">
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-[#007A33] transition-transform duration-300"
                  style={{ width: `${Math.max(8, progress.percent)}%` }}
                />
              </div>
              <p className="mt-2 text-center text-xs font-medium text-slate-600">
                {progress.stage || 'Generando checklist...'}
              </p>
            </div>
          )}

          {issue && (
            <div className="mt-6 w-full rounded-xl border border-red-200 bg-red-50/70 px-5 py-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-5 w-5 text-red-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-red-900">{issue.title}</h3>
                  <p className="mt-1 text-sm text-red-800">{issue.message}</p>
                  {issue.code === 'MONTH_MISMATCH' && (
                    <button
                      type="button"
                      onClick={() =>
                        alignDateToMonthYear(effectiveMonthYear.year, effectiveMonthYear.month)
                      }
                      className="mt-3 rounded-lg bg-[#007A33] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#005C26] cursor-pointer"
                    >
                      Cambiar fecha a {MONTH_NAMES_ES[effectiveMonthYear.month - 1]}{' '}
                      {effectiveMonthYear.year}
                    </button>
                  )}
                  {issue.missingSheets && issue.missingSheets.length > 0 && (
                    <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-red-900">
                      {issue.missingSheets.map((m) => (
                        <li key={`${m.role}-${m.isoDate}`} className="tabular-nums">
                          {m.role === 'production' ? 'Producción' : 'Histórica'}: hoja{' '}
                          <strong>{m.expectedSheet}</strong> ({m.displayDate})
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {successMessage && (
            <div className="mt-6 w-full rounded-xl border border-[#C4DFCE] bg-[#EFF7F2] px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-[#007A33] shrink-0" />
                  <p className="text-sm font-bold text-[#005C26]">{successMessage}</p>
                </div>
                {cloudNotice && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <Cloud className="h-3.5 w-3.5 text-[#007A33] shrink-0" />
                    {cloudNotice}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Section 8: Checklist generado */}
        {generatedResult && (
          <section ref={generatedSectionRef} className="mt-10 scroll-mt-28">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Checklist generado
            </h2>

            <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="h-1 w-full bg-[#007A33]" />
              <div className="flex flex-col justify-between gap-6 p-6 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <FileSpreadsheet className="h-6 w-6 text-[#007A33] shrink-0" />
                    <h3 className="truncate font-mono text-lg font-bold text-slate-900">
                      {generatedResult.fileName}
                    </h3>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4">
                    <div>
                      <p className="text-xs text-slate-500">Fecha de generación</p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {generatedResult.generationDateDisplay}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Fecha(s) de producción</p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {generatedResult.productionDatesDisplay}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Total de productos</p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {generatedResult.totalProducts}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Total de lotes válidos</p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-[#005C26] tabular-nums">
                        {generatedResult.totalLots}
                      </p>
                    </div>
                  </div>

                  <p className="mt-4 text-xs text-slate-500">
                    <span>Hojas procesadas: {generatedResult.productionSheets.join(', ')}</span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span>
                      Duplicados excluidos por historial (5 días):{' '}
                      <strong className="tabular-nums text-slate-700">
                        {generatedResult.excludedDuplicatesCount}
                      </strong>
                    </span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span>
                      Consolidados entre turnos:{' '}
                      <strong className="tabular-nums text-slate-700">
                        {generatedResult.intraProductConsolidatedCount}
                      </strong>
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleOpenPreviewGenerated}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 transition-colors hover:border-[#007A33] hover:text-[#005C26] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Eye className="h-4 w-4" />
                    Vista previa
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadGenerated}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#007A33] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#005C26] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    Descargar
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDeleteTarget({
                        isCurrentGenerated: true,
                        fileName: generatedResult.fileName,
                      })
                    }
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-600 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                    Eliminar
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Section 9: Historial de checklist */}
        <HistorySection
          records={historyRecords}
          loading={historyLoading}
          syncError={syncError}
          downloadingId={downloadingId}
          selectedMonthKey={historyMonthKey}
          onSelectMonthKey={setHistoryMonthKey}
          onPreview={(rec) => void handleOpenPreviewRecord(rec)}
          onDownload={(rec) => void handleDownloadRecord(rec)}
          onDeleteRequest={(rec) =>
            setDeleteTarget({ record: rec, fileName: rec.fileName })
          }
        />

        {/* Section 11: Nota informativa */}
        <section
          id="importante"
          className="mt-14 scroll-mt-24 rounded-xl border border-[#C4DFCE] bg-[#EFF7F2]/70 px-6 py-5"
        >
          <div className="flex items-start gap-3">
            <Info className="mt-0.5 h-5 w-5 text-[#007A33] shrink-0" />
            <div>
              <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[#005C26]">
                IMPORTANTE
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                El checklist se genera considerando la producción del día anterior a la fecha
                seleccionada. Para los días lunes, se consideran los dos días anteriores (sábado y
                domingo). Adicionalmente, se realiza una verificación histórica de hasta cinco días
                anteriores para evitar la repetición de lotes que ya hayan sido considerados en
                checklists previos.
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Modals */}
      {preview && (
        <ChecklistPreviewModal
          isOpen={preview.isOpen}
          onClose={() => setPreview(null)}
          fileName={preview.fileName}
          generationDateDisplay={preview.generationDateDisplay}
          productionDatesDisplay={preview.productionDatesDisplay}
          productionSheets={preview.productionSheets}
          historicalSheetsChecked={preview.historicalSheetsChecked}
          rows={preview.rows}
          excludedLots={preview.excludedLots}
          totalProducts={preview.totalProducts}
          totalLots={preview.totalLots}
          excludedDuplicatesCount={preview.excludedDuplicatesCount}
          loading={preview.loading}
          downloading={
            preview.sourceRecord ? downloadingId === preview.sourceRecord.id : false
          }
          onDownload={() => {
            if (preview.localResult) {
              triggerBlobDownload(preview.localResult.excelBlob, preview.localResult.fileName);
            } else if (preview.sourceRecord) {
              void handleDownloadRecord(preview.sourceRecord);
            }
          }}
        />
      )}

      <DeleteConfirmModal
        isOpen={Boolean(deleteTarget)}
        fileName={deleteTarget?.fileName ?? ''}
        deleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      {readyToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 rounded-xl border border-[#007A33]/25 bg-[#005C26] px-5 py-3 text-sm font-semibold text-white shadow-lg"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 text-[#A7E3B8]" />
          <span>{readyToast}</span>
        </div>
      )}
    </div>
  );
}
