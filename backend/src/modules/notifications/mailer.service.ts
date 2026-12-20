import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common'
import nodemailer, { type Transporter } from 'nodemailer'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'

export interface Mail {
  to: string
  subject: string
  text: string
}

/**
 * Sends transactional email. With SMTP_URL set it delivers through SMTP; otherwise messages are only
 * logged (development) and, in production, a warning says that nothing was delivered. In tests the
 * outbox lets assertions read the messages.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger('Mailer')
  private readonly transport?: Transporter
  readonly outbox: Mail[] = []

  constructor(@Inject(ENV) private readonly env: Env) {
    if (env.SMTP_URL) this.transport = nodemailer.createTransport(env.SMTP_URL)
  }

  async send(mail: Mail): Promise<void> {
    if (this.env.NODE_ENV === 'test') {
      this.outbox.push(mail)
      if (this.outbox.length > 200) this.outbox.shift()
      return
    }
    if (!this.transport) {
      if (this.env.NODE_ENV === 'production') {
        this.logger.warn(`No SMTP_URL configured: email "${mail.subject}" to ${mail.to} was NOT delivered`)
      } else {
        this.logger.log(`[dev email] to=${mail.to} subject="${mail.subject}"\n${mail.text}`)
      }
      return
    }
    try {
      await this.transport.sendMail({ from: this.env.MAIL_FROM, ...mail })
    } catch (err) {
      this.logger.error(`Failed to send "${mail.subject}" to ${mail.to}: ${String(err)}`)
    }
  }
}

@Global()
@Module({ providers: [MailerService], exports: [MailerService] })
export class NotificationsModule {}
