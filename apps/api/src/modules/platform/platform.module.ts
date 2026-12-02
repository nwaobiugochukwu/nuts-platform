import { Module } from '@nestjs/common';
import { PrismaModule } from '@api/infrastructure/database/prisma.module';
import { CacheModule } from '@api/infrastructure/cache/cache.module';
import { AuditModule } from '@api/modules/audit/audit.module';
import { PlatformConfigProvider } from '@api/common/providers/platform-config.provider';
import { AdminPlatformController } from './controllers/admin-platform.controller';
import { PlatformService } from './services/platform.service';

@Module({
  imports: [PrismaModule, CacheModule, AuditModule],
  controllers: [AdminPlatformController],
  providers: [
    PlatformService,
    // The guards in common/ read the switches through this token, never through a feature module.
    { provide: PlatformConfigProvider, useExisting: PlatformService },
  ],
  exports: [PlatformService, PlatformConfigProvider],
})
export class PlatformModule {}
