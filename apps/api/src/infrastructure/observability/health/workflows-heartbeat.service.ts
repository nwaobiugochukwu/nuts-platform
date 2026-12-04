import { Inject, Injectable, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../cache/redis.constants';
import { HeartbeatBeaconService } from './heartbeat-beacon.service';

/** The heartbeat of the `workflows` program. */
@Injectable()
export class WorkflowsHeartbeatService extends HeartbeatBeaconService {
  constructor(@Optional() @Inject(REDIS_CLIENT) redis?: Redis) {
    super('workflows', redis);
  }
}
