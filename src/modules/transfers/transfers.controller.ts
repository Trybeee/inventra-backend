import {
  Controller, Get, Post, Body, Param,
  Query, UseGuards, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { TransfersService } from './transfers.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('transfers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record a transfer in DB after on-chain tx is confirmed' })
  create(@Body() body: {
    id: string; itemId: string;
    fromOwnerAddress: string; toOwnerAddress: string;
    fromWarehouseId: string; toWarehouseId: string;
    quantity: number; note?: string; txHash?: string;
    transferredAtLedger?: number; totalItemQuantity?: number;
  }) {
    return this.transfersService.create(body);
  }

  @Get()
  @ApiOperation({ summary: 'List transfers with filters' })
  @ApiQuery({ name: 'itemId',           required: false })
  @ApiQuery({ name: 'fromOwnerAddress', required: false })
  @ApiQuery({ name: 'toOwnerAddress',   required: false })
  @ApiQuery({ name: 'warehouseId',      required: false })
  @ApiQuery({ name: 'page',             required: false, type: Number })
  @ApiQuery({ name: 'limit',            required: false, type: Number })
  findAll(
    @Query('itemId')           itemId?: string,
    @Query('fromOwnerAddress') fromOwnerAddress?: string,
    @Query('toOwnerAddress')   toOwnerAddress?: string,
    @Query('warehouseId')      warehouseId?: string,
    @Query('page')             page?: number,
    @Query('limit')            limit?: number,
  ) {
    return this.transfersService.findAll({ itemId, fromOwnerAddress, toOwnerAddress, warehouseId, page, limit });
  }

  @Get('my')
  @ApiOperation({ summary: 'Get all transfers sent or received by the authenticated user' })
  findMy(
    @CurrentUser('stellarAddress') address: string,
    @Query('direction') direction?: 'sent' | 'received',
  ) {
    if (direction === 'sent')     return this.transfersService.findAll({ fromOwnerAddress: address });
    if (direction === 'received') return this.transfersService.findAll({ toOwnerAddress: address });
    return this.transfersService.findAll({ fromOwnerAddress: address });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single transfer record with full detail' })
  findOne(@Param('id') id: string) { return this.transfersService.findOne(id); }
}
