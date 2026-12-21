import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module.js'
import { CertificateVerifyController, CertificatesController } from './certificates.controller.js'
import { CertificatesService } from './certificates.service.js'

@Module({ imports: [IdentityModule], controllers: [CertificatesController, CertificateVerifyController], providers: [CertificatesService] })
export class CertificatesModule {}
