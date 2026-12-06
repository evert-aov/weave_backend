# 02 — Autenticación y fronteras

[Volver al índice](README.md)

## Sesión

[AuthController](../src/modules/auth/controllers/auth.controller.ts) expone:

| Método y ruta | Acceso y resultado |
| --- | --- |
| `POST /api/auth/register` | Público; crea usuario y devuelve token/perfil. |
| `POST /api/auth/login` | Público; devuelve token/perfil, HTTP 200. |
| `POST /api/auth/refresh` | Rota la cookie de sesión y devuelve access token y perfil. |
| `POST /api/auth/logout` | Revoca la sesión, borra la cookie y devuelve HTTP 204. |
| `GET /api/auth/me` | JWT; devuelve el perfil actual. |

Los POST de sesión requieren JSON. La cookie HttpOnly, Secure y SameSite=Strict se limita a
`/api/auth`. PostgreSQL guarda el hash del refresh token vigente por sesión y una fecha límite
de siete días. Cada renovación sustituye el hash de forma atómica. La reutilización de un
token rotado revoca la sesión completa.

El guard de Passport verifica la firma HS256, la audiencia de acceso, la expiración de
15 minutos, la sesión activa y el usuario. Devuelve `id`, `email`, `name` y `role`.
`@CurrentUser('id')` proporciona la identidad a los casos de uso.

## Propiedad

Las API de notas y espacios usan JWT y filtran por usuario. Un ID enviado por el cliente no
demuestra pertenencia. Mantener `userId` en todas las consultas de lectura, actualización y
borrado; no sustituirlas por búsquedas solo por ID al añadir una ruta.

El rol del usuario no implica un sistema de colaboración o permisos por documento ya
implementado. El botón de compartir del frontend copia el enlace; no crea automáticamente
una autorización para otro usuario.

## Validación y límites actuales

`ValidationPipe` usa `whitelist: true`, `transform: true` y `forbidNonWhitelisted: false`.
Los campos con decoradores sobreviven al filtrado. Los contratos de contenido flexible
(`docData`, contenido de bloques y algunos cuerpos específicos) no equivalen a una validación
profunda de cada motor externo.

CORS usa los orígenes exactos de `ALLOWED_ORIGINS`. En desarrollo, el valor por defecto
permite el frontend local en el puerto 5000. Swagger requiere `ENABLE_SWAGGER=true` en
desarrollo y permanece deshabilitado en producción.

Configura `JWT_SECRET` antes de arrancar Nest. El secreto interno de FastAPI debe ser independiente.
