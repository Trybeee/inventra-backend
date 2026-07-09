// adjustments.service.ts
import { Injectable, ConflictException, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ItemsService }  from '../items/items.service';

@Injectable()
export class AdjustmentsService {
  private readonly logger = new Logger(AdjustmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly items:  ItemsService,
  ) {}

  /**
   * Record a stock adjustment in DB after on-chain adjust_stock() is confirmed.
   * Also updates the item quantity in DB and triggers low-stock check.
   */
  async create(data: {
    id:               string;
    itemId:           string;
    adjustedByAddress:string;
    previousQuantity: number;
    newQuantity:      number;
    reason:           string;
    txHash?:          string;
    adjustedAtLedger?:number;
  }) {
    const existing = await this.prisma.stockAdjustment.findUnique({ where: { id: data.id } });
    if (existing) throw new ConflictException(`Adjustment ${data.id} already exists`);

    const adjustment = await this.prisma.stockAdjustment.create({ data });

    // Update item quantity (low-stock check happens inside updateQuantity)
    await this.items.updateQuantity(data.itemId, data.newQuantity);

    // If adjusted to zero — mark consumed
    if (data.newQuantity === 0) {
      await this.items.markConsumed(data.itemId);
    }

    this.logger.log(
      `Adjustment ${data.id}: ${data.itemId} ${data.previousQuantity} → ${data.newQuantity}`,
    );
    return adjustment;
  }

  async findByItem(itemId: string, page = 1, limit = 20) {
    const [adjustments, total] = await this.prisma.$transaction([
      this.prisma.stockAdjustment.findMany({
        where:   { itemId },
        orderBy: { createdAt: 'desc' },
        skip:    (page - 1) * limit,
        take:    limit,
      }),
      this.prisma.stockAdjustment.count({ where: { itemId } }),
    ]);
    return { data: adjustments, meta: { total, page, limit } };
  }

  async findOne(id: string) {
    const adj = await this.prisma.stockAdjustment.findUnique({
      where:   { id },
      include: { item: { select: { name: true, unit: true } } },
    });
    if (!adj) throw new Error(`Adjustment ${id} not found`);
    return adj;
  }
}
