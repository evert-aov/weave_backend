# 00 — Arquitectura y configuración

[Volver al índice](README.md)

El proyecto usa NestJS modular, TypeORM, Passport JWT y DTOs con `class-validator`.
[package.json](../package.json) y `package-lock.json` definen dependencias y resolución.

```mermaid
flowchart LR
  Angular[Angular] --> Controllers[Controladores y JWT]
  Controllers --> Services[Servicios de dominio]
  Services --> Repositories[Repositorios TypeORM]
  Repositories --> SQL[(PostgreSQL)]
  FastAPI --> Mongo[(MongoDB)]
  Services --> Storage[Almacenamiento de documentos]
  Storage --> Files[(uploads/)]
  Controllers --> Bridge[AiService: puente HTTP]
  Bridge --> FastAPI[FastAPI: prompts y proveedor]
```

## Composición

[AppModule](../src/app.module.ts) instala configuración global, conexión PostgreSQL y archivos
estáticos, e importa `AuthModule`, `NotesModule`, `SpacesModule`, `AssetsModule` y `AiModule`.
Los controladores traducen HTTP; los servicios coordinan reglas; los repositorios mantienen
filtros de propietario y acceso a datos.

[main.ts](../src/main.ts) crea `uploads/`, configura CORS y `ValidationPipe`, instala parsers
JSON/urlencoded y abre el puerto. IA usa 64 MiB de JSON; las demás rutas conservan `100mb`.
Ver [puente de IA](06-PUENTE-DE-IA.md) para el orden de los parsers. Los documentos se guardan en archivos.

## Variables

`ConfigModule` lee `.env.local` y `.env` desde el directorio de ejecución, en ese orden.

| Variable | Uso efectivo |
| --- | --- |
| `PORT` | Puerto HTTP, por defecto `5001`. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME` | Conexión PostgreSQL. |
| `DOCUMENT_STORAGE_DIR` | Directorio privado para los archivos de documentos. |
| `MIGRATION_MONGO_URI` | Origen del importador de Atlas. |
| `JWT_SECRET` | Firma y validación de tokens. Configurarlo explícitamente. |
| `AI_SERVICE_URL` | URL interna de FastAPI, normalmente `http://127.0.0.1:5002`. |
| `AI_SERVICE_TOKEN` | Secreto compartido con FastAPI, diferente del JWT. |
| `AI_SERVICE_TIMEOUT_MS` | Timeout total del puente, por defecto 1 260 000 ms para hasta cuatro segmentos de salida de 300 s; ajustar junto con el timeout del proveedor. |
| `ALLOWED_ORIGINS` | Lista leída por CORS; revisar el comportamiento del capítulo 02. |

`JWT_EXPIRES_IN`, `UPLOAD_DIR` y `MAX_FILE_SIZE_MB` aparecen en el ejemplo histórico, pero no
controlan actualmente esos valores: el JWT de acceso dura 15 minutos, el directorio se calcula como
`uploads/` y Multer usa 50 MiB. No afirmar que cambiar esas variables cambia el comportamiento.

## Comandos

| Comando | Resultado |
| --- | --- |
| `npm ci` | Instala desde el lockfile. |
| `npm run start:dev` | Compila y observa cambios. |
| `npm run build` | Genera `dist/`. |
| `npm run start:prod` | Ejecuta `dist/main`. |
| `npm test -- --runInBand` | Suite Jest. |
| `npm run lint` | Comprobaciones Oxlint declaradas por el proyecto. |

Los cambios de `.env` requieren reiniciar el proceso. NestJS no debe leer el `.env` de IA ni
importar implementaciones Python; la integración es exclusivamente por contrato HTTP.
