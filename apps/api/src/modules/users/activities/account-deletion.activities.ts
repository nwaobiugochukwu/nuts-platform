import type { AccountDeletionActivityContract } from '@api/infrastructure/workflows/workflows/account-deletion.workflow';
import { Injectable, Logger } from '@nestjs/common';
import { UsersService } from '@api/modules/users/services/users.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';

@Injectable()
export class AccountDeletionActivities implements AccountDeletionActivityContract {
  private readonly logger = new Logger(AccountDeletionActivities.name);

  constructor(
    private readonly users: UsersService,
    private readonly prisma: PrismaService,
  ) {}

  async isAccountDeactivated(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true },
    });
    return user ? !user.isActive : false;
  }

  async deleteUserAccount(userId: string): Promise<void> {
    const deleted = await this.users.deleteSingleAccount(userId);
    if (deleted) {
      this.logger.log(
        `Permanently deleted account ${userId} via Temporal grace-period workflow.`,
      );
    } else {
      this.logger.debug(
        `Account ${userId} was already removed or reactivated; no deletion performed.`,
      );
    }
  }
}
