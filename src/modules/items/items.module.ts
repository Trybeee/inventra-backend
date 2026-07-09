// items.module.ts
import { Module } from '@nestjs/common';
import { ItemsController } from './items.controller';
import { ItemsService }    from './items.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { WarehousesModule }    from '../warehouses/warehouses.module';

@Module({
  imports:     [NotificationsModule, WarehousesModule],
  controllers: [ItemsController],
  providers:   [ItemsService],
  exports:     [ItemsService],
})
export class ItemsModule {}
