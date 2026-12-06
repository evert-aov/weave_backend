import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { User } from './entities/user.entity';
import { UsersRepository } from './repositories/users.repository';
import { AuthService } from './services/auth.service';
import { AuthController } from './controllers/auth.controller';
import { JwtStrategy } from '../../common/strategies/jwt.strategy';
import { AuthSession } from './entities/auth-session.entity';
import { AuthSessionsService } from './services/auth-sessions.service';
import { resolveJwtSecret } from '../../common/security/jwt.config';

/**
 * Módulo de Autenticación de Weave.
 * Integra entidades, repositorio, servicios, controlador y estrategias de seguridad JWT.
 */
@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([User, AuthSession]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: resolveJwtSecret(configService),
        signOptions: {
          algorithm: 'HS256',
        },
        verifyOptions: {
          algorithms: ['HS256'],
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [UsersRepository, AuthService, AuthSessionsService, JwtStrategy],
  exports: [UsersRepository, JwtModule, PassportModule],
})
export class AuthModule {}
