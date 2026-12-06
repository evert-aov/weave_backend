import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { postgresOptions } from './database/options';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './modules/auth/auth.module';
import { NotesModule } from './modules/notes/notes.module';
import { AssetsModule } from './modules/assets/assets.module';
import { SpacesModule } from './modules/spaces/spaces.module';
import { LatexModule } from './modules/latex/latex.module';
import { AiModule } from './modules/ai/ai.module';
import { BibliographyModule } from './modules/bibliography/bibliography.module';
import { CollaborationModule } from './modules/collaboration/collaboration.module';

/**
 * Módulo raíz de la aplicación Weave Backend.
 * Configura la conexión a PostgreSQL, rate limiting global y monta los módulos de negocio.
 * Los activos públicos se sirven de forma controlada desde `UploadsFallbackController`
 * (nunca se exponen payloads privados `.json` / `.pptx` sin autenticación).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 120,
      },
    ]),
    TypeOrmModule.forRootAsync({ useFactory: () => postgresOptions() }),
    AuthModule,
    NotesModule,
    AssetsModule,
    SpacesModule,
    AiModule,
    LatexModule,
    BibliographyModule,
    CollaborationModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
