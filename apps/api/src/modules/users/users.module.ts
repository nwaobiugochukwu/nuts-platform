import { UserDataExportService } from './services/user-data-export.service';
import { forwardRef, Module } from '@nestjs/common';
import { AuthCookiesModule } from '@api/modules/auth/auth-cookies.module';
import { AuthModule } from '@api/modules/auth/auth.module';
import { ReferralsModule } from '@api/modules/referrals/referrals.module';
import { UsersController } from './controllers/users.controller';
import { AdminUsersController } from './controllers/admin-users.controller';
import { UsersService } from './services/users.service';

@Module({
  imports: [
    AuthCookiesModule,
    forwardRef(() => AuthModule),
    forwardRef(() => ReferralsModule),
  ],
  controllers: [UsersController, AdminUsersController],
  providers: [UsersService, UserDataExportService],
  exports: [UsersService],
})
export class UsersModule {}
