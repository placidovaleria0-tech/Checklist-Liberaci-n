import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  BLUEPRINT_LIMITS,
  ChecklistRecord,
  ChecklistRow,
  CompactChecklistRow,
  ProcessingResult,
} from '../types/checklist';
import { generateCorporateExcelBlob } from './excelProcessor';
import { db, handleFirestoreError, OperationType, storage } from './firebase';

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Real-time subscription to the shared checklist history.
 * - When `monthKey` (YYYY-MM) is provided, queries Firestore directly for that entire month
 *   so older months are ALWAYS reachable even with thousands of stored records.
 * - When omitted/'all', queries the latest `maxResults` records ordered by generationDate desc.
 * Uses single-field queries only (no composite index required).
 */
export function subscribeToChecklists(
  onUpdate: (records: ChecklistRecord[]) => void,
  onError: (message: string) => void,
  options?: { monthKey?: string | null; maxResults?: number },
): () => void {
  const path = 'checklists';
  const maxResults = options?.maxResults ?? 100;
  const monthKey = options?.monthKey && /^\d{4}-\d{2}$/.test(options.monthKey)
    ? options.monthKey
    : null;

  const q = monthKey
    ? query(
        collection(db, path),
        where('generationMonth', '==', monthKey),
        limit(Math.max(maxResults, 200)),
      )
    : query(
        collection(db, path),
        orderBy('generationDate', 'desc'),
        limit(maxResults),
      );

  return onSnapshot(
    q,
    (snapshot) => {
      const records: ChecklistRecord[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          fileName: String(data.fileName ?? ''),
          generationDate: String(data.generationDate ?? ''),
          generationDateDisplay: String(data.generationDateDisplay ?? ''),
          generationMonth: String(data.generationMonth ?? ''),
          productionDates: Array.isArray(data.productionDates) ? data.productionDates.map(String) : [],
          productionDatesDisplay: String(data.productionDatesDisplay ?? ''),
          productionSheets: Array.isArray(data.productionSheets) ? data.productionSheets.map(String) : [],
          historicalSheetsChecked: Array.isArray(data.historicalSheetsChecked)
            ? data.historicalSheetsChecked.map(String)
            : [],
          sourceFileName: String(data.sourceFileName ?? ''),
          totalProducts: Number(data.totalProducts ?? 0),
          totalLots: Number(data.totalLots ?? 0),
          excludedDuplicatesCount: Number(data.excludedDuplicatesCount ?? 0),
          intraProductConsolidatedCount: Number(data.intraProductConsolidatedCount ?? 0),
          storagePath: String(data.storagePath ?? ''),
          storageSynced: Boolean(data.storageSynced),
          createdAt: data.createdAt ?? null,
        };
      });

      // Default descending sort by generationDate, then createdAt seconds
      records.sort((a, b) => {
        const dateCmp = b.generationDate.localeCompare(a.generationDate);
        if (dateCmp !== 0) return dateCmp;
        const aSec = a.createdAt?.seconds ?? 0;
        const bSec = b.createdAt?.seconds ?? 0;
        return bSec - aSec;
      });

      onUpdate(records);
    },
    (error) => {
      onError(error instanceof Error ? error.message : 'No se pudo sincronizar el historial.');
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Already logged structured error info
      }
    },
  );
}

/**
 * Saves checklist metadata + chunked rows to Firestore atomically,
 * then uploads the binary Excel file to Firebase Storage.
 */
export async function saveChecklistToCloud(
  result: ProcessingResult,
): Promise<{ storageSynced: boolean; storageWarning?: string }> {
  const checklistId = result.checklistId;
  const storagePath = `checklists/${checklistId}/${result.fileName}`.slice(
    0,
    BLUEPRINT_LIMITS.STORAGE_PATH_MAX,
  );

  // Defensive blueprint clamping
  const productionDates = result.productionDates.slice(0, BLUEPRINT_LIMITS.PRODUCTION_DATES_MAX);
  const productionSheets = result.productionSheets.slice(0, BLUEPRINT_LIMITS.PRODUCTION_SHEETS_MAX);
  const historicalSheetsChecked = result.historicalSheetsChecked.slice(
    0,
    BLUEPRINT_LIMITS.HISTORICAL_SHEETS_MAX,
  );

  const batch = writeBatch(db);
  const parentRef = doc(db, 'checklists', checklistId);

  batch.set(parentRef, {
    id: checklistId,
    fileName: result.fileName.slice(0, BLUEPRINT_LIMITS.FILENAME_MAX),
    generationDate: result.generationDate,
    generationDateDisplay: result.generationDateDisplay,
    generationMonth: result.generationMonth,
    productionDates,
    productionDatesDisplay: result.productionDatesDisplay.slice(
      0,
      BLUEPRINT_LIMITS.PRODUCTION_DATES_DISPLAY_MAX,
    ),
    productionSheets,
    historicalSheetsChecked,
    sourceFileName: result.sourceFileName.slice(0, BLUEPRINT_LIMITS.SOURCE_FILENAME_MAX),
    totalProducts: Math.min(result.totalProducts, BLUEPRINT_LIMITS.COUNT_MAX),
    totalLots: Math.min(result.totalLots, BLUEPRINT_LIMITS.COUNT_MAX),
    excludedDuplicatesCount: Math.min(result.excludedDuplicatesCount, BLUEPRINT_LIMITS.COUNT_MAX),
    intraProductConsolidatedCount: Math.min(
      result.intraProductConsolidatedCount,
      BLUEPRINT_LIMITS.COUNT_MAX,
    ),
    storagePath: '',
    storageSynced: false,
    createdAt: serverTimestamp(),
  });

  // Chunk rows into compact subcollection docs (<= 150 rows/doc)
  const compactRows: CompactChecklistRow[] = result.rows.map((r) => ({
    n: r.num,
    sap: r.sapCode,
    prod: r.product,
    lot: r.lot,
  }));
  const rowChunks = chunkArray(compactRows, BLUEPRINT_LIMITS.CHUNK_SIZE);

  rowChunks.forEach((rows, idx) => {
    const chunkRef = doc(db, 'checklists', checklistId, 'chunks', `chunk_${idx}`);
    batch.set(chunkRef, {
      checklistId,
      chunkIndex: idx,
      rows,
      createdAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `checklists/${checklistId}`);
  }

  // Attempt binary upload to Firebase Storage
  try {
    const fileRef = ref(storage, storagePath);
    await uploadBytes(fileRef, result.excelBlob, {
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      customMetadata: {
        generationDate: result.generationDate,
        totalLots: String(result.totalLots),
      },
    });

    await updateDoc(parentRef, {
      storagePath,
      storageSynced: true,
    });

    return { storageSynced: true };
  } catch {
    return {
      storageSynced: false,
      storageWarning:
        'Guardado y sincronizado en la nube entre todos los dispositivos. El Excel está listo para descarga inmediata.',
    };
  }
}

/**
 * Loads checklist rows from Firestore subcollection for cross-device preview.
 */
export async function loadChecklistRowsFromCloud(
  checklistId: string,
): Promise<ChecklistRow[]> {
  const path = `checklists/${checklistId}/chunks`;
  try {
    const q = query(
      collection(db, path),
      where('checklistId', '==', checklistId),
      limit(100),
    );
    const snap = await getDocs(q);

    const chunkEntries = snap.docs
      .map((d) => ({
        index: Number(d.data().chunkIndex ?? 0),
        rows: Array.isArray(d.data().rows) ? (d.data().rows as CompactChecklistRow[]) : [],
      }))
      .sort((a, b) => a.index - b.index);

    const merged: ChecklistRow[] = [];
    for (const entry of chunkEntries) {
      for (const r of entry.rows) {
        merged.push({
          num: Number(r.n ?? merged.length + 1),
          sapCode: String(r.sap ?? ''),
          product: String(r.prod ?? ''),
          lot: String(r.lot ?? ''),
        });
      }
    }
    return merged;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Downloads the checklist Excel file: tries Firebase Storage URL first if synced,
 * otherwise regenerates the exact corporate ExcelJS workbook from synced Firestore rows.
 */
export async function getChecklistDownloadBlob(
  record: ChecklistRecord,
): Promise<Blob> {
  if (record.storageSynced && record.storagePath) {
    try {
      const url = await getDownloadURL(ref(storage, record.storagePath));
      const res = await fetch(url);
      if (res.ok) {
        return await res.blob();
      }
    } catch {
      // Fallback seamlessly to exact ExcelJS regeneration from synced rows
    }
  }

  const rows = await loadChecklistRowsFromCloud(record.id);
  return generateCorporateExcelBlob({
    fileName: record.fileName,
    generationDateDisplay: record.generationDateDisplay,
    productionDatesDisplay: record.productionDatesDisplay,
    productionSheets: record.productionSheets,
    historicalSheetsChecked: record.historicalSheetsChecked,
    rows,
    totalProducts: record.totalProducts,
    totalLots: record.totalLots,
    excludedDuplicatesCount: record.excludedDuplicatesCount,
  });
}

/**
 * Deletes checklist chunks, parent Firestore document, and Storage binary if present.
 */
export async function deleteChecklistFromCloud(
  record: ChecklistRecord,
): Promise<void> {
  const chunksPath = `checklists/${record.id}/chunks`;

  try {
    const chunksSnap = await getDocs(
      query(collection(db, chunksPath), where('checklistId', '==', record.id), limit(100)),
    );
    const batch = writeBatch(db);
    chunksSnap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
    batch.delete(doc(db, 'checklists', record.id));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `checklists/${record.id}`);
  }

  if (record.storageSynced && record.storagePath) {
    try {
      await deleteObject(ref(storage, record.storagePath));
    } catch {
      // Ignore missing storage object after DB deletion
    }
  }
}
