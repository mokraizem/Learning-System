import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { PasswordService } from '../../common/security.js'
import { AccessGuard } from './access.js'
import { AuthController } from './auth.controller.js'
import { AuthService } from './auth.service.js'
import { SessionService } from './session.service.js'

@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionService, PasswordService, { provide: APP_GUARD, useClass: AccessGuard }],
  exports: [SessionService, PasswordService],
})
export class IdentityModule {}
