// notifications.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationType } from '@prisma/client';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private transporter: nodemailer.Transporter;

  constructor(
    private readonly prisma:  PrismaService,
    private readonly config:  ConfigService,
  ) {
    this.transporter = nodemailer.createTransport({
      host: this.config.get('SMTP_HOST'),
      port: this.config.get<number>('SMTP_PORT', 587),
      secure: false,
      auth: {
        user: this.config.get('SMTP_USER'),
        pass: this.config.get('SMTP_PASS'),
      },
    });
  }

  async notifyUser(
    userId:  string,
    type:    NotificationType,
    title:   string,
    message: string,
    data?:   Record<string, any>,
  ) {
    try {
      const notification = await this.prisma.notification.create({
        data: { userId, type, title, message, data: data ?? {} },
      });

      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (user?.email) {
        await this.sendEmail(user.email, title, message, type);
        await this.prisma.notification.update({
          where: { id: notification.id }, data: { emailSent: true },
        });
      }

      return notification;
    } catch (error) {
      this.logger.error(`Failed to notify user ${userId}`, error.message);
    }
  }

  async findForUser(userId: string, unreadOnly = false, page = 1, limit = 20) {
    const where: any = { userId };
    if (unreadOnly) where.read = false;
    const [notifications, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where, orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit, take: limit,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return { data: notifications, meta: { total, page, limit } };
  }

  async markRead(id: string, userId: string) {
    return this.prisma.notification.updateMany({ where: { id, userId }, data: { read: true } });
  }

  async markAllRead(userId: string) {
    return this.prisma.notification.updateMany({ where: { userId, read: false }, data: { read: true } });
  }

  private async sendEmail(to: string, subject: string, text: string, type: NotificationType) {
    const emoji: Partial<Record<NotificationType, string>> = {
      ITEM_REGISTERED:      '📦',
      ITEM_TRANSFERRED:     '🔄',
      ITEM_FLAGGED:         '⚠️',
      ITEM_UNFLAGGED:       '✅',
      ITEM_CONSUMED:        '📭',
      STOCK_ADJUSTED:       '📊',
      STOCK_LOW:            '🔔',
      WAREHOUSE_DEACTIVATED:'🏭',
      TRANSFER_RECEIVED:    '📬',
    };
    try {
      await this.transporter.sendMail({
        from:    this.config.get('EMAIL_FROM', 'noreply@inventra.io'),
        to,
        subject: `${emoji[type] ?? '📬'} Inventra — ${subject}`,
        text,
        html: `
          <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;">
            <h2 style="color:#0f172a;">Inventra</h2>
            <p style="color:#475569;line-height:1.6;">${text}</p>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;" />
            <small style="color:#94a3b8;">Inventra — Decentralized inventory on Stellar</small>
          </div>
        `,
      });
    } catch (error) {
      this.logger.error(`Email failed to ${to}`, error.message);
    }
  }
}
