import {
  Controller, Get, Post, Patch, Body, Param,
  Query, UseGuards, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { WarehousesService } from './warehouses.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard, Roles } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('warehouses')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('warehouses')
export class WarehousesController {
  constructor(private readonly warehousesService: WarehousesService) {}

  /**
   * POST /warehouses
   * Called after admin signs register_warehouse() on-chain via Freighter.
   */
  @Post()
  @Roles(UserRole.ADMIN)
  @UseGuards(RolesGuard)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a new warehouse (after on-chain tx)' })
  create(@Body() body: {
    id: string; name: string; managerAddress: string;
    location?: string; txHash?: string; registeredAtLedger?: number;
  }) {
    return this.warehousesService.create(body);
  }

  @Get()
  @ApiOperation({ summary: 'List warehouses' })
  @ApiQuery({ name: 'isActive', required: false, type: Boolean })
  @ApiQuery({ name: 'page',     required: false, type: Number })
  @ApiQuery({ name: 'limit',    required: false, type: Number })
  findAll(
    @Query('isActive') isActive?: boolean,
    @Query('page')     page?: number,
    @Query('limit')    limit?: number,
  ) {
    return this.warehousesService.findAll({ isActive, page, limit });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get warehouse detail with current stock' })
  findOne(@Param('id') id: string) { return this.warehousesService.findOne(id); }

  @Patch(':id/deactivate')
  @Roles(UserRole.ADMIN)
  @UseGuards(RolesGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate a warehouse' })
  deactivate(@Param('id') id: string) {
    return this.warehousesService.updateStatus(id, false);
  }

  @Patch(':id/reactivate')
  @Roles(UserRole.ADMIN)
  @UseGuards(RolesGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a warehouse' })
  reactivate(@Param('id') id: string) {
    return this.warehousesService.updateStatus(id, true);
  }
}
