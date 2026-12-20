import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Response } from 'express';
import { AuthService } from '../services/auth.service';
import { RegisterDto } from '../dto/register.dto';
import { LoginDto } from '../dto/login.dto';
import { AuthResponseDto } from '../dto/auth-response.dto';
import { UpdateUserRoleDto } from '../dto/update-user-role.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../../../common/guards/roles.guard';
import { SessionRequestGuard } from '../../../common/guards/session-request.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';

const cookieName = '__Secure-weave_refresh';
const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/api/auth',
};

function refreshCookie(cookies?: string): string | undefined {
  const prefix = cookieName + '=';
  return cookies
    ?.split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(prefix))
    ?.slice(prefix.length);
}

@ApiTags('Auth')
@Controller('api/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(SessionRequestGuard)
  @Header('Cache-Control', 'no-store')
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.register(dto);
    await this.authService.logout(refreshCookie(cookies));
    return this.sendSession(res, session);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(SessionRequestGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.login(dto);
    await this.authService.logout(refreshCookie(cookies));
    return this.sendSession(res, session);
  }

  @UseGuards(SessionRequestGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('refresh')
  async refresh(
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.sendSession(
      res,
      await this.authService.refresh(refreshCookie(cookies)),
    );
  }

  @UseGuards(SessionRequestGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Post('logout')
  async logout(
    @Headers('cookie') cookies: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(refreshCookie(cookies));
    res.clearCookie(cookieName, cookieOptions);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  @Get('me')
  getProfile(@CurrentUser('id') userId: string) {
    return this.authService.getProfile(userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Header('Cache-Control', 'no-store')
  @Get('admin/dashboard')
  getAdminDashboard() {
    return this.authService.getAdminDashboard();
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Header('Cache-Control', 'no-store')
  @Get('admin/users')
  listUsers() {
    return this.authService.listUsers();
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Header('Cache-Control', 'no-store')
  @Patch('admin/users/:id/role')
  updateUserRole(
    @Param('id') targetUserId: string,
    @Body() dto: UpdateUserRoleDto,
    @CurrentUser('id') actingUserId: string,
  ) {
    return this.authService.updateUserRole(targetUserId, dto.role, actingUserId);
  }

  private sendSession(
    res: Response,
    session: Awaited<ReturnType<AuthService['login']>>,
  ): AuthResponseDto {
    res.cookie(cookieName, session.refreshToken, {
      ...cookieOptions,
      expires: session.expiresAt,
    });
    return { accessToken: session.accessToken, user: session.user };
  }
}
