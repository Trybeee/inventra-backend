import {
  Controller, Get, Post, Body, Param,
  Query, UseGuards, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { AdjustmentsService } from './adjustments.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@ApiTags('adjustments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('adjustments')
export class AdjustmentsController {
  constructor(private readonly adjustmentsService: AdjustmentsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record a stock adjustment after on-chain tx is confirmed' })
  create(@Body() body: {
    id: string; itemId: string; adjustedByAddress: string;
    previousQuantity: number; newQuantity: number; reason: string;
    txHash?: string; adjustedAtLedger?: number;
  }) {
    return this.adjustmentsService.create(body);
  }

  @Get('item/:itemId')
  @ApiOperation({ summary: 'Get all adjustments for an item' })
  findByItem(
    @Param('itemId') itemId: string,
    @Query('page')   page?:  number,
    @Query('limit')  limit?: number,
  ) {
    return this.adjustmentsService.findByItem(itemId, page, limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single adjustment record' })
  findOne(@Param('id') id: string) { return this.adjustmentsService.findOne(id); }
}
