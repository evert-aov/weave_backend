# Datos y repositorios

NestJS usa TypeORM y PostgreSQL. El identificador de 24 caracteres se conserva en las rutas, los registros de propiedad, los archivos y las referencias del historial de IA.

| Tabla | Datos persistidos |
| --- | --- |
| `workspace_owners` | Identidades propietarias, incluidas las de datos históricos que ya carecen de cuenta. |
| `users` | Perfil, correo único y hash de contraseña. |
| `auth_sessions` | Identificador de sesión, propietario, hash del token de renovación y vencimiento. |
| `spaces` | Propietario, carpeta superior, ruta, nombre, orden, color e icono. |
| `notes` | Propietario, título, resumen, espacio, tipo, etiquetas, fechas y referencias al contenido físico. |

El listado resumido consulta los metadatos en SQL. Al abrir una nota por bloques o LaTeX, el repositorio comprueba el propietario y lee el JSON indicado por `contentFile`. El archivo conserva `blocks` y `docData`, incluidos el orden de los bloques y el texto de la fuente LaTeX. Cada edición escribe un archivo nuevo, cambia la referencia dentro de una transacción y elimina la versión anterior después del commit. Las ediciones de bloques individuales toman un bloqueo de fila antes de leer el contenido.

## Importación desde Atlas

1. Configurar las variables `DB_*` y `MIGRATION_MONGO_URI` en `backend/.env`. El origen debe incluir el nombre de la base en su URI. Configurar R2 y usar `DOCUMENT_STORAGE_DIR=uploads/postgres/documents` para mantener separados los archivos importados y los originales.
2. Durante el cambio de base, detener las escrituras de los clientes al backend antiguo. Desde `backend/`, ejecutar `npm ci`, `npm run build` y `npm run db:import`. El importador prepara el esquema en un destino vacío, lee una instantánea de MongoDB y confirma los registros SQL en una transacción. Una fila existente con contenido distinto detiene la importación.
3. Ejecutar `npm run db:verify` antes de abrir las escrituras del backend nuevo. Compara los campos SQL, incluido el hash de contraseña, las referencias de propietario, los JSON de bloques y LaTeX y los bytes de los archivos especializados. Para cada archivo externo busca primero en R2, tanto en el formato por carpeta como en el plano, y después en el directorio anterior `uploads/documents/` si R2 devuelve 404.
4. Arrancar NestJS con acceso al volumen de archivos y a PostgreSQL. Configurar `MONGODB_URI` en `ia/.env` con la base que contiene las colecciones `ai_chat_*`. El importador únicamente lee Atlas y R2.

Para restaurar el servicio, respaldar en conjunto PostgreSQL, el directorio `DOCUMENT_STORAGE_DIR` y los activos de `uploads/` y R2. El historial de IA tiene su propio respaldo en MongoDB.
