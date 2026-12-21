import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ZodPipe } from '../../common/http.js'
import type { users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { CurrentUser, PlatformAdmin, Tenant, TenantAccess } from '../identity/access.js'
import { BillingService } from './billing.service.js'

type User = typeof users.$inferSelect
const uuid = new ParseUUIDPipe({ version: undefined })
const planBody = z.object({ planCode: z.string().trim().min(1).max(40) })
const orderBody = z.object({ orderId: z.string().trim().min(5).max(64) })
const manualBody = z.object({ method: z.enum(['palpay', 'bank']), details: z.record(z.string(), z.string().max(200)), note: z.string().trim().max(500).optional() })
const settingsBody = z.object({
  palpayNumber: z.string().trim().refine((v) => v === '' || /^[0-9+\s-]{8,16}$/.test(v), 'Enter the PalPay number using digits only'),
  bankDetails: z.string().max(2000),
})
const statusQuery = z.object({ status: z.enum(['open', 'paid', 'void']).optional() })

@Controller('institutions/:institutionId/billing')
export class BillingController {
  constructor(private readonly svc: BillingService) {}

  @TenantAccess('institution_admin') @Get()
  overview(@Tenant() t: TenantContext) { return this.svc.overview(t.institution.id) }
  @TenantAccess('institution_admin') @HttpCode(200) @Post('plan')
  change(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Body(new ZodPipe(planBody)) b: z.infer<typeof planBody>) {
    return this.svc.changePlan({ institutionId: t.institution.id, userId: u.id, ip: r.ip }, b.planCode)
  }

  /** The admin reports a bank or wallet transfer for an invoice, with its reference number. */
  @TenantAccess('institution_admin') @HttpCode(200) @Post('invoices/:invoiceId/manual-payment')
  manual(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('invoiceId', uuid) invoiceId: string, @Body(new ZodPipe(manualBody)) b: z.infer<typeof manualBody>) {
    return this.svc.submitManualPayment({ institutionId: t.institution.id, userId: u.id, ip: r.ip }, invoiceId, b)
  }

  /** Starts a PayPal payment for one invoice. Returns the PayPal page to send the payer to. */
  @TenantAccess('institution_admin') @HttpCode(200) @Post('invoices/:invoiceId/paypal/order')
  order(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('invoiceId', uuid) invoiceId: string) {
    return this.svc.paypalOrder({ institutionId: t.institution.id, userId: u.id, ip: r.ip }, invoiceId)
  }
  /** Called when the payer comes back from PayPal. Captures the payment and marks the invoice paid. */
  @TenantAccess('institution_admin') @HttpCode(200) @Post('invoices/:invoiceId/paypal/capture')
  capture(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('invoiceId', uuid) invoiceId: string, @Body(new ZodPipe(orderBody)) b: z.infer<typeof orderBody>) {
    return this.svc.paypalCapture({ institutionId: t.institution.id, userId: u.id, ip: r.ip }, invoiceId, b.orderId)
  }
}

@PlatformAdmin()
@Controller('platform/billing')
export class PlatformBillingController {
  constructor(private readonly svc: BillingService) {}

  @Get()
  overview(@Query(new ZodPipe(statusQuery)) q: z.infer<typeof statusQuery>) { return this.svc.platformOverview(q.status) }
  @HttpCode(200) @Post('invoices/:id/pay')
  pay(@Param('id', uuid) id: string, @CurrentUser() u: User, @Req() r: FastifyRequest) { return this.svc.settleInvoice(u.id, id, 'paid', r.ip) }
  @HttpCode(200) @Post('invoices/:id/reject-payment')
  reject(@Param('id', uuid) id: string, @CurrentUser() u: User, @Req() r: FastifyRequest) { return this.svc.rejectManualPayment(u.id, id, r.ip) }
  @HttpCode(200) @Put('settings')
  settings(@Body(new ZodPipe(settingsBody)) b: z.infer<typeof settingsBody>, @CurrentUser() u: User, @Req() r: FastifyRequest) { return this.svc.setPaymentSettings(u.id, b, r.ip) }
  @HttpCode(200) @Post('invoices/:id/void')
  void(@Param('id', uuid) id: string, @CurrentUser() u: User, @Req() r: FastifyRequest) { return this.svc.settleInvoice(u.id, id, 'void', r.ip) }
}
