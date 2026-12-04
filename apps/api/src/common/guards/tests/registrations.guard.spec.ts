import { ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformConfigProvider } from '@api/common/providers/platform-config.provider';
import { RegistrationsGuard } from '../registrations.guard';

describe('RegistrationsGuard', () => {
  let guard: RegistrationsGuard;
  let reflector: { getAllAndOverride: jest.Mock };
  let platform: { getPlatformConfig: jest.Mock };

  const mockContext = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
  } as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    };
    platform = {
      getPlatformConfig: jest.fn(),
    };
    guard = new RegistrationsGuard(reflector as unknown as Reflector, platform);
  });

  it('allows request when no registration decorator is present', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    const result = await guard.canActivate(mockContext);
    expect(result).toBe(true);
    expect(platform.getPlatformConfig).not.toHaveBeenCalled();
  });

  it('allows user registration when allowRegistrations is true', async () => {
    reflector.getAllAndOverride.mockReturnValue('user');
    platform.getPlatformConfig.mockResolvedValue({
      allowRegistrations: true,
      allowVendorRegistrations: true,
    });

    const result = await guard.canActivate(mockContext);
    expect(result).toBe(true);
  });

  it('throws ServiceUnavailableException when user registration is disabled', async () => {
    reflector.getAllAndOverride.mockReturnValue('user');
    platform.getPlatformConfig.mockResolvedValue({
      allowRegistrations: false,
      allowVendorRegistrations: true,
    });

    await expect(guard.canActivate(mockContext)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('allows vendor registration when allowVendorRegistrations is true', async () => {
    reflector.getAllAndOverride.mockReturnValue('vendor');
    platform.getPlatformConfig.mockResolvedValue({
      allowRegistrations: false,
      allowVendorRegistrations: true,
    });

    const result = await guard.canActivate(mockContext);
    expect(result).toBe(true);
  });

  it('throws ServiceUnavailableException when vendor registration is disabled', async () => {
    reflector.getAllAndOverride.mockReturnValue('vendor');
    platform.getPlatformConfig.mockResolvedValue({
      allowRegistrations: true,
      allowVendorRegistrations: false,
    });

    await expect(guard.canActivate(mockContext)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('keeps blocking while the switch is off: the decision comes from the platform service, not a cache', async () => {
    reflector.getAllAndOverride.mockReturnValue('user');
    platform.getPlatformConfig.mockResolvedValue({
      allowRegistrations: false,
      allowVendorRegistrations: true,
    });

    await expect(guard.canActivate(mockContext)).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(guard.canActivate(mockContext)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(platform.getPlatformConfig).toHaveBeenCalledTimes(2);
  });
});
