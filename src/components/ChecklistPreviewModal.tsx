import { useMemo, useState } from 'react';
import { Download, Loader2, Search, X } from 'lucide-react';
import { ChecklistRow, ExcludedLotDetail } from '../types/checklist';

interface ChecklistPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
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
  loading?: boolean;
  onDownload: () => void;
  downloading?: boolean;
}

export function ChecklistPreviewModal({
  isOpen,
  onClose,
  fileName,
  generationDateDisplay,
  productionDatesDisplay,
  productionSheets,
  historicalSheetsChecked,
  rows,
  excludedLots,
  totalProducts,
  totalLots,
  excludedDuplicatesCount,
  loading = false,
  onDownload,
  downloading = false,
}: ChecklistPreviewModalProps) {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'valid' | 'excluded'>('valid');

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.sapCode.toLowerCase().includes(q) ||
        r.product.toLowerCase().includes(q) ||
        r.lot.toLowerCase().includes(q),
    );
  }, [rows, search]);

  const filteredExcluded = useMemo(() => {
    if (!excludedLots) return [];
    const q = search.trim().toLowerCase();
    if (!q) return excludedLots;
    return excludedLots.filter(
      (r) =>
        r.sapCode.toLowerCase().includes(q) ||
        r.product.toLowerCase().includes(q) ||
        r.lot.toLowerCase().includes(q),
    );
  }, [excludedLots, search]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa de ${fileName}`}
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Top corporate line */}
        <div className="h-1 w-full bg-[#007A33]" />

        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold text-slate-900">{fileName}</h2>
            <p className="mt-1 text-xs text-slate-600">
              <span>Generado: {generationDateDisplay}</span>
              <span className="mx-2 text-slate-300">·</span>
              <span>Producción: {productionDatesDisplay}</span>
              <span className="mx-2 text-slate-300">·</span>
              <span>Hojas: {productionSheets.join(', ')}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDownload}
              disabled={downloading || loading}
              className="inline-flex items-center gap-2 rounded-lg bg-[#007A33] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#005C26] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {downloading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Descargar Excel
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar vista previa"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Summary & Search bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 bg-slate-50/70 px-6 py-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <span>
              Productos: <strong className="tabular-nums text-slate-900">{totalProducts}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>
              Lotes válidos: <strong className="tabular-nums text-[#005C26]">{totalLots}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>
              Excluidos por historial:{' '}
              <strong className="tabular-nums text-slate-900">{excludedDuplicatesCount}</strong>
            </span>
            {historicalSheetsChecked.length > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-500">
                  Verificado vs hojas: {historicalSheetsChecked.join(', ')}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3">
            {excludedLots && excludedLots.length > 0 && (
              <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('valid')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'valid'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Válidos ({rows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('excluded')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'excluded'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Excluidos ({excludedLots.length})
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar SAP, producto o lote..."
                className="w-56 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#007A33] focus:outline-none focus:ring-2 focus:ring-[#007A33]/15"
              />
            </div>
          </div>
        </div>

        {/* Table viewport */}
        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 text-slate-500">
              <Loader2 className="mb-3 h-7 w-7 animate-spin text-[#007A33]" />
              <p className="text-sm font-medium">Cargando contenido del checklist...</p>
            </div>
          ) : activeTab === 'valid' ? (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#005C26] text-xs font-semibold text-white">
                <tr>
                  <th className="w-16 px-4 py-3 text-center">N°</th>
                  <th className="w-44 px-4 py-3">CÓDIGO SAP</th>
                  <th className="px-4 py-3">PRODUCTO</th>
                  <th className="w-48 px-4 py-3 text-center">LOTE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-12 text-center text-sm text-slate-500">
                      No se encontraron registros que coincidan con la búsqueda.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row, idx) => (
                    <tr
                      key={`${row.num}-${row.sapCode}-${row.lot}`}
                      className={idx % 2 === 1 ? 'bg-slate-50/60 hover:bg-[#EFF7F2]/60' : 'bg-white hover:bg-[#EFF7F2]/60'}
                    >
                      <td className="px-4 py-2.5 text-center font-mono text-xs text-slate-500 tabular-nums">
                        {row.num}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-800 tabular-nums">
                        {row.sapCode}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium text-slate-900">
                        {row.product}
                      </td>
                      <td className="px-4 py-2.5 text-center font-mono text-xs font-semibold text-[#005C26] tabular-nums">
                        {row.lot}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-800 text-xs font-semibold text-white">
                <tr>
                  <th className="px-4 py-3">CÓDIGO SAP</th>
                  <th className="px-4 py-3">PRODUCTO</th>
                  <th className="px-4 py-3 text-center">LOTE</th>
                  <th className="px-4 py-3">ORIGEN</th>
                  <th className="px-4 py-3">DUPLICADO EN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredExcluded.map((item, idx) => (
                  <tr
                    key={`${item.sapCode}-${item.lot}-${idx}`}
                    className={idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'}
                  >
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700 tabular-nums">
                      {item.sapCode}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-800">{item.product}</td>
                    <td className="px-4 py-2.5 text-center font-mono text-xs font-medium text-amber-800 tabular-nums">
                      {item.lot}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600 tabular-nums">
                      Hoja {item.sourceSheet} ({item.sourceDate})
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600 tabular-nums">
                      Hoja {item.matchedHistoricalSheet} ({item.matchedHistoricalDate})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
