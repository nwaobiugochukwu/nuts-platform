import { Module } from '@nestjs/common';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { CacheModule } from '@api/infrastructure/cache/cache.module';
import { AuditModule } from '@api/modules/audit/audit.module';
import { AdminAnnouncementsController } from './controllers/admin-announcements.controller';
import { AdminAnnouncementsService } from './services/admin-announcements.service';

@Module({
  imports: [PrismaModule, CacheModule, AuditModule],
  controllers: [AdminAnnouncementsController],
  providers: [AdminAnnouncementsService],
  exports: [AdminAnnouncementsService],
})
export class AnnouncementsModule {}
