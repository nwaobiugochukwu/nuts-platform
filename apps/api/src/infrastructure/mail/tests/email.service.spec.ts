import { EmailService } from '../email.service';

describe('EmailService new-device sign-in email', () => {
  const send = jest.fn().mockResolvedValue(undefined);
  let service: EmailService;

  beforeEach(() => {
    send.mockClear();
    service = new EmailService(
      { send, verifyConnection: jest.fn() } as never,
      { executeEmail: (fn: () => Promise<unknown>) => fn() } as never,
    );
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
  });

  it('tells the customer the device, the time in Lagos and the address, and what to do', async () => {
    await service.sendNewDeviceLoginEmail('ada@acmemail.ng', 'Ada', {
      device: 'Safari on iOS',
      ip: '102.89.1.1',
      signedInAt: new Date('2026-11-28T10:00:00.000Z'),
    });

    const message = send.mock.calls[0][0];
    expect(message.to).toBe('ada@acmemail.ng');
    expect(message.subject).toBe('New sign-in to your NUTS account');
    expect(message.html).toContain('Hello Ada');
    expect(message.html).toContain('Safari on iOS');
    expect(message.html).toContain('102.89.1.1');
    expect(message.html).toContain('11:00'); // 10:00 UTC is 11:00 in Lagos
    expect(message.html).toMatch(/reset your\s+password/);
  });

  it('escapes anything that came from the browser, so a crafted User-Agent cannot inject markup', async () => {
    await service.sendNewDeviceLoginEmail('ada@acmemail.ng', '<b>Ada</b>', {
      device: '<script>alert(1)</script>',
      ip: '"><img src=x>',
      signedInAt: new Date(),
    });

    const html: string = send.mock.calls[0][0].html;
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x>');
    expect(html).not.toContain('<b>Ada</b>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('copes with an unknown address', async () => {
    await service.sendNewDeviceLoginEmail('ada@acmemail.ng', '', {
      device: 'Unknown device',
      ip: null,
      signedInAt: new Date(),
    });

    expect(send.mock.calls[0][0].html).toContain('not available');
    expect(send.mock.calls[0][0].html).toContain('Hello Customer');
  });
});

describe('EmailService reserved test domains', () => {
  const send = jest.fn().mockResolvedValue(undefined);
  let service: EmailService;

  beforeEach(() => {
    send.mockClear();
    service = new EmailService(
      { send, verifyConnection: jest.fn() } as never,
      { executeEmail: (fn: () => Promise<unknown>) => fn() } as never,
    );
    jest
      .spyOn((service as any).logger, 'debug')
      .mockImplementation(() => undefined);
  });

  it.each([
    'seed-user-1@seed.nuts.test',
    'someone@mail.invalid',
    'dev@app.localhost',
    'UPPER@SEED.NUTS.TEST',
    // The .example top-level domain and the example.com / .net / .org domains: documentation
    // addresses that can never receive mail (the development data uses them).
    'ada.okafor@gmail.example',
    'vendor.ekotech@example.com',
    'someone@example.net',
    'someone@example.org',
    'someone@mail.example.com',
  ])('does not send to %s', async (to) => {
    await service.sendEmail({ to, subject: 'Hello', html: '<p>Hi</p>' });

    expect(send).not.toHaveBeenCalled();
  });

  it('does not mistake a real domain that merely contains the word for a reserved one', async () => {
    await service.sendEmail({
      to: 'ada@myexample.com',
      subject: 'Hello',
      html: '<p>Hi</p>',
    });

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends to a real address', async () => {
    await service.sendEmail({
      to: 'ada@acmemail.ng',
      subject: 'Hello',
      html: '<p>Hi</p>',
    });

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('drops only the test-domain recipients from a mixed list', async () => {
    await service.sendEmail({
      to: ['ada@acmemail.ng', 'seed-user-1@seed.nuts.test'],
      subject: 'Hello',
      html: '<p>Hi</p>',
    });

    expect(send.mock.calls[0][0].to).toEqual(['ada@acmemail.ng']);
  });
});
