import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Calendar,
  Download,
  Eye,
  FileSpreadsheet,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { ChecklistRecord } from '../types/checklist';
import { MONTH_NAMES_ES } from '../lib/dateRules';

interface HistorySectionProps {
  records: ChecklistRecord[];
  loading: boolean;
  syncError: string | null;
  downloadingId: string | null;
  selectedMonthKey: string | null; // null = recent latest 100, 'YYYY-MM' = exact Firestore month query
  onSelectMonthKey: (monthKey: string | null) => void;
  onPreview: (record: ChecklistRecord) => void;
  onDownload: (record: ChecklistRecord) => void;
  onDeleteRequest: (record: ChecklistRecord) => void;
}

const MIN_YEAR = 2026;
const CURRENT_YEAR = Math.max(new Date().getFullYear(), MIN_YEAR);

export function HistorySection({
  records,
  loading,
  syncError,
  downloadingId,
  selectedMonthKey,
  onSelectMonthKey,
  onPreview,
  onDownload,
  onDeleteRequest,
}: HistorySectionProps) {
  const [exactDateFilter, setExactDateFilter] = useState(''); // YYYY-MM-DD
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  const selectedYear = selectedMonthKey
    ? Math.max(Number(selectedMonthKey.slice(0, 4)), MIN_YEAR)
    : CURRENT_YEAR;
  const selectedMonth = selectedMonthKey
    ? Number(selectedMonthKey.slice(5, 7))
    : 0; // 0 = recent mode

  const yearOptions = useMemo(() => {
    const set = new Set<number>();
    const maxYear = Math.max(CURRENT_YEAR + 5, 2031);
    for (let y = MIN_YEAR; y <= maxYear; y++) {
      set.add(y);
    }
    records.forEach((r) => {
      const y = Number(r.generationMonth?.slice(0, 4));
      if (y >= MIN_YEAR && y <= 2100) set.add(y);
    });
    if (selectedYear >= MIN_YEAR && selectedYear <= 2100) set.add(selectedYear);
    return Array.from(set).sort((a, b) => a - b);
  }, [records, selectedYear]);

  const filteredRecords = useMemo(() => {
    const list = records.filter((r) => {
      if (!exactDateFilter) return true;
      return r.generationDate === exactDateFilter;
    });

    list.sort((a, b) => {
      const cmp = a.generationDate.localeCompare(b.generationDate);
      if (cmp !== 0) return sortOrder === 'desc' ? -cmp : cmp;
      const aSec = a.createdAt?.seconds ?? 0;
      const bSec = b.createdAt?.seconds ?? 0;
      return sortOrder === 'desc' ? bSec - aSec : aSec - bSec;
    });

    return list;
  }, [records, exactDateFilter, sortOrder]);

  const handleExactDateChange = (isoDate: string) => {
    setExactDateFilter(isoDate);
    if (isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
      const ym = isoDate.slice(0, 7);
      if (ym !== selectedMonthKey) {
        onSelectMonthKey(ym);
      }
    }
  };

  const handleMonthSelectChange = (monthNum: number) => {
    setExactDateFilter('');
    if (monthNum === 0) {
      onSelectMonthKey(null);
      return;
    }
    const mm = String(monthNum).padStart(2, '0');
    onSelectMonthKey(`${selectedYear}-${mm}`);
  };

  const handleYearSelectChange = (yearNum: number) => {
    setExactDateFilter('');
    if (selectedMonth === 0) {
      const defaultMonth =
        yearNum === new Date().getFullYear() ? new Date().getMonth() + 1 : 1;
      onSelectMonthKey(`${yearNum}-${String(defaultMonth).padStart(2, '0')}`);
      return;
    }
    onSelectMonthKey(`${yearNum}-${String(selectedMonth).padStart(2, '0')}`);
  };

  const activePeriodLabel = selectedMonthKey
    ? `${MONTH_NAMES_ES[selectedMonth - 1]} ${selectedYear}`
    : 'los registros más recientes';

  return (
    <section id="historial" className="scroll-mt-24 pt-12">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Historial de checklist
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Consulta cualquier mes directamente desde la base de datos en la nube, sin perder
            registros antiguos.
          </p>
        </div>

        {/* Always-visible server-side Month & Year filter + calendar picker */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex items-center">
            <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#007A33]" />
            <input
              type="date"
              min="2026-01-01"
              value={exactDateFilter}
              onChange={(e) => handleExactDateChange(e.target.value)}
              aria-label="Seleccionar fecha exacta en calendario"
              className="rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 font-mono text-xs font-medium text-slate-800 tabular-nums focus:border-[#007A33] focus:outline-none focus:ring-2 focus:ring-[#007A33]/15 cursor-pointer"
            />
            {exactDateFilter && (
              <button
                type="button"
                onClick={() => setExactDateFilter('')}
                title="Quitar filtro de día"
                aria-label="Quitar filtro de día"
                className="ml-1 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            value={selectedMonth}
            onChange={(e) => handleMonthSelectChange(Number(e.target.value))}
            aria-label="Filtrar historial por mes"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#007A33] focus:outline-none focus:ring-2 focus:ring-[#007A33]/15 cursor-pointer"
          >
            <option value={0}>Más recientes (100)</option>
            {MONTH_NAMES_ES.map((label, idx) => (
              <option key={label} value={idx + 1}>
                {label}
              </option>
            ))}
          </select>

          <select
            value={selectedYear}
            onChange={(e) => handleYearSelectChange(Number(e.target.value))}
            aria-label="Filtrar historial por año"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-medium text-slate-700 tabular-nums focus:border-[#007A33] focus:outline-none focus:ring-2 focus:ring-[#007A33]/15 cursor-pointer"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowDownUp className="h-3.5 w-3.5 text-slate-500" />
            {sortOrder === 'desc' ? 'Más recientes' : 'Más antiguos'}
          </button>
        </div>
      </div>

      {/* Period indicator & quick reset */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Mostrando{' '}
          <strong className="font-mono tabular-nums text-slate-800">
            {filteredRecords.length}
          </strong>{' '}
          registro(s) de{' '}
          <strong className="text-slate-700">
            {exactDateFilter
              ? `${exactDateFilter.slice(8, 10)}/${exactDateFilter.slice(5, 7)}/${exactDateFilter.slice(0, 4)}`
              : activePeriodLabel}
          </strong>
          {!selectedMonthKey && !exactDateFilter && records.length >= 100 && (
            <span className="ml-1.5 text-slate-500">
              · Seleccione una fecha o mes/año para consultar registros anteriores.
            </span>
          )}
        </span>
        {(selectedMonthKey || exactDateFilter) && (
          <button
            type="button"
            onClick={() => {
              onSelectMonthKey(null);
              setExactDateFilter('');
            }}
            className="font-medium text-[#007A33] hover:underline cursor-pointer"
          >
            Volver a más recientes
          </button>
        )}
      </div>

      {syncError && (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {syncError}
        </div>
      )}

      {loading ? (
        <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="space-y-3 p-6">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-10 animate-pulse rounded-md bg-slate-100" />
            ))}
          </div>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="mt-4 rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <FileSpreadsheet className="mx-auto mb-3 h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-slate-700">
            {selectedMonthKey
              ? `No hay checklists guardados en ${activePeriodLabel}.`
              : records.length === 0
              ? 'Aún no hay checklists registrados en el historial.'
              : 'No se encontraron checklists para el texto buscado.'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {selectedMonthKey
              ? 'Pruebe eligiendo otro mes o año, o vuelva a "Más recientes".'
              : records.length === 0
              ? 'Cuando genere su primer checklist, aparecerá aquí sincronizado automáticamente entre todos los dispositivos.'
              : 'Pruebe limpiando el buscador por fecha.'}
          </p>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[740px] border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="px-5 py-3.5">Fecha de generación</th>
                <th className="px-5 py-3.5">Fecha de producción</th>
                <th className="px-5 py-3.5">Nombre del archivo</th>
                <th className="px-5 py-3.5 text-center">Cantidad de lotes</th>
                <th className="px-5 py-3.5 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredRecords.map((record) => (
                <tr
                  key={record.id}
                  className="transition-colors hover:bg-[#EFF7F2]/50"
                >
                  <td className="px-5 py-3.5 font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                    {record.generationDateDisplay}
                  </td>
                  <td className="px-5 py-3.5 text-xs text-slate-700 tabular-nums">
                    <span>{record.productionDatesDisplay}</span>
                    <span className="ml-2 text-slate-400">
                      (hoja {record.productionSheets.join(', ')})
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-900 whitespace-nowrap">
                    {record.fileName}
                  </td>
                  <td className="px-5 py-3.5 text-center font-mono text-xs font-semibold text-[#005C26] tabular-nums">
                    {record.totalLots}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onPreview(record)}
                        title="Visualizar"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-[#007A33] hover:text-[#005C26] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Ver
                      </button>
                      <button
                        type="button"
                        onClick={() => onDownload(record)}
                        disabled={downloadingId === record.id}
                        title="Descargar"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-[#007A33] hover:text-[#005C26] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {downloadingId === record.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        Descargar
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRequest(record)}
                        title="Eliminar"
                        aria-label={`Eliminar ${record.fileName}`}
                        className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
