import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from './app.module';
import { configureRequestBodies } from './common/http/request-body';
import { buildCorsOptions, shouldEnableSwagger } from './common/security/cors.config';

/**
 * Función principal de arranque del servidor Weave Backend.
 */
async function bootstrap() {
  // Asegurar que el directorio uploads exista
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.set('trust proxy', 1);

  // Cabeceras de seguridad HTTP (X-Content-Type-Options, HSTS, Referrer-Policy, X-Frame-Options, etc.)
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: false,
    }),
  );

  // Habilitar CORS con allowlist explícita tanto en desarrollo como en producción (APPSEC-01)
  app.enableCors(
    buildCorsOptions({
      nodeEnv: process.env.NODE_ENV,
      allowedOriginsEnv: process.env.ALLOWED_ORIGINS,
    }),
  );

  // CORS runs before parsing so clients can read a structured 413 response.
  configureRequestBodies(app);

  // Habilitar validación global de DTOs con transformación automática de tipos
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false,
      transform: true,
    }),
  );

  // Documentación OpenAPI / Swagger deshabilitada por defecto y bloqueada en producción (APPSEC-02)
  const swaggerEnabled = shouldEnableSwagger(
    process.env.NODE_ENV,
    process.env.ENABLE_SWAGGER,
  );
  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Weave API')
      .setDescription('API REST de Weave (Notas, Documentos Word/Excel/LaTeX, Espacios, Activos e IA)')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, swaggerDocument, {
      jsonDocumentUrl: 'api/docs-json',
      swaggerOptions: { persistAuthorization: false },
    });
  }

  const port = process.env.PORT || 5001;
  const onCloud = Boolean(
    process.env.RENDER ||
      process.env.RENDER_EXTERNAL_URL ||
      process.env.RAILWAY_ENVIRONMENT_ID ||
      process.env.RAILWAY_PUBLIC_DOMAIN ||
      process.env.NODE_ENV === 'production',
  );
  const host = process.env.HOST || (onCloud ? '0.0.0.0' : '127.0.0.1');
  await app.listen(port, host);
  const publicUrl =
    process.env.RENDER_EXTERNAL_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN
      ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
      : `http://localhost:${port}`);
  console.log(`🚀 Weave Backend running at ${publicUrl} (listening on ${host}:${port})`);
  if (swaggerEnabled) {
    console.log(`📚 Swagger UI available at ${publicUrl}/api/docs`);
  }
}

void bootstrap();
