import {
  Controller, Get, Post, Body, Param,
  Query, UseGuards, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ItemsService } from './items.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ItemCategory, ItemStatus } from '@prisma/client';

@ApiTags('items')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('items')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  /**
   * POST /items
   * Called by the frontend after the owner signs register_item() on-chain.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register inventory item in DB after on-chain tx' })
  create(@Body() body: {
    id: string; name: string; description?: string;
    category: ItemCategory; ownerAddress: string;
    warehouseId: string; quantity: number; unit: string;
    batchNumber?: string; lowStockThreshold?: number;
    tags?: string[]; imageUrl?: string;
    txHash?: string; registeredAtLedger?: number;
  }) {
    return this.itemsService.create(body);
  }

  @Get()
  @ApiOperation({ summary: 'List inventory items with filters' })
  @ApiQuery({ name: 'ownerAddress', required: false })
  @ApiQuery({ name: 'warehouseId',  required: false })
  @ApiQuery({ name: 'category',     required: false, enum: ItemCategory })
  @ApiQuery({ name: 'status',       required: false, enum: ItemStatus })
  @ApiQuery({ name: 'search',       required: false })
  @ApiQuery({ name: 'page',         required: false, type: Number })
  @ApiQuery({ name: 'limit',        required: false, type: Number })
  findAll(
    @Query('ownerAddress') ownerAddress?: string,
    @Query('warehouseId')  warehouseId?: string,
    @Query('category')     category?: ItemCategory,
    @Query('status')       status?: ItemStatus,
    @Query('search')       search?: string,
    @Query('page')         page?: number,
    @Query('limit')        limit?: number,
  ) {
    return this.itemsService.findAll({ ownerAddress, warehouseId, category, status, search, page, limit });
  }

  @Get('my')
  @ApiOperation({ summary: 'Get all items owned by the authenticated user' })
  findMy(
    @CurrentUser('stellarAddress') address: string,
    @Query('status') status?: ItemStatus,
    @Query('warehouseId') warehouseId?: string,
  ) {
    return this.itemsService.findAll({ ownerAddress: address, status, warehouseId });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get full item detail with transfer and adjustment history' })
  findOne(@Param('id') id: string) { return this.itemsService.findOne(id); }

  @Get(':id/verify-ownership')
  @ApiOperation({ summary: 'Verify item ownership on-chain and in DB' })
  verifyOwnership(
    @Param('id') id: string,
    @Query('address') address: string,
  ) {
    return this.itemsService.verifyOwnership(id, address);
  }

  @Post(':id/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sync item quantity from on-chain state' })
  sync(@Param('id') id: string) { return this.itemsService.syncFromChain(id); }
}
