import { EmailService } from '../email.service';

describe('EmailService vendor approval link', () => {
  const build = (origins?: string) => {
    const send = jest.fn().mockResolvedValue(undefined);
    const service = new EmailService(
      { send, verifyConnection: jest.fn() } as never,
      { executeEmail: (fn: () => Promise<unknown>) => fn() } as never,
      {
        get: (key: string) => (key === 'ALLOWED_ORIGINS' ? origins : undefined),
      } as never,
    );
    jest
      .spyOn(
        (service as unknown as { logger: { log: () => void } }).logger,
        'log',
      )
      .mockImplementation(() => undefined);
    return { send, service };
  };

  const sentHtml = async (origins?: string) => {
    const { send, service } = build(origins);
    await service.sendVendorApprovedEmail(
      'vendor@adastores.ng',
      'Ada Stores',
      'Ada',
    );
    return (send.mock.calls[0][0] as { html: string }).html;
  };

  it('links the vendor portal on the configured storefront, not a hardcoded host', async () => {
    const html = await sentHtml('http://localhost:3000, http://localhost:5173');

    expect(html).toContain('href="http://localhost:3000/auth/vendor/login"');
    expect(html).not.toContain('onrender.com');
  });

  it('ignores a trailing slash on the origin', async () => {
    expect(await sentHtml('https://shop.test/')).toContain(
      'href="https://shop.test/auth/vendor/login"',
    );
  });

  it('leaves the button out when no storefront address is configured', async () => {
    const html = await sentHtml(undefined);

    expect(html).not.toContain('Go to Vendor Portal');
    expect(html).toContain('Your Store is Live!');
  });
});
