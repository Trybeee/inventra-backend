// transfers.service.ts
import { Injectable, ConflictException, Logger } from '@nestjs/common';
import { PrismaService }        from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ItemsService }         from '../items/items.service';
import { NotificationType }     from '@prisma/client';

@Injectable()
export class TransfersService {
  private readonly logger = new Logger(TransfersService.name);

  constructor(
    private readonly prisma:        PrismaService,
    private readonly notifications: NotificationsService,
    private readonly items:         ItemsService,
  ) {}

  /**
   * Register a transfer in the DB after the on-chain transfer_item() is confirmed.
   * Also updates the item's owner and warehouse if it was a full transfer.
   */
  async create(data: {
    id:               string;
    itemId:           string;
    fromOwnerAddress: string;
    toOwnerAddress:   string;
    fromWarehouseId:  string;
    toWarehouseId:    string;
    quantity:         number;
    note?:            string;
    txHash?:          string;
    transferredAtLedger?: number;
    totalItemQuantity?:   number; // original item quantity — used to detect full vs partial
  }) {
    const existing = await this.prisma.transfer.findUnique({ where: { id: data.id } });
    if (existing) throw new ConflictException(`Transfer ${data.id} already exists`);

    const transfer = await this.prisma.transfer.create({
      data: {
        id:                 data.id,
        itemId:             data.itemId,
        fromOwnerAddress:   data.fromOwnerAddress,
        toOwnerAddress:     data.toOwnerAddress,
        fromWarehouseId:    data.fromWarehouseId,
        toWarehouseId:      data.toWarehouseId,
        quantity:           data.quantity,
        note:               data.note,
        txHash:             data.txHash,
        transferredAtLedger:data.transferredAtLedger,
      },
    });

    // Full transfer — update item ownership and warehouse
    const isFullTransfer =
      data.totalItemQuantity !== undefined && data.quantity >= data.totalItemQuantity;

    if (isFullTransfer) {
      await this.items.markTransferred(data.itemId, data.toOwnerAddress, data.toWarehouseId);
    } else {
      // Partial — just deduct quantity from source item
      const item = await this.prisma.inventoryItem.findUnique({ where: { id: data.itemId } });
      if (item) {
        await this.items.updateQuantity(data.itemId, Math.max(0, item.quantity - data.quantity));
      }
    }

    // Notify recipient
    const toUser = await this.prisma.user.findUnique({
      where: { stellarAddress: data.toOwnerAddress },
    });
    if (toUser) {
      const item = await this.prisma.inventoryItem.findUnique({ where: { id: data.itemId } });
      await this.notifications.notifyUser(
        toUser.id,
        NotificationType.TRANSFER_RECEIVED,
        'Stock transfer received',
        `${data.quantity} ${item?.unit ?? 'units'} of "${item?.name ?? data.itemId}" have been transferred to you at warehouse ${data.toWarehouseId}.`,
        { transferId: data.id, itemId: data.itemId, quantity: data.quantity },
      );
    }

    this.logger.log(`Transfer recorded: ${data.id} — ${data.quantity} units of ${data.itemId}`);
    return transfer;
  }

  async findAll(filters: {
    itemId?:          string;
    fromOwnerAddress?: string;
    toOwnerAddress?:  string;
    warehouseId?:     string;
    page?:            number;
    limit?:           number;
  }) {
    const { itemId, fromOwnerAddress, toOwnerAddress, warehouseId, page = 1, limit = 20 } = filters;
    const where: any = {};
    if (itemId)            where.itemId            = itemId;
    if (fromOwnerAddress)  where.fromOwnerAddress  = fromOwnerAddress;
    if (toOwnerAddress)    where.toOwnerAddress    = toOwnerAddress;
    if (warehouseId) {
      where.OR = [
        { fromWarehouseId: warehouseId },
        { toWarehouseId:   warehouseId },
      ];
    }

    const [transfers, total] = await this.prisma.$transaction([
      this.prisma.transfer.findMany({
        where,
        include: { item: { select: { name: true, unit: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.transfer.count({ where }),
    ]);

    return { data: transfers, meta: { total, page, limit } };
  }

  async findOne(id: string) {
    const transfer = await this.prisma.transfer.findUnique({
      where: { id },
      include: {
        item:          { select: { name: true, unit: true, category: true } },
        fromWarehouse: { select: { name: true } },
        toWarehouse:   { select: { name: true } },
      },
    });
    if (!transfer) throw new Error(`Transfer ${id} not found`);
    return transfer;
  }
}
