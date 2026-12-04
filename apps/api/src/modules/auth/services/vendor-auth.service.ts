import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, ROLE } from '@prisma/client';
import * as bcrypt from 'bcrypt';

import { OtpService } from '@api/modules/auth/services/otp.service';
import { RefreshSessionService } from '@api/modules/auth/services/refresh-session.service';
import { GoogleAuthService } from '@api/modules/auth/services/google-auth.service';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import {
  TransactionRunnerService,
  type TransactionContext,
} from '@api/infrastructure/database/transaction-runner.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { AccountLockService } from '@api/modules/security/services/account-lock.service';
import {
  BCRYPT_COST_FACTOR,
  UNKNOWN_ACCOUNT_PASSWORD_HASH,
} from '@api/common/constants/bcrypt.constants';
import { generateSlug } from '@api/common/utils/slug.util';

import { CreateVendorDto } from '../../vendors/dto/create-vendor.dto';
import { VendorLoginDto } from '../../vendors/dto/update-vendor.dto';
import { VendorGoogleAuthDto } from '../../vendors/dto/vendor-google-auth.dto';
import { VendorResetPasswordDto } from '../../vendors/dto/vendor-reset-password.dto';
import { VendorProfileDto } from '../../vendors/dto/vendor-response.dto';
import type { AuthTokens } from '@api/modules/auth/types/auth.types';
import { auditDetails } from '@api/modules/audit/utils/audit-details.util';

export const vendorAuthSelect = {
  id: true,
  email: true,
  storeName: true,
  storeSlug: true,
  storeDescription: true,
  businessPhone: true,
  businessEmail: true,
  storeLogoUrl: true,
  storeLogoAltText: true,
  isVerified: true,
  isActive: true,
  isApproved: true,
  firstName: true,
  lastName: true,
  phone: true,
  tokenVersion: true,
  createdAt: true,
  updatedAt: true,
  avatarUrl: true,
  authProvider: true,
} as const;

export type VendorAuthRecord = Prisma.VendorGetPayload<{
  select: typeof vendorAuthSelect;
}>;

export interface VendorAuthSession {
  profile: VendorProfileDto;
  tokens: AuthTokens | null;
}

@Injectable()
export class VendorAuthService {
  private readonly logger = new Logger(VendorAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly otpService: OtpService,
    private readonly accountLockService: AccountLockService,
    private readonly refreshSessionService: RefreshSessionService,
    private readonly transactions: TransactionRunnerService,
    private readonly googleAuthService?: GoogleAuthService,
  ) {}

  async requestRegistrationOtp(email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const existingVendor = await this.prisma.vendor.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (existingVendor) {
      throw new ConflictException({
        code: 'ACCOUNT_ALREADY_EXISTS',
        message:
          'A vendor account with this email already exists. Please sign in instead.',
      });
    }

    await this.otpService.createOtp(normalizedEmail, 'vendor:registration');
  }

  // ---------------------------------------------------------------------------
  // REGISTER
  // ---------------------------------------------------------------------------

  async register(dto: CreateVendorDto): Promise<VendorAuthSession> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const slugSource = dto.storeSlug?.trim() || dto.storeName.trim();
    const storeSlug = generateSlug(slugSource);

    if (!storeSlug) {
      throw new BadRequestException('Invalid store slug or store name');
    }

    const existingVendor = await this.prisma.vendor.findFirst({
      where: {
        OR: [{ email: normalizedEmail }, { storeSlug }],
      },
      select: { id: true, email: true },
    });

    if (existingVendor) {
      if (existingVendor.email === normalizedEmail) {
        throw new ConflictException({
          code: 'ACCOUNT_ALREADY_EXISTS',
          message:
            'A vendor account with this email already exists. Please sign in instead.',
        });
      }
      throw new ConflictException('Email or store slug already in use');
    }

    await this.otpService.verifyOtp(
      normalizedEmail,
      dto.otpCode,
      'vendor:registration',
    );

    const hashedPassword = await bcrypt.hash(dto.password, BCRYPT_COST_FACTOR);

    let vendor: VendorAuthRecord;
    try {
      // The application-received email is sent by the vendor-lifecycle consumer of this event.
      vendor = await this.transactions.run(
        async (ctx) => {
          const created = await ctx.tx.vendor.create({
            data: {
              email: normalizedEmail,
              password: hashedPassword,
              storeName: dto.storeName.trim(),
              storeSlug,
              storeDescription: dto.storeDescription?.trim() ?? '',
              businessPhone: dto.businessPhone,
              businessEmail: dto.businessEmail?.trim() ?? '',
              firstName: dto.firstName?.trim() ?? '',
              lastName: dto.lastName?.trim() ?? '',
              phone: dto.phone,
              vendorWallet: {
                create: {},
              },
            },
            select: vendorAuthSelect,
          });
          await this.publishRegistered(ctx, created, 'LOCAL');
          return created;
        },
        { name: 'vendor.register', preset: 'short' },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const fields = Array.isArray(target)
          ? target.map(String)
          : typeof target === 'string'
            ? [target]
            : [];
        if (fields.some((field) => field.toLowerCase().includes('email'))) {
          throw new ConflictException({
            code: 'ACCOUNT_ALREADY_EXISTS',
            message:
              'A vendor account with this email already exists. Please sign in instead.',
          });
        }
        throw new ConflictException('Email or store slug already in use');
      }
      throw error;
    }

    auditDetails({
      entityId: vendor.id,
      payload: {
        email: vendor.email,
        storeName: vendor.storeName,
        storeSlug: vendor.storeSlug,
      },
    });

    // Vendor registration does NOT auto-login. Unapproved vendors cannot have an active session.
    return {
      profile: this.toVendorProfile(vendor),
      tokens: null,
    };
  }

  // ---------------------------------------------------------------------------
  // LOGIN
  // ---------------------------------------------------------------------------

  async login(dto: VendorLoginDto): Promise<VendorAuthSession> {
    const email = dto.email.trim().toLowerCase();
    const identifier = `vendor:${email}`;

    const vendor = await this.prisma.vendor.findUnique({
      where: { email },
      select: {
        ...vendorAuthSelect,
        password: true,
      },
    });

    const passwordMatches = await bcrypt.compare(
      dto.password,
      vendor?.password ?? UNKNOWN_ACCOUNT_PASSWORD_HASH,
    );

    if (vendor && !vendor.password) {
      throw new UnauthorizedException(
        'This vendor account was created with Google Sign-In. Please sign in with Google.',
      );
    }

    if (!vendor || !passwordMatches) {
      auditDetails({
        action: 'VENDOR_LOGIN_FAILED',
        entityId: vendor?.id,
        payload: { credentialType: 'email' },
      });
      await Promise.allSettled([
        this.accountLockService.recordFailedAttempt(identifier),
      ]);

      throw new UnauthorizedException('Invalid credentials');
    }

    if (!vendor.isActive) {
      throw new UnauthorizedException('Vendor account is deactivated');
    }

    if (!vendor.isApproved) {
      throw new UnauthorizedException('Vendor account is not approved yet');
    }

    void this.accountLockService
      .resetAttempts(identifier)
      .catch((error: unknown) => {
        this.logger.warn('Failed to reset vendor login attempts', error);
      });

    // Asynchronously upgrade password hash cost if stale
    const hashCost = vendor.password
      ? Number(vendor.password.split('$')[2])
      : 0;
    if (Number.isFinite(hashCost) && hashCost < BCRYPT_COST_FACTOR) {
      void bcrypt
        .hash(dto.password, BCRYPT_COST_FACTOR)
        .then((upgradedHash) =>
          this.prisma.vendor.update({
            where: { id: vendor.id },
            data: { password: upgradedHash },
          }),
        )
        .catch((error: unknown) => {
          this.logger.warn(
            'Failed to upgrade vendor password hash cost',
            error,
          );
        });
    }

    const session = await this.refreshSessionService.issueVendorSession({
      id: vendor.id,
      email: vendor.email,
      firstName: vendor.firstName,
      lastName: vendor.lastName,
      isActive: vendor.isActive,
      isApproved: vendor.isApproved,
      tokenVersion: vendor.tokenVersion,
    });

    auditDetails({
      action: 'VENDOR_LOGIN',
      entityId: vendor.id,
      payload: { role: 'VENDOR' },
    });

    return {
      profile: this.toVendorProfile(vendor),
      tokens: session.tokens,
    };
  }

  // ---------------------------------------------------------------------------
  // GOOGLE OAUTH
  // ---------------------------------------------------------------------------

  async googleAuth(
    dto: VendorGoogleAuthDto,
    ipAddress?: string,
    userAgent?: string,
    intent: 'login' | 'signup' = 'signup',
  ): Promise<VendorAuthSession> {
    if (!this.googleAuthService) {
      throw new BadRequestException('Google authentication is not configured');
    }

    const payload = await this.googleAuthService.verifyIdToken(dto.idToken);
    const identifier = `email:${payload.email}`;
    const accountExistsError = () =>
      new ConflictException({
        code: 'GOOGLE_ACCOUNT_EXISTS',
        message:
          'A vendor account with this Google email already exists. Please sign in instead.',
      });

    // 1. Existing vendor by googleId
    const existingByGoogleId = await this.prisma.vendor.findUnique({
      where: { googleId: payload.googleId },
      select: vendorAuthSelect,
    });

    if (existingByGoogleId && intent === 'signup') {
      throw accountExistsError();
    }

    if (existingByGoogleId) {
      if (!existingByGoogleId.isActive) {
        throw new UnauthorizedException('Vendor account is deactivated');
      }

      if (!existingByGoogleId.isApproved) {
        throw new UnauthorizedException('Vendor account is not approved yet');
      }

      void this.accountLockService
        .resetAttempts(identifier)
        .catch((err: unknown) => {
          this.logger.warn('Failed to reset vendor login attempts', err);
        });

      const session = await this.refreshSessionService.issueVendorSession({
        id: existingByGoogleId.id,
        email: existingByGoogleId.email,
        firstName: existingByGoogleId.firstName,
        lastName: existingByGoogleId.lastName,
        isActive: existingByGoogleId.isActive,
        isApproved: existingByGoogleId.isApproved,
        tokenVersion: existingByGoogleId.tokenVersion,
      });

      auditDetails({
        action: 'VENDOR_GOOGLE_LOGIN',
        entityId: existingByGoogleId.id,
        payload: { role: 'VENDOR', authProvider: 'GOOGLE' },
      });

      return {
        profile: this.toVendorProfile(existingByGoogleId),
        tokens: session.tokens,
      };
    }

    // 2. Existing vendor by email
    const existingByEmail = await this.prisma.vendor.findUnique({
      where: { email: payload.email },
      select: vendorAuthSelect,
    });

    if (existingByEmail && intent === 'signup') {
      throw accountExistsError();
    }

    if (existingByEmail) {
      if (!existingByEmail.isActive) {
        throw new UnauthorizedException('Vendor account is deactivated');
      }

      const linkedVendor = await this.prisma.vendor.update({
        where: { id: existingByEmail.id },
        data: {
          googleId: payload.googleId,
          avatarUrl: existingByEmail.avatarUrl ?? payload.avatarUrl,
          isVerified: true,
        },
        select: vendorAuthSelect,
      });

      if (!linkedVendor.isApproved) {
        return {
          profile: this.toVendorProfile(linkedVendor),
          tokens: null,
        };
      }

      void this.accountLockService
        .resetAttempts(identifier)
        .catch((err: unknown) => {
          this.logger.warn('Failed to reset vendor login attempts', err);
        });

      const session = await this.refreshSessionService.issueVendorSession({
        id: linkedVendor.id,
        email: linkedVendor.email,
        firstName: linkedVendor.firstName,
        lastName: linkedVendor.lastName,
        isActive: linkedVendor.isActive,
        isApproved: linkedVendor.isApproved,
        tokenVersion: linkedVendor.tokenVersion,
      });

      auditDetails({
        action: 'VENDOR_GOOGLE_ACCOUNT_LINKED',
        entityId: linkedVendor.id,
        payload: {
          role: 'VENDOR',
          previousProvider: existingByEmail.authProvider,
        },
      });

      return {
        profile: this.toVendorProfile(linkedVendor),
        tokens: session.tokens,
      };
    }

    if (intent === 'login') {
      throw new UnauthorizedException({
        code: 'GOOGLE_ACCOUNT_NOT_FOUND',
        message:
          'No vendor account is associated with this Google account. Please sign up first.',
      });
    }

    // 3. New vendor registration via Google
    if (!dto.storeName?.trim()) {
      throw new BadRequestException(
        'storeName is required for new vendor registration',
      );
    }

    const effectiveStoreName = dto.storeName.trim();

    const baseSlug =
      generateSlug(effectiveStoreName) ||
      `store-${Math.random().toString(36).slice(2, 8)}`;

    const storeSlug = baseSlug;

    const slugExists = await this.prisma.vendor.findUnique({
      where: { storeSlug },
      select: { id: true },
    });

    const finalSlug = slugExists
      ? `${storeSlug}-${Math.random().toString(36).slice(2, 7)}`
      : storeSlug;

    let newVendor: VendorAuthRecord;
    try {
      newVendor = await this.transactions.run(
        async (ctx) => {
          const created = await ctx.tx.vendor.create({
            data: {
              email: payload.email,
              password: null,
              googleId: payload.googleId,
              authProvider: 'GOOGLE',
              avatarUrl: payload.avatarUrl,
              firstName: payload.firstName,
              lastName: payload.lastName,
              storeName: effectiveStoreName,
              storeSlug: finalSlug,
              storeDescription: dto.storeDescription?.trim() ?? '',
              businessPhone: dto.businessPhone,
              businessEmail: dto.businessEmail?.trim() ?? payload.email,
              isVerified: true,
              isApproved: false,
              vendorWallet: {
                create: {},
              },
            },
            select: vendorAuthSelect,
          });
          await this.publishRegistered(ctx, created, 'GOOGLE');
          return created;
        },
        { name: 'vendor.register-google', preset: 'short' },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const fields = Array.isArray(target)
          ? target.map(String)
          : typeof target === 'string'
            ? [target]
            : [];
        if (
          fields.some((field) => {
            const normalizedField = field.toLowerCase();
            return (
              normalizedField.includes('email') ||
              normalizedField.includes('googleid')
            );
          })
        ) {
          throw accountExistsError();
        }
        throw new ConflictException('Email or store slug already in use');
      }
      throw error;
    }

    auditDetails({
      action: 'VENDOR_GOOGLE_REGISTER',
      entityId: newVendor.id,
      payload: {
        email: newVendor.email,
        storeName: newVendor.storeName,
        storeSlug: newVendor.storeSlug,
        authProvider: 'GOOGLE',
      },
    });

    return {
      profile: this.toVendorProfile(newVendor),
      tokens: null,
    };
  }

  // ---------------------------------------------------------------------------
  // TOKEN REFRESH
  // ---------------------------------------------------------------------------

  async refresh(
    vendorId: string,
    expectedRefreshId: string,
    sessionId?: string,
  ): Promise<VendorAuthSession> {
    const session = await this.refreshSessionService.refresh({
      sub: vendorId,
      role: ROLE.VENDOR,
      refreshId: expectedRefreshId,
      ...(sessionId ? { sessionId } : {}),
    });

    const vendor = await this.prisma.vendor.findUnique({
      where: { id: vendorId },
      select: vendorAuthSelect,
    });

    if (!vendor) {
      throw new UnauthorizedException('Vendor not found');
    }

    return {
      profile: this.toVendorProfile(vendor),
      tokens: session.tokens,
    };
  }

  // ---------------------------------------------------------------------------
  // LOGOUT
  // ---------------------------------------------------------------------------

  async logout(
    vendorId: string,
    ipAddress?: string,
    userAgent?: string,
    sessionId?: string,
  ): Promise<void> {
    // Sign out THIS device only; legacy tokens (no session id) revoke the account's legacy session.
    if (sessionId) {
      await this.refreshSessionService.revokeAccountSession(sessionId);
    } else {
      await this.refreshSessionService.revokeSession(vendorId, ROLE.VENDOR);
    }

    auditDetails({
      entityId: vendorId,
    });
  }

  // ---------------------------------------------------------------------------
  // PASSWORD RESET
  // ---------------------------------------------------------------------------

  async resetPassword(dto: VendorResetPasswordDto): Promise<void> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const vendor = await this.prisma.vendor.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, firstName: true },
    });

    if (!vendor) {
      throw new BadRequestException('Invalid email or reset code');
    }

    await this.otpService.verifyOtp(
      normalizedEmail,
      dto.otpCode,
      'password-reset',
    );

    const hashedPassword = await bcrypt.hash(
      dto.newPassword,
      BCRYPT_COST_FACTOR,
    );

    // The new password and the "password changed" event commit together; the confirmation
    // email is sent by a consumer of the event.
    await this.transactions.run(
      async (ctx) => {
        await ctx.tx.vendor.update({
          where: { id: vendor.id },
          data: {
            password: hashedPassword,
            refreshToken: null,
            refreshTokenId: null,
            tokenVersion: { increment: 1 },
          },
        });
        await ctx.publish({
          type: DomainEvents.USER_PASSWORD_CHANGED,
          aggregate: { type: 'vendor', id: vendor.id },
          actor: { type: 'vendor', id: vendor.id },
          payload: {
            userId: vendor.id,
            email: normalizedEmail,
            firstName: vendor.firstName,
            role: 'VENDOR',
            via: 'password-reset',
          },
        });
      },
      { name: 'vendor.reset-password', preset: 'short' },
    );

    await this.refreshSessionService.revokeSession(vendor.id, ROLE.VENDOR);

    auditDetails({
      entityId: vendor.id,
    });
  }

  // ---------------------------------------------------------------------------
  // HELPER
  // ---------------------------------------------------------------------------

  private async publishRegistered(
    ctx: TransactionContext,
    vendor: VendorAuthRecord,
    authProvider: 'LOCAL' | 'GOOGLE',
  ): Promise<void> {
    await ctx.publish({
      type: DomainEvents.VENDOR_REGISTERED,
      aggregate: { type: 'vendor', id: vendor.id },
      actor: { type: 'vendor', id: vendor.id },
      payload: {
        vendorId: vendor.id,
        email: vendor.email,
        storeName: vendor.storeName,
        firstName: vendor.firstName || null,
        authProvider,
      },
    });
  }

  toVendorProfile(vendor: VendorAuthRecord): VendorProfileDto {
    return {
      id: vendor.id,
      email: vendor.email,
      storeName: vendor.storeName,
      storeSlug: vendor.storeSlug,
      storeLogo: vendor.storeLogoUrl,
      storeLogoUrl: vendor.storeLogoUrl,
      storeLogoAltText: vendor.storeLogoAltText,
      storeDescription: vendor.storeDescription,
      businessPhone: vendor.businessPhone,
      businessEmail: vendor.businessEmail,
      isVerified: vendor.isVerified,
      isActive: vendor.isActive,
      isApproved: vendor.isApproved,
      firstName: vendor.firstName,
      lastName: vendor.lastName,
      phone: vendor.phone,
      createdAt: vendor.createdAt,
      updatedAt: vendor.updatedAt,
    };
  }
}
