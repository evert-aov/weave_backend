import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { UsersRepository } from '../repositories/users.repository';
import { RegisterDto } from '../dto/register.dto';
import { LoginDto } from '../dto/login.dto';
import { User } from '../entities/user.entity';
import { AuthResponseDto } from '../dto/auth-response.dto';
import {
  AuthSessionsService,
  type IssuedSession,
} from './auth-sessions.service';
import {
  ACCESS_AUDIENCE,
  ACCESS_SECONDS,
} from '../../../common/security/jwt.config';

/**
 * Servicio de dominio para Autenticación.
 * Gestiona el registro, validación de contraseñas y emisión de tokens JWT.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly jwtService: JwtService,
    private readonly sessions: AuthSessionsService,
  ) {}

  /**
   * Registra un nuevo usuario en Weave verificando unicidad de correo.
   */
  async register(registerDto: RegisterDto) {
    const existingUser = await this.usersRepository.findByEmail(
      registerDto.email,
    );
    if (existingUser) {
      throw new BadRequestException('Email is already registered');
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(registerDto.password, salt);

    const user = await this.usersRepository.create({
      name: registerDto.name,
      email: registerDto.email,
      password: hashedPassword,
      avatar: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(
        registerDto.name,
      )}`,
    });

    return this.startSession(user);
  }

  /**
   * Autentica credenciales y emite token de sesión.
   */
  async login(loginDto: LoginDto) {
    const user = await this.usersRepository.findByEmail(loginDto.email);
    if (!user || !user.password) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isMatch = await bcrypt.compare(loginDto.password, user.password);
    if (!isMatch) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.startSession(user);
  }

  /**
   * Obtiene el perfil de un usuario dado su identificador.
   */
  async getProfile(userId: string) {
    const user = await this.usersRepository.findById(userId);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return this.profile(user);
  }

  private profile(user: User) {
    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role || 'user',
      avatar: user.avatar,
    };
  }

  async listUsers() {
    const users = await this.usersRepository.findAllSummary();
    return users.map((u) => ({
      id: u._id.toString(),
      name: u.name,
      email: u.email,
      role: u.role || 'user',
      avatar: u.avatar,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    }));
  }

  async getAdminDashboard() {
    const [users, activeSessions] = await Promise.all([
      this.listUsers(),
      this.sessions.countActive(),
    ]);
    const adminCount = users.filter((u) => u.role === 'admin').length;
    return {
      stats: {
        totalUsers: users.length,
        adminCount,
        standardUsers: users.length - adminCount,
        activeSessions,
      },
      users,
    };
  }

  async updateUserRole(
    targetUserId: string,
    role: 'user' | 'admin',
    actingUserId: string,
  ) {
    if (targetUserId === actingUserId && role !== 'admin') {
      throw new BadRequestException('Cannot remove your own admin role');
    }
    const existing = await this.usersRepository.findById(targetUserId);
    if (!existing) {
      throw new NotFoundException('User not found');
    }
    const updated = await this.usersRepository.updateRole(targetUserId, role);
    if (!updated) {
      throw new NotFoundException('User not found');
    }
    return {
      id: updated._id.toString(),
      name: updated.name,
      email: updated.email,
      role: updated.role || 'user',
      avatar: updated.avatar,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    };
  }

  async refresh(token?: string) {
    const credential = this.sessions.readRefresh(token);
    const user = await this.getProfile(credential.sub);
    const session = await this.sessions.rotate(credential);
    return this.response(user, session);
  }

  logout(token?: string) {
    return this.sessions.revoke(token);
  }

  private async startSession(user: User) {
    const session = await this.sessions.create(user._id.toString());
    return this.response(this.profile(user), session);
  }

  private response(user: AuthResponseDto['user'], session: IssuedSession) {
    const accessToken = this.jwtService.sign(
      { sub: user.id, email: user.email, sid: session.sid },
      {
        audience: ACCESS_AUDIENCE,
        expiresIn: ACCESS_SECONDS,
        jwtid: randomUUID(),
      },
    );
    return {
      accessToken,
      user,
      refreshToken: session.refreshToken,
      expiresAt: session.expiresAt,
    };
  }
}
