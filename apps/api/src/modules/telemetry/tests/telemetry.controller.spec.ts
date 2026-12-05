import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  TelemetryController,
  normalizeWebVitalRoute,
} from '../controllers/telemetry.controller';
import { WebVitalDto } from '../dto/web-vital.dto';

const problems = (body: unknown) =>
  validateSync(plainToInstance(WebVitalDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).map((e) => Object.values(e.constraints ?? {}).join('; '));

describe('normalizeWebVitalRoute', () => {
  it.each([
    ['', 'home'],
    ['/', 'home'],
    ['/product/leather-sandals', 'product'],
    ['/product/6e8cfef0-cf41-46c8-8cbf-b7e0f7d328b8', 'product'],
    ['category/fashion-and-apparel/womens-clothing', 'category'],
    ['/order-success?ref=abc', 'order-success'],
    ['/checkout#pay', 'checkout'],
    ['/Cart', 'cart'],
    ['/something-new', 'other'],
    ['/../etc/passwd', 'other'],
  ])('%s is filed under %s', (route, expected) => {
    expect(normalizeWebVitalRoute(route)).toBe(expected);
  });

  it('never makes a label from what the visitor typed', () => {
    const labels = new Set(
      ['/a', '/b', '/c', '/x'.repeat(40)].map(normalizeWebVitalRoute),
    );

    expect([...labels]).toEqual(['other']);
  });
});

describe('WebVitalDto', () => {
  it('accepts the five measurements', () => {
    for (const metric of ['LCP', 'FCP', 'INP', 'TTFB', 'CLS']) {
      expect(problems({ metric, value: 1, route: '/' })).toEqual([]);
    }
  });

  it('refuses an unknown measurement, a negative or absurd value, and extra fields', () => {
    expect(problems({ metric: 'FID', value: 1, route: '/' })).not.toEqual([]);
    expect(problems({ metric: 'LCP', value: -1, route: '/' })).not.toEqual([]);
    expect(
      problems({ metric: 'LCP', value: 9_999_999, route: '/' }),
    ).not.toEqual([]);
    expect(
      problems({ metric: 'LCP', value: 1, route: '/', userId: 'u1' }),
    ).not.toEqual([]);
  });

  it('refuses a missing or very long route', () => {
    expect(problems({ metric: 'LCP', value: 1 })).not.toEqual([]);
    expect(
      problems({ metric: 'LCP', value: 1, route: 'x'.repeat(65) }),
    ).not.toEqual([]);
  });
});

describe('TelemetryController', () => {
  it('records the sample under its screen and keeps nothing else', () => {
    const metrics = { observeWebVital: jest.fn() };
    const controller = new TelemetryController(metrics as never);

    controller.reportWebVital({
      metric: 'LCP',
      value: 1840,
      route: '/product/some-slug',
    });

    expect(metrics.observeWebVital).toHaveBeenCalledWith(
      'LCP',
      'product',
      1840,
    );
  });
});
