import {
  Injectable, NotFoundException, ConflictException, Logger,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class WarehousesService {
  private readonly logger = new Logger(WarehousesService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(data: {
    id: string;
    name: string;
    managerAddress: string;
    location?: string;
    txHash?: string;
    registeredAtLedger?: number;
  }) {
    const existing = await this.prisma.warehouse.findUnique({ where: { id: data.id } });
    if (existing) throw new ConflictException(`Warehouse ${data.id} already exists`);

    const warehouse = await this.prisma.warehouse.create({ data });
    this.logger.log(`Warehouse registered: ${data.id}`);
    return warehouse;
  }

  async findAll(params?: { isActive?: boolean; page?: number; limit?: number }) {
    const { isActive, page = 1, limit = 20 } = params ?? {};
    const where: any = {};
    if (isActive !== undefined) where.isActive = isActive;

    const [warehouses, total] = await this.prisma.$transaction([
      this.prisma.warehouse.findMany({
        where,
        include: { _count: { select: { items: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.warehouse.count({ where }),
    ]);

    return { data: warehouses, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async findOne(id: string) {
    const warehouse = await this.prisma.warehouse.findUnique({
      where: { id },
      include: {
        items: { where: { status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, take: 50 },
        _count: { select: { items: true, incomingTransfers: true, outgoingTransfers: true } },
      },
    });
    if (!warehouse) throw new NotFoundException(`Warehouse ${id} not found`);
    return warehouse;
  }

  async updateStatus(id: string, isActive: boolean) {
    return this.prisma.warehouse.update({ where: { id }, data: { isActive } });
  }

  async incrementItemCount(id: string) {
    return this.prisma.warehouse.update({
      where: { id },
      data: { itemCount: { increment: 1 } },
    });
  }
}
