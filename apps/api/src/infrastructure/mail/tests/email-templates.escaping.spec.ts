import { EmailTemplatesService } from '../email-templates.service';

describe('EmailTemplatesService escaping', () => {
  const service = new EmailTemplatesService();
  const payload = '<img src=x onerror=alert(1)>';

  it('escapes user-supplied names in the vendor new-order email', () => {
    const html = service.newOrderForVendor({
      vendorStoreName: payload,
      orderNumber: 'NUT-1001',
      customerName: payload,
      items: [],
      totalAmount: 1000,
      currency: 'NGN',
      orderTotalForVendor: 1000,
    });
    expect(html).not.toContain(payload);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('escapes a cancellation reason and tolerates a missing one', () => {
    const base = {
      orderNumber: 'NUT-1002',
      customerName: 'Ada',
      items: [],
      refundProcessed: false,
      currency: 'NGN',
    };
    expect(service.orderCancelled({ ...base, reason: payload })).not.toContain(
      payload,
    );
    expect(() => service.orderCancelled(base)).not.toThrow();
  });
});
