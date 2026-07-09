// transfers.module.ts
import { Module } from '@nestjs/common';
import { TransfersController } from './transfers.controller';
import { TransfersService }    from './transfers.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ItemsModule }         from '../items/items.module';

@Module({
  imports:     [NotificationsModule, ItemsModule],
  controllers: [TransfersController],
  providers:   [TransfersService],
  exports:     [TransfersService],
})
export class TransfersModule {}
