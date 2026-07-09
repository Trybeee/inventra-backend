// adjustments.module.ts
import { Module } from '@nestjs/common';
import { AdjustmentsController } from './adjustments.controller';
import { AdjustmentsService }    from './adjustments.service';
import { ItemsModule }           from '../items/items.module';

@Module({
  imports:     [ItemsModule],
  controllers: [AdjustmentsController],
  providers:   [AdjustmentsService],
  exports:     [AdjustmentsService],
})
export class AdjustmentsModule {}
