// events.module.ts
import { Module } from '@nestjs/common';
import { EventsService }    from './events.service';
import { EventsController } from './events.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { ItemsModule }         from '../items/items.module';
import { WarehousesModule }    from '../warehouses/warehouses.module';
import { TransfersModule }     from '../transfers/transfers.module';
import { AdjustmentsModule }   from '../adjustments/adjustments.module';

@Module({
  imports:     [NotificationsModule, ItemsModule, WarehousesModule, TransfersModule, AdjustmentsModule],
  providers:   [EventsService],
  controllers: [EventsController],
})
export class EventsModule {}
