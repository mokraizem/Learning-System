import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { ZodPipe } from '../../common/http.js'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import type { users } from '../../database/schema/index.js'
import { CurrentSession, CurrentUser, Public } from './access.js'
import { AuthService, publicUser } from './auth.service.js'
import {
  changePasswordSchema,
  forgotSchema,
  loginSchema,
  profileSchema,
  registerSchema,
  resetSchema,
  tokenSchema,
} from './auth.schemas.js'
import { clearSessionCookies, setSessionCookies } from './cookies.js'
import { SessionService } from './session.service.js'
import type { z } from 'zod'
import type { AuthContext } from '../../types/fastify.js'

type User = typeof users.$inferSelect

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Post('register')
  async register(
    @Body(new ZodPipe(registerSchema)) body: z.infer<typeof registerSchema>,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { user, sid, csrf } = await this.auth.register(body, req.ip)
    setSessionCookies(reply, this.env, sid, csrf)
    reply.status(201)
    return this.auth.me(user, csrf)
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { user, sid, csrf } = await this.auth.login(body.email, body.password, req.ip)
    setSessionCookies(reply, this.env, sid, csrf)
    return this.auth.me(user, csrf)
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentSession() session: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    await this.sessions.destroy(session.sid)
    clearSessionCookies(reply, this.env)
  }

  @Get('me')
  me(@CurrentUser() user: User, @CurrentSession() session: AuthContext) {
    return this.auth.me(user, session.csrf)
  }

  @Public()
  @Post('verify-email')
  @HttpCode(204)
  async verifyEmail(@Body(new ZodPipe(tokenSchema)) body: z.infer<typeof tokenSchema>) {
    await this.auth.verifyEmail(body.token)
  }

  @Post('resend-verification')
  @HttpCode(204)
  async resend(@CurrentUser() user: User) {
    await this.auth.sendVerification(user)
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  async forgot(@Body(new ZodPipe(forgotSchema)) body: z.infer<typeof forgotSchema>, @Req() req: FastifyRequest) {
    await this.auth.forgotPassword(body.email, req.ip)
    return { message: 'If an account exists for that email, a reset link has been sent.' }
  }

  @Public()
  @Post('reset-password')
  @HttpCode(204)
  async reset(@Body(new ZodPipe(resetSchema)) body: z.infer<typeof resetSchema>, @Req() req: FastifyRequest) {
    await this.auth.resetPassword(body.token, body.password, req.ip)
  }

  @Patch('profile')
  profile(@CurrentUser() user: User, @Body(new ZodPipe(profileSchema)) body: z.infer<typeof profileSchema>) {
    return this.auth.updateProfile(user, body.name).then((u) => ({ user: u }))
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: User,
    @Body(new ZodPipe(changePasswordSchema)) body: z.infer<typeof changePasswordSchema>,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { sid, csrf } = await this.auth.changePassword(user, body.currentPassword, body.newPassword, req.ip)
    setSessionCookies(reply, this.env, sid, csrf)
    return { user: publicUser(user), csrfToken: csrf }
  }
}
