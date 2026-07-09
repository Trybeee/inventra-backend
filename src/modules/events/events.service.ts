import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService }        from '../../common/prisma/prisma.service';
import { StellarService }       from '../../common/stellar/stellar.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ItemsService }         from '../items/items.service';
import { WarehousesService }    from '../warehouses/warehouses.service';
import { NotificationType }     from '@prisma/client';

/**
 * EventsService
 *
 * Polls Stellar RPC every 5 seconds for Inventra contract events:
 *
 *   warehouse_registered     → upsert warehouse in DB
 *   warehouse_deactivated    → mark warehouse inactive
 *   warehouse_reactivated    → mark warehouse active
 *   item_registered          → item already created via POST /items; update ledger info
 *   item_transferred         → update item owner + warehouse, notify recipient
 *   stock_adjusted           → update item quantity, run low-stock check
 *   item_flagged             → mark item FLAGGED, notify owner
 *   item_unflagged           → mark item ACTIVE
 *   item_consumed            → mark item CONSUMED
 *   admin_transferred        → log admin change
 */
@Injectable()
export class EventsService implements OnModuleInit {
  private readonly logger = new Logger(EventsService.name);
  private lastProcessedLedger = 0;

  constructor(
    private readonly prisma:        PrismaService,
    private readonly stellar:       StellarService,
    private readonly notifications: NotificationsService,
    private readonly items:         ItemsService,
    private readonly warehouses:    WarehousesService,
  ) {}

  async onModuleInit() {
    try {
      const latest = await this.stellar.getLatestLedger();
      this.lastProcessedLedger = Math.max(1, latest - 10);
      this.logger.log(`Event poller initialised at ledger ${this.lastProcessedLedger}`);
    } catch {
      this.lastProcessedLedger = 1;
      this.logger.warn('Could not fetch latest ledger on init');
    }
  }

  @Cron(CronExpression.EVERY_5_SECONDS)
  async pollEvents() {
    try {
      const events = await this.stellar.fetchContractEvents(this.lastProcessedLedger);
      if (!events.length) return;

      this.logger.log(`Processing ${events.length} chain event(s)`);
      for (const event of events) {
        await this.processEvent(event);
        this.lastProcessedLedger = Math.max(this.lastProcessedLedger, event.ledger + 1);
      }
    } catch (error) {
      this.logger.error('Event polling failed', error.message);
    }
  }

  private async processEvent(event: any) {
    const eventName = this.extractEventName(event);
    const payload   = this.extractPayload(event);

    await this.saveRawEvent(eventName, event, payload);

    switch (eventName) {
      case 'warehouse_registered':  return this.handleWarehouseRegistered(payload);
      case 'warehouse_deactivated': return this.handleWarehouseDeactivated(payload);
      case 'warehouse_reactivated': return this.handleWarehouseReactivated(payload);
      case 'item_registered':       return this.handleItemRegistered(payload);
      case 'item_transferred':      return this.handleItemTransferred(payload);
      case 'stock_adjusted':        return this.handleStockAdjusted(payload);
      case 'item_flagged':          return this.handleItemFlagged(payload);
      case 'item_unflagged':        return this.handleItemUnflagged(payload);
      case 'item_consumed':         return this.handleItemConsumed(payload);
      case 'admin_transferred':     return this.handleAdminTransferred(payload);
      default: this.logger.warn(`Unknown event: ${eventName}`);
    }
  }

  // ----------------------------------------------------------
  // EVENT HANDLERS
  // ----------------------------------------------------------

  private async handleWarehouseRegistered(payload: any) {
    const warehouseId = String(payload);
    this.logger.log(`Warehouse registered on-chain: ${warehouseId}`);
    // Warehouse was already created via POST /warehouses from the frontend.
    // This is a safety net for direct on-chain calls.
  }

  private async handleWarehouseDeactivated(payload: any) {
    const warehouseId = String(payload);
    await this.warehouses.updateStatus(warehouseId, false).catch(() => {});
    this.logger.log(`Warehouse deactivated: ${warehouseId}`);
  }

  private async handleWarehouseReactivated(payload: any) {
    const warehouseId = String(payload);
    await this.warehouses.updateStatus(warehouseId, true).catch(() => {});
    this.logger.log(`Warehouse reactivated: ${warehouseId}`);
  }

  private async handleItemRegistered(payload: any) {
    // Payload: (item_id, owner, warehouse_id, quantity)
    const [itemId] = this.toArray(payload);
    this.logger.log(`Item registered on-chain: ${itemId}`);
    // Item created via POST /items. No DB action needed here.
  }

  private async handleItemTransferred(payload: any) {
    // Payload: (item_id, from_owner, to_owner, to_warehouse, quantity)
    const [itemId, _from, toOwner, toWarehouse, qty] = this.toArray(payload);
    this.logger.log(`Transfer on-chain: ${qty} of ${itemId} to ${toOwner}`);

    // Sync the item record
    const item = await this.prisma.inventoryItem.findUnique({ where: { id: String(itemId) } });
    if (item && Number(qty) >= item.quantity) {
      await this.items.markTransferred(String(itemId), String(toOwner), String(toWarehouse));
    }

    // Notify recipient
    const toUser = await this.prisma.user.findUnique({
      where: { stellarAddress: String(toOwner) },
    });
    if (toUser && item) {
      await this.notifications.notifyUser(
        toUser.id,
        NotificationType.TRANSFER_RECEIVED,
        'Stock received',
        `${qty} ${item.unit} of "${item.name}" has been transferred to you.`,
        { itemId, quantity: qty },
      );
    }
  }

  private async handleStockAdjusted(payload: any) {
    // Payload: (item_id, adjusted_by, previous_qty, new_qty)
    const [itemId, _by, prevQty, newQty] = this.toArray(payload);
    this.logger.log(`Stock adjusted: ${itemId} ${prevQty} → ${newQty}`);

    await this.items.updateQuantity(String(itemId), Number(newQty));
    if (Number(newQty) === 0) {
      await this.items.markConsumed(String(itemId));
    }

    const item = await this.prisma.inventoryItem.findUnique({ where: { id: String(itemId) } });
    if (item) {
      await this.prisma.inventoryItem.update({
        where: { id: String(itemId) },
        data:  { updatedAtLedger: item.updatedAtLedger },
      });
    }
  }

  private async handleItemFlagged(payload: any) {
    const [itemId, reason] = this.toArray(payload);
    this.logger.log(`Item flagged: ${itemId} — ${reason}`);

    await this.items.markFlagged(String(itemId)).catch(() => {});

    const item  = await this.prisma.inventoryItem.findUnique({ where: { id: String(itemId) } });
    const owner = item
      ? await this.prisma.user.findUnique({ where: { stellarAddress: item.ownerAddress } })
      : null;

    if (owner && item) {
      await this.notifications.notifyUser(
        owner.id,
        NotificationType.ITEM_FLAGGED,
        `Item flagged for audit: ${item.name}`,
        `Your item "${item.name}" (${itemId}) has been flagged for audit. Reason: ${reason ?? 'Not specified'}.`,
        { itemId, reason },
      );
    }
  }

  private async handleItemUnflagged(payload: any) {
    const itemId = String(Array.isArray(payload) ? payload[0] : payload);
    await this.items.markUnflagged(itemId).catch(() => {});
    this.logger.log(`Item unflagged: ${itemId}`);

    const item  = await this.prisma.inventoryItem.findUnique({ where: { id: itemId } });
    const owner = item
      ? await this.prisma.user.findUnique({ where: { stellarAddress: item.ownerAddress } })
      : null;

    if (owner && item) {
      await this.notifications.notifyUser(
        owner.id,
        NotificationType.ITEM_UNFLAGGED,
        `Audit cleared: ${item.name}`,
        `The audit flag on "${item.name}" (${itemId}) has been cleared. The item is now active again.`,
        { itemId },
      );
    }
  }

  private async handleItemConsumed(payload: any) {
    const [itemId] = this.toArray(payload);
    await this.items.markConsumed(String(itemId)).catch(() => {});
    this.logger.log(`Item consumed: ${itemId}`);
  }

  private async handleAdminTransferred(payload: any) {
    const newAdmin = String(Array.isArray(payload) ? payload[0] : payload);
    this.logger.log(`Admin transferred to: ${newAdmin}`);
  }

  // ----------------------------------------------------------
  // HELPERS
  // ----------------------------------------------------------

  private toArray(payload: any): any[] {
    return Array.isArray(payload) ? payload : [payload];
  }

  private extractEventName(event: any): string {
    try { return event.topic?.[0]?.toString() ?? 'unknown'; }
    catch { return 'unknown'; }
  }

  private extractPayload(event: any): any {
    try { return event.value ? JSON.parse(JSON.stringify(event.value)) : null; }
    catch { return null; }
  }

  private async saveRawEvent(eventName: string, event: any, payload: any) {
    try {
      const itemId = this.extractItemId(payload);
      await this.prisma.chainEvent.create({
        data: {
          eventName,
          ledger:  event.ledger ?? 0,
          txHash:  event.txHash ?? '',
          payload: payload ?? {},
          itemId:  itemId || undefined,
        },
      });
    } catch (error) {
      this.logger.error('Failed to save raw event', error.message);
    }
  }

  private extractItemId(payload: any): string | null {
    const first = Array.isArray(payload) ? payload[0] : payload;
    return typeof first === 'string' ? first : null;
  }

  async findAll(itemId?: string, page = 1, limit = 20) {
    const where = itemId ? { itemId } : {};
    const [events, total] = await this.prisma.$transaction([
      this.prisma.chainEvent.findMany({
        where,
        orderBy: { ledger: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.chainEvent.count({ where }),
    ]);
    return { data: events, meta: { total, page, limit } };
  }
}
