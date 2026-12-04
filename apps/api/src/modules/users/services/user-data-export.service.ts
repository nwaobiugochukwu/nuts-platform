import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@api/infrastructure/database/prisma.service';

/** Most rows of any one kind in an export, so a very active account cannot make one huge response. */
const PER_SECTION_LIMIT = 5000;

/**
 * Everything the platform holds about one signed-in user, as a single JSON document the user can
 * download (the right of access). Credentials and session secrets are never included: not the
 * password hash, refresh tokens, or device fingerprints.
 */
@Injectable()
export class UserDataExportService {
  constructor(private readonly prisma: PrismaService) {}

  async exportFor(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        avatarUrl: true,
        role: true,
        authProvider: true,
        isEmailVerified: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!user) throw new NotFoundException('User account not found');

    const take = PER_SECTION_LIMIT;
    const [
      shippingAddresses,
      orders,
      reviews,
      wishlist,
      followedVendors,
      searches,
      wallet,
      referralCode,
    ] = await Promise.all([
      this.prisma.shippingAddress.findMany({ where: { userId }, take }),
      this.prisma.order.findMany({
        where: { userId },
        include: { orderItems: true },
        orderBy: { createdAt: 'desc' },
        take,
      }),
      this.prisma.review.findMany({ where: { userId }, take }),
      this.prisma.wishlistItem.findMany({ where: { userId }, take }),
      this.prisma.vendorFollow.findMany({ where: { userId }, take }),
      this.prisma.searchQuery.findMany({
        where: { userId },
        select: { query: true, resultsCount: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take,
      }),
      this.prisma.userWallet.findUnique({
        where: { userId },
        select: { balance: true, createdAt: true },
      }),
      this.prisma.referralCode.findUnique({ where: { userId } }),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      profile: user,
      shippingAddresses,
      orders,
      reviews,
      wishlist,
      followedVendors,
      searches,
      wallet,
      referralCode,
    };
  }
}
