import { ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import { PlatformConfigProvider } from '@api/common/providers/platform-config.provider';
import { MaintenanceModeGuard } from '../maintenance-mode.guard';

describe('MaintenanceModeGuard', () => {
  let guard: MaintenanceModeGuard;
  let platform: { getPlatformConfig: jest.Mock };

  const contextFor = (
    path: string,
    options: { method?: string; role?: string } = {},
  ) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          method: options.method ?? 'GET',
          path,
          user: options.role ? { role: options.role } : undefined,
        }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    platform = {
      getPlatformConfig: jest.fn().mockResolvedValue({
        maintenanceMode: true,
        maintenanceMessage: 'Back soon',
        announcement: 'Back soon',
        allowRegistrations: true,
        allowVendorRegistrations: true,
      }),
    };
    guard = new MaintenanceModeGuard(platform);
  });

  it('blocks ordinary requests with the maintenance message', async () => {
    await expect(
      guard.canActivate(contextFor('/api/v1/products')),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('lets everyone through when maintenance mode is off', async () => {
    platform.getPlatformConfig.mockResolvedValue({ maintenanceMode: false });

    await expect(
      guard.canActivate(contextFor('/api/v1/products')),
    ).resolves.toBe(true);
  });

  it('lets administrators through', async () => {
    await expect(
      guard.canActivate(contextFor('/api/v1/products', { role: 'ADMIN' })),
    ).resolves.toBe(true);
    expect(platform.getPlatformConfig).not.toHaveBeenCalled();
  });

  it.each([
    '/api/v1/payments/webhook',
    '/api/v1/payments/webhook/',
    '/api/v1/Payments/Webhook',
    '/api/v1/health',
    '/api/v1/admin/auth/login',
  ])('keeps %s reachable during maintenance', async (path) => {
    await expect(
      guard.canActivate(contextFor(path, { method: 'POST' })),
    ).resolves.toBe(true);
    expect(platform.getPlatformConfig).not.toHaveBeenCalled();
  });

  it('does not open other payment routes', async () => {
    await expect(
      guard.canActivate(
        contextFor('/api/v1/payments/initialize', { method: 'POST' }),
      ),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('lets CORS pre-flight requests through', async () => {
    await expect(
      guard.canActivate(contextFor('/api/v1/products', { method: 'OPTIONS' })),
    ).resolves.toBe(true);
  });
});
