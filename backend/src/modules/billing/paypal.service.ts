import { Inject, Injectable, Logger } from '@nestjs/common'
import { AppException } from '../../common/http.js'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'

export interface PayPalCapture {
  status: string
  captureId: string | null
  captureStatus: string | null
  amount: string | null
  currency: string | null
  customId: string | null
}

interface OrderResponse {
  id: string
  status: string
  links?: { rel: string; href: string }[]
  purchase_units?: { custom_id?: string; payments?: { captures?: { id: string; status: string; amount?: { value: string; currency_code: string } }[] } }[]
}

/**
 * Thin client for the PayPal Orders v2 REST API. It only creates an order for an invoice and captures it after the
 * payer approved it on paypal.com. Card data and PayPal credentials of the payer never reach this server.
 */
@Injectable()
export class PayPalService {
  private readonly log = new Logger('PayPal')
  private token: { value: string; expiresAt: number } | null = null

  constructor(@Inject(ENV) private readonly env: Env) {}

  get enabled() {
    return !!this.env.PAYPAL_CLIENT_ID && !!this.env.PAYPAL_CLIENT_SECRET
  }
  get mode() {
    return this.env.PAYPAL_MODE
  }
  private get base() {
    return this.env.PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'
  }

  private assertEnabled() {
    if (!this.enabled) throw new AppException(503, 'PAYMENTS_NOT_CONFIGURED', 'Online payments are not set up on this server')
  }

  /** fetch that turns a network failure into a clean provider error instead of a 500. */
  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
    } catch (err) {
      this.log.error(`Could not reach PayPal: ${err instanceof Error ? err.message : String(err)}`)
      throw new AppException(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider is not available right now. Nothing was charged. Please try again later.')
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value
    const basic = Buffer.from(`${this.env.PAYPAL_CLIENT_ID}:${this.env.PAYPAL_CLIENT_SECRET}`).toString('base64')
    const res = await this.send(`${this.base}/v1/oauth2/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    })
    if (!res.ok) {
      this.log.error(`PayPal rejected the API credentials (HTTP ${res.status}). Check PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET and PAYPAL_MODE.`)
      throw new AppException(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider is not available right now. Please try again later.')
    }
    const body = (await res.json()) as { access_token: string; expires_in: number }
    this.token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 }
    return body.access_token
  }

  private async call(path: string, init: { method: string; body?: unknown; requestId?: string }): Promise<{ status: number; json: Record<string, unknown> }> {
    const token = await this.accessToken()
    const res = await this.send(`${this.base}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.requestId ? { 'PayPal-Request-Id': init.requestId } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { status: res.status, json }
  }

  private fail(where: string, status: number, json: Record<string, unknown>): never {
    this.log.error(`${where} failed: HTTP ${status} ${String(json.name ?? '')} ${String(json.message ?? '')} ${JSON.stringify(json.details ?? '')}`)
    throw new AppException(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider could not complete this request. Nothing was charged.')
  }

  /** Creates an order for exactly the invoice amount and returns where to send the payer to approve it. */
  async createOrder(input: { invoiceId: string; invoiceNumber: string; description: string; amountCents: number; currency: string; returnUrl: string; cancelUrl: string }) {
    this.assertEnabled()
    const { status, json } = await this.call('/v2/checkout/orders', {
      method: 'POST',
      requestId: `order-${input.invoiceId}-${Date.now()}`,
      body: {
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: input.invoiceNumber,
            custom_id: input.invoiceId,
            invoice_id: input.invoiceNumber,
            description: input.description.slice(0, 120),
            amount: { currency_code: input.currency.toUpperCase(), value: (input.amountCents / 100).toFixed(2) },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: 'EduSphere',
              user_action: 'PAY_NOW',
              shipping_preference: 'NO_SHIPPING',
              return_url: input.returnUrl,
              cancel_url: input.cancelUrl,
            },
          },
        },
      },
    })
    const order = json as unknown as OrderResponse
    if (status >= 300 || !order.id) this.fail('createOrder', status, json)
    const approveUrl = order.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href
    if (!approveUrl) this.fail('createOrder (no approval link)', status, json)
    return { orderId: order.id, approveUrl }
  }

  private summarise(order: OrderResponse): PayPalCapture {
    const unit = order.purchase_units?.[0]
    const cap = unit?.payments?.captures?.[0]
    return {
      status: order.status,
      captureId: cap?.id ?? null,
      captureStatus: cap?.status ?? null,
      amount: cap?.amount?.value ?? null,
      currency: cap?.amount?.currency_code ?? null,
      customId: unit?.custom_id ?? null,
    }
  }

  /** Captures an approved order. If it was already captured, returns the existing capture so retries are safe. */
  async captureOrder(orderId: string, requestId: string): Promise<PayPalCapture> {
    this.assertEnabled()
    const { status, json } = await this.call(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { method: 'POST', requestId, body: {} })
    const issues = JSON.stringify(json.details ?? '')
    if (status === 422 && issues.includes('ORDER_ALREADY_CAPTURED')) return this.getOrder(orderId)
    if (status === 422 && issues.includes('ORDER_NOT_APPROVED')) throw new AppException(409, 'PAYMENT_NOT_APPROVED', 'The payment was not approved on PayPal. Start the payment again.')
    if (status >= 300) this.fail('captureOrder', status, json)
    return this.summarise(json as unknown as OrderResponse)
  }

  async getOrder(orderId: string): Promise<PayPalCapture> {
    this.assertEnabled()
    const { status, json } = await this.call(`/v2/checkout/orders/${encodeURIComponent(orderId)}`, { method: 'GET' })
    if (status >= 300) this.fail('getOrder', status, json)
    return this.summarise(json as unknown as OrderResponse)
  }
}
