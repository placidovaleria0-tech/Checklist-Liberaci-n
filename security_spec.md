# Especificación de Seguridad — Firestore Rules (Generador de Checklist Ingredion)

## 1. Invariantes de Datos

1. Todo documento en `/checklists/{checklistId}` pertenece estrictamente a un único usuario autenticado y con correo verificado (`ownerId == request.auth.uid && request.auth.token.email_verified == true`).
2. Todo bloque en `/checklists/{checklistId}/chunks/{chunkId}` debe referenciar a un documento padre existente en `/checklists/{checklistId}` (mediante `get()` / `getAfter()`), y el propietario del bloque debe coincidir con el propietario del checklist padre y con `request.auth.uid`.
3. Todos los IDs de ruta (`checklistId`, `chunkId`) deben cumplir `^[a-zA-Z0-9_\-]+$` y tener tamaño máximo de 128 caracteres.
4. No se permiten campos fantasma (strict `hasAll` + `hasOnly` en `create`, `affectedKeys().hasOnly(...)` en `update`).
5. `ownerId`, `id`, `fileName`, `generationDate`, `createdAt` son campos inmutables tras la creación.
6. Todas las marcas de tiempo (`createdAt`) deben coincidir exactamente con `request.time`.
7. Todos los arreglos (`productionDates`, `productionSheets`, `historicalSheetsChecked`, `rows`) están estrictamente acotados en tamaño y validados en el tipo de su primer elemento cuando no están vacíos.
8. Las consultas `list` validan explícitamente `resource.data.ownerId == request.auth.uid`. Nunca se delega el filtrado al cliente.
9. El nombre de archivo (`fileName`) debe seguir exactamente el patrón `^CHECKLIST_\d{2}-\d{2}-\d{4}\.xlsx$`.

## 2. "Dirty Dozen" Payloads (Pruebas Adversarias)

1. **Identity Spoofing (Create Checklist)**: Usuario A intenta crear `/checklists/chk_01` con `ownerId: "user_B"`. → `PERMISSION_DENIED`.
2. **Unverified Email Write**: Usuario con `email_verified: false` intenta crear un checklist. → `PERMISSION_DENIED`.
3. **Shadow Field Injection (Create)**: Payload válido más `isAdmin: true` en `/checklists/chk_02`. → `PERMISSION_DENIED`.
4. **Timestamp Forgery (Create)**: `createdAt` enviado por cliente distinto a `request.time`. → `PERMISSION_DENIED`.
5. **Path ID Poisoning**: ID de documento de 200 caracteres o con símbolos `$`/`.`/`..`. → `PERMISSION_DENIED`.
6. **Bad Filename Format**: `fileName: "reporte_malo.xlsx"` sin seguir `CHECKLIST_DD-MM-AAAA.xlsx`. → `PERMISSION_DENIED`.
7. **Unbounded Array Injection**: `productionDates` con 10 elementos (límite máximo: 5) o `rows` con 250 elementos (límite máximo: 200). → `PERMISSION_DENIED`.
8. **Cross-User Read (`get`)**: Usuario A intenta leer `/checklists/chk_de_B`. → `PERMISSION_DENIED`.
9. **Blanket List Scraping (`list`)**: Consulta `list` sin `where('ownerId', '==', uid)`. → `PERMISSION_DENIED`.
10. **Orphan Chunk Write**: Crear `/checklists/inexistente/chunks/chunk_0` sin documento padre válido. → `PERMISSION_DENIED`.
11. **Value Poisoning on Update**: Actualizar `storageSynced` enviando un string `"true"` en vez de booleano o modificar `ownerId` / `createdAt`. → `PERMISSION_DENIED`.
12. **Cross-User Delete**: Usuario A intenta eliminar `/checklists/chk_de_B` o sus bloques `chunks`. → `PERMISSION_DENIED`.
