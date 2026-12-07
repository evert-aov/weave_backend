# 10 — Funcionalidades implementadas (Fases 1 a 4)

Este capítulo documenta las capacidades añadidas sobre la arquitectura actual de Weave Backend (**PostgreSQL + TypeORM** para metadatos y relaciones, **archivos JSON/binarios en disco o R2** para contenido de bloques y documentos especializados, y **puente interno autenticado** hacia FastAPI para IA).

---

## Migraciones SQL de PostgreSQL

Cuando `DB_SYNCHRONIZE` no está activado, ejecutar en orden los scripts idempotentes ubicados en `backend/scripts/`:

1. `scripts/migrate-phase1.sql`: columnas `isFavorite`, `status`, `deletedAt`, `searchText` e índices en `notes`; tabla `note_versions`.
2. `scripts/migrate-phase2.sql`: tabla `note_links` con índices `(userId, sourceNoteId, targetNoteId)` y `(userId, targetNoteId)`.
3. `scripts/migrate-phase4.sql`: tablas `bibliography_entries`, `note_shares` y `note_comments` con sus índices y claves foráneas.

Todas las entidades están registradas en `src/database/options.ts` (`postgresOptions()`).

---

## Fase 1 — Búsqueda global, Versiones, Papelera, Estados y Respaldo

- **Metadatos y estados de notas** (`src/modules/notes/entities/note.entity.ts`, `dto/note.dto.ts`):
  - `isFavorite: boolean`
  - `status: 'draft' | 'review' | 'final'`
  - `deletedAt: Date | null` (borrado lógico)
  - `searchText?: string` (`select: false`, texto plano indexado automáticamente desde bloques, Word, Excel, LaTeX, Canvas y presentaciones vía `src/modules/notes/services/note-text-extractor.ts`).
- **Búsqueda full-text** (`GET /api/notes/search`):
  - Filtra por `q`, `space`, `tag`, `status`, `docType`, `favorite` y `limit` en `NotesRepository.searchByUser`, devolviendo fragmentos (`buildSearchSnippet`) únicamente sobre notas activas (`deletedAt IS NULL`) del usuario autenticado.
- **Papelera (Soft Delete)** (`NotesController` / `NotesRepository`):
  - `DELETE /api/notes/:id` mueve la nota a la papelera (`deletedAt = NOW()`).
  - `GET /api/notes/trash` lista notas eliminadas del usuario.
  - `POST /api/notes/:id/restore` restaura la nota.
  - `DELETE /api/notes/:id/permanent` y `DELETE /api/notes/trash/empty` eliminan registros y archivos físicos definitivamente.
- **Historial de versiones (Snapshots)** (`src/modules/notes/entities/note-version.entity.ts`, `services/note-versions.service.ts`, `services/note-version-files.ts`):
  - Almacena snapshots en JSON bajo `documentsDirectory()/_versions/{noteId}/`.
  - `GET /api/notes/:id/versions`, `POST /api/notes/:id/versions`, `GET /api/notes/:id/versions/:versionId`, `POST /api/notes/:id/versions/:versionId/restore`.
  - Incluye throttling de 5 minutos para snapshots automáticos, poda automática al superar 30 versiones automáticas y respaldo de seguridad previo al restaurar.
  - **Deduplicación canónica SHA-256** (`computeSnapshotHash` / `areSnapshotsIdentical` en `note-version-files.ts`): antes de crear una versión automática o manual se normaliza recursivamente el contenido (`title`, `lead`, `space`, `docType`, `tags`, `blocks`, `docData`) y si coincide con la última versión registrada, se omite el guardado redundante devolviendo `unchanged: true` (forzándose únicamente en restauraciones con `force: true`).
  - `note-text-extractor.ts`: además de `content.html`, indexa como respaldo `content.docData.pages` / `modelSections` en bloques de texto híbridos (`block.type === 'text'`).
- **Respaldo del espacio de trabajo**:
  - `GET /api/notes/backup/export` y `POST /api/notes/backup/import` exportan e importan carpetas y notas completas en JSON.

> **Orden de rutas**: las rutas estáticas (`search`, `trash`, `trash/empty`, `backup/export`, `backup/import`, `graph`) se declaran antes de `:id` en `NotesController`.

---

## Fase 2 — Backlinks, Grafo de Conocimiento, Embeds y Presentaciones Nativas

- **Backlinks y grafo** (`src/modules/notes/entities/note-link.entity.ts`, `services/note-links.service.ts`):
  - Al guardar o actualizar notas se extraen los IDs referenciados (`extractReferencedNoteIds`) y se sincroniza `note_links`.
  - `GET /api/notes/:id/backlinks` devuelve las notas que enlazan al documento actual.
  - `GET /api/notes/graph` devuelve nodos y aristas del espacio de trabajo para el grafo interactivo.
- **Bloques `live-embed`** (`entities/block.entity.ts`, `dto/block.dto.ts`):
  - Soporta el tipo de bloque `'live-embed'` para incrustar rangos vivos de hojas de cálculo (`sheet`) e indexa su descripción en `note-text-extractor.ts`.
- **Presentaciones nativas (`weave-slides`)** (`services/specialized-documents.service.ts`):
  - Persiste y sirve mazos nativos JSON (`weave-slides`) manteniendo compatibilidad de lectura con archivos `.pptx` heredados.

---

## Fase 3 — Puente RAG por Espacio

- **Módulo IA** (`src/modules/ai/ai.module.ts`, `controllers/ai.controller.ts`, `services/ai.service.ts`, `dto/chat.dto.ts`):
  - `AiModule` importa `NotesModule` e inyecta opcionalmente `NotesRepository` y `SpecializedDocumentsService` (manteniendo compatibilidad con tests que instancian `AiService` solo con `ConfigService`).
  - `POST /api/ai/rag/index-space`: lee e hidrata las notas del espacio seleccionado del usuario, extrae texto buscable (`extractSearchableText`) y lo envía en lotes a FastAPI (`POST /internal/rag/index`) autenticado con `x-ai-service-token` y `x-weave-user-id`.
  - `POST /api/ai/rag/query`: reenvía la consulta semántica filtrada por espacio a FastAPI (`POST /internal/rag/query`).

---

## Fase 4 — Bibliografía Global, Colaboración y LaTeX Multi-archivo

### 1. Biblioteca Bibliográfica (`src/modules/bibliography/`)
- Entidad `BibliographyEntry` (`bibliography_entries`) aislada por `userId`.
- `bibtex-parser.ts`: parsing y serialización pura de `.bib` (BibTeX) y `.ris` (RIS), más generador automático de `citationKey`.
- Endpoints protegidos por `JwtAuthGuard` bajo `/api/bibliography`:
  - `GET /api/bibliography?q=` — listar y filtrar referencias del usuario.
  - `POST /api/bibliography`, `PATCH /api/bibliography/:id`, `DELETE /api/bibliography/:id` — CRUD.
  - `POST /api/bibliography/lookup/doi` — consulta CrossRef (`https://api.crossref.org/works/{doi}`) con timeout de 8 s.
  - `POST /api/bibliography/lookup/isbn` — consulta OpenLibrary (`https://openlibrary.org/api/books?...`) con timeout de 8 s.
  - `POST /api/bibliography/import` — importación masiva en formato `bibtex` o `ris`.
  - `GET /api/bibliography/export/bibtex?ids=` — exportación a `.bib`.

### 2. Enlaces Compartidos y Comentarios al Margen (`src/modules/collaboration/`)
- Entidades `NoteShare` (`note_shares`) y `NoteComment` (`note_comments`).
- **Controlador autenticado** (`NoteCollaborationController`, `/api/notes`):
  - `GET/POST /api/notes/:noteId/shares`, `DELETE /api/notes/:noteId/shares/:shareId` — creación con token aleatorio de 48 hex chars, permiso `read` o `comment`, expiración opcional en días y revocación.
  - `GET/POST /api/notes/:noteId/comments`, `PATCH/DELETE /api/notes/:noteId/comments/:commentId` — hilos de comentarios al margen (`parentId`, `anchorId`, `anchorQuote`, estado `resolved`).
- **Controlador público** (`SharedDocumentController`, `/api/shared`):
  - `GET /api/shared/:token` — valida token activo y no expirado, hidrata la nota y devuelve una proyección sanitizada de solo lectura (sin `userId` ni campos internos) junto con sus comentarios.
  - `POST /api/shared/:token/comments` — exige `permission === 'comment'` (devuelve `403 Forbidden` si el enlace es solo lectura).

### 3. LaTeX Multi-archivo, BibTeX/Biber y SyncTeX (`src/modules/latex/`, `latex-compiler/`)
- `CompileLatexDto` admite opcionalmente `files?: LatexProjectFileDto[]` (hasta 32 archivos `utf8` o `base64`, límite total 12 MiB) y `enableSyncTex?: boolean`.
- `prepareLatexPayload` en `latex.service.ts` valida rutas relativas (bloquea `..`, rutas absolutas y sobreescritura de `main.tex`). Si no hay archivos auxiliares ni SyncTeX, envía texto plano por `stdin` preservando retrocompatibilidad.
- `latex-compiler/Dockerfile` incluye `biber` y `texlive-bibtex-extra`.
- `latex-compiler/compile.py` desempaqueta el bundle `__weave_bundle`, ejecuta `biber` o `bibtex` automáticamente tras la primera pasada cuando detecta citas (`.bcf` o `\bibdata`), compila con `-synctex=1` y devuelve el mapa compacto `synctex: { lineToPage, pageToLine }`.

---

## Verificación

```sh
# Pruebas unitarias NestJS (incluye bibliography, collaboration, latex, ai, notes)
npm test -- --runInBand
npm run build

# Pruebas del compilador LaTeX (Python)
python3 -m unittest discover -s latex-compiler -p "test_*.py" -v
```
