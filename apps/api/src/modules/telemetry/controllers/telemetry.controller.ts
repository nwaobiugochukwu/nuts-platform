import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '@api/common/decorators/public.decorator';
import { RelaxedThrottle } from '@api/common/decorators/custom-throttler.decorator';
import { MetricsService } from '@api/infrastructure/observability/metrics/metrics.service';
import {
  WEB_VITAL_ROUTES,
  WebVitalDto,
  type WebVitalRoute,
} from '../dto/web-vital.dto';

/** Maps what the browser sent onto a screen name from the fixed list. */
export function normalizeWebVitalRoute(route: string): WebVitalRoute {
  const first = route.replace(/^\/+/, '').split(/[/?#]/)[0].toLowerCase();
  if (first === '') return 'home';
  return (WEB_VITAL_ROUTES as readonly string[]).includes(first)
    ? (first as WebVitalRoute)
    : 'other';
}

/**
 * Receives the page timings the storefront measures in the visitor's browser (largest paint, layout
 * shift, interaction delay, first byte), so the real speed of each screen can be charted. It stores
 * nothing about the visitor: only a count in a histogram, filed under one of a fixed list of screens.
 */
@ApiTags('TELEMETRY')
@Public()
@Controller('telemetry')
export class TelemetryController {
  constructor(private readonly metrics: MetricsService) {}

  @Post('web-vitals')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RelaxedThrottle()
  @ApiOperation({
    summary: 'Report one page timing measured in the browser',
    description:
      'Called by the storefront with navigator.sendBeacon. Answers 204 and keeps only a histogram sample.',
  })
  reportWebVital(@Body() body: WebVitalDto): void {
    this.metrics.observeWebVital(
      body.metric,
      normalizeWebVitalRoute(body.route),
      body.value,
    );
  }
}
