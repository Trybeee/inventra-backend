import {
  Injectable, NotFoundException, ConflictException,
  ForbiddenException, Logger,
} from '@nestjs/common';
import { PrismaService }       from '../../common/prisma/prisma.service';
import { StellarService }      from '../../common/stellar/stellar.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WarehousesService }   from '../warehouses/warehouses.service';
import { ItemCategory, ItemStatus, NotificationType } from '@prisma/client';

@Injectable()
export class ItemsService {
  private readonly logger = new Logger(ItemsService.name);

  constructor(
    private readonly prisma:         PrismaService,
    private readonly stellar:        StellarService,
    private readonly notifications:  NotificationsService,
    private readonly warehouses:     WarehousesService,
  ) {}

  // ----------------------------------------------------------
  // CREATE — called after on-chain register_item() is confirmed
  // ----------------------------------------------------------

  async create(data: {
    id:                   string;
    name:                 string;
    description?:         string;
    category:             ItemCategory;
    ownerAddress:         string;
    warehouseId:          string;
    quantity:             number;
    unit:                 string;
    batchNumber?:         string;
    lowStockThreshold?:   number;
    tags?:                string[];
    imageUrl?:            string;
    txHash?:              string;
    registeredAtLedger?:  number;
  }) {
    const existing = await this.prisma.inventoryItem.findUnique({ where: { id: data.id } });
    if (existing) throw new ConflictException(`Item ${data.id} already exists`);

    const item = await this.prisma.inventoryItem.create({ data });

    // Increment warehouse item count
    await this.warehouses.incrementItemCount(data.warehouseId);

    this.logger.log(`Item registered: ${data.id} by ${data.ownerAddress}`);
    return item;
  }

  // ----------------------------------------------------------
  // READ
  // ----------------------------------------------------------

  async findAll(filters: {
    ownerAddress?:  string;
    warehouseId?:   string;
    category?:      ItemCategory;
    status?:        ItemStatus;
    search?:        string;
    tags?:          string[];
    page?:          number;
    limit?:         number;
  }) {
    const { ownerAddress, warehouseId, category, status, search, tags, page = 1, limit = 20 } = filters;

    const where: any = {};
    if (ownerAddress) where.ownerAddress = ownerAddress;
    if (warehouseId)  where.warehouseId  = warehouseId;
    if (category)     where.category     = category;
    if (status)       where.status       = status;
    if (tags?.length) where.tags         = { hasSome: tags };
    if (search) {
      where.OR = [
        { name:        { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { batchNumber: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.inventoryItem.findMany({
        where,
        include: {
          warehouse: { select: { id: true, name: true, location: true } },
          owner:     { select: { name: true, stellarAddress: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.inventoryItem.count({ where }),
    ]);

    return { data: items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async findOne(id: string) {
    const item = await this.prisma.inventoryItem.findUnique({
      where: { id },
      include: {
        warehouse:   { select: { id: true, name: true, location: true } },
        owner:       { select: { name: true, stellarAddress: true, company: true } },
        transfers:   { orderBy: { createdAt: 'desc' }, take: 20 },
        adjustments: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!item) throw new NotFoundException(`Item ${id} not found`);
    return item;
  }

  // ----------------------------------------------------------
  // STATUS UPDATES — called by EventsService after on-chain events
  // ----------------------------------------------------------

  async markTransferred(itemId: string, toOwnerAddress: string, toWarehouseId: string) {
    return this.prisma.inventoryItem.update({
      where: { id: itemId },
      data: {
        ownerAddress: toOwnerAddress,
        warehouseId:  toWarehouseId,
        status:       ItemStatus.ACTIVE,
      },
    });
  }

  async markFlagged(itemId: string) {
    return this.prisma.inventoryItem.update({
      where: { id: itemId },
      data: { status: ItemStatus.FLAGGED },
    });
  }

  async markUnflagged(itemId: string) {
    return this.prisma.inventoryItem.update({
      where: { id: itemId },
      data: { status: ItemStatus.ACTIVE },
    });
  }

  async markConsumed(itemId: string) {
    return this.prisma.inventoryItem.update({
      where: { id: itemId },
      data: { status: ItemStatus.CONSUMED, quantity: 0 },
    });
  }

  async updateQuantity(itemId: string, newQuantity: number) {
    const item = await this.prisma.inventoryItem.update({
      where: { id: itemId },
      data: { quantity: newQuantity },
    });

    // Low-stock alert
    await this.checkLowStock(item);

    return item;
  }

  // ----------------------------------------------------------
  // OWNERSHIP VERIFICATION — cross-checks DB and chain
  // ----------------------------------------------------------

  async verifyOwnership(itemId: string, address: string) {
    const dbItem = await this.prisma.inventoryItem.findUnique({ where: { id: itemId } });
    const dbOwns = dbItem?.ownerAddress === address;

    // Cross-check with on-chain state
    const chainOwns = await this.stellar.verifyOwnershipOnChain(itemId, address);

    return {
      verified:    dbOwns && chainOwns,
      dbOwnership: dbOwns,
      onChainOwnership: chainOwns,
      currentOwner: dbItem?.ownerAddress ?? null,
    };
  }

  // ----------------------------------------------------------
  // ON-CHAIN SYNC — reconcile DB with chain state
  // ----------------------------------------------------------

  async syncFromChain(itemId: string) {
    try {
      const onChainQty = await this.stellar.getOnChainQuantity(itemId);
      const item = await this.prisma.inventoryItem.findUnique({ where: { id: itemId } });
      if (!item) return;

      if (item.quantity !== onChainQty) {
        this.logger.warn(
          `Quantity mismatch for ${itemId}: DB=${item.quantity} chain=${onChainQty} — syncing`,
        );
        await this.prisma.inventoryItem.update({
          where: { id: itemId },
          data:  { quantity: onChainQty },
        });
      }
    } catch (error) {
      this.logger.error(`Failed to sync ${itemId}`, error.message);
    }
  }

  // ----------------------------------------------------------
  // LOW-STOCK DETECTION
  // ----------------------------------------------------------

  /**
   * Check if an item has fallen below its configured low-stock threshold.
   * If so, notify the owner via the NotificationsService.
   */
  private async checkLowStock(item: any) {
    if (!item.lowStockThreshold || item.quantity > item.lowStockThreshold) return;
    if (item.quantity === 0) return; // consumed — handled separately

    const owner = await this.prisma.user.findUnique({
      where: { stellarAddress: item.ownerAddress },
    });
    if (!owner) return;

    await this.notifications.notifyUser(
      owner.id,
      NotificationType.STOCK_LOW,
      `Low stock: ${item.name}`,
      `Stock for "${item.name}" (${item.id}) has fallen to ${item.quantity} ${item.unit}, below your threshold of ${item.lowStockThreshold} ${item.unit}.`,
      { itemId: item.id, quantity: item.quantity, threshold: item.lowStockThreshold },
    );
  }
}
