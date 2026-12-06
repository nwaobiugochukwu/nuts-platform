# Resilience drills

Seven checks that prove the stack survives the failures it is built for. Run them on the local stack (`npm run dev`) after changing queues, consumers, workflows or the process layout. Last run: 4 December 2026, all passed.

## 1. Temporal server restarts while a workflow is waiting

**Proves:** a durable timer survives the Temporal server going down; the worker reconnects and the workflow finishes on time.

```bash
# Start a harmless workflow that waits 75 seconds, then echoes a message.
docker exec nuts-dev-temporal temporal workflow start --namespace nuts-dev \
  --type sampleDelayedEchoWorkflow --task-queue nuts-default \
  --workflow-id drill-temporal-restart-1 \
  --input '{"message":"survived-the-restart","delayMs":75000}'

docker stop nuts-dev-temporal; sleep 20; docker start nuts-dev-temporal   # server down mid-timer

# After the 75 seconds are up:
docker exec nuts-dev-temporal temporal workflow describe --namespace nuts-dev --workflow-id drill-temporal-restart-1
docker exec nuts-dev-temporal temporal workflow show     --namespace nuts-dev --workflow-id drill-temporal-restart-1
```

**Pass:** status `COMPLETED`, result `"echo: survived-the-restart"`, and `TimerFired` about 75 seconds after `TimerStarted` (the 22-second outage does not move it).

**Result (4 Dec 2026):** timer started 22:41:22, fired 22:42:37, completed with the right result. Temporal's data is persisted in the `nuts_app_temporal_data` volume, so nothing was lost.

## 2. The workflow worker restarts while a workflow is waiting

Same as drill 1, but run `docker restart nuts-dev-workflows` about 8 seconds in and use a 50 second delay.

**Result (4 Dec 2026):** the worker was back healthy in under a minute; the workflow completed with `"echo: worker-came-back"`.

## 3. Two copies of the events process (consumers) at once

**Proves:** two copies share the queues without doing any work twice, a redelivered message is skipped, and killing a copy loses nothing.

1. Start a second copy from the same image, mounts and configuration. Write the first container's environment to a private file (do not print it), then:

   ```bash
   docker inspect nuts-dev-events --format '{{range .Config.Env}}{{println .}}{{end}}' > /tmp/events2.env && chmod 600 /tmp/events2.env
   docker run -d --name nuts-dev-events-copy2 --network nuts-dev-network \
     --volumes-from nuts-dev-events --env-file /tmp/events2.env nuts/api:dev npm run dev:role
   ```

   Wait about a minute for `Role "events" started`.
2. From the `nuts-dev-api` container, publish test messages to `q.nuts.emails` with the `amqplib` package and the container's own `RABBITMQ_URL`. Address them to a reserved test domain (`@drill.example`) so nothing is sent. Use a random `messageId` for each; send 20 of them twice with the same id (a redelivery).
3. Count `Consuming email dispatch to: ...@drill.example` lines in each copy's logs (work done) and `Skipping email message` lines (duplicates skipped).
4. Publish 300 more and `docker kill nuts-dev-events-copy2` a second in. Count again.
5. Remove the copy and the environment file: `docker rm -f nuts-dev-events-copy2; rm /tmp/events2.env`.

**Pass:** work done equals the number of distinct messages, skipped equals the number of repeats, and nothing is left in the queues.

**Result (4 Dec 2026):** 80 distinct messages produced 80 runs (43 and 37 across the two copies) and all 20 repeats were skipped. With one copy killed mid-burst, 300 of 300 messages were processed (279 and 21) and every queue ended empty. The guard behind this is `ProcessedEventService.runOnce` (a claim row per consumer and message id), described in [Dead letters and failed events](dead-letters.md).

## 4. Redis stops during traffic (5 December 2026)

**Proves:** a cache outage degrades to the database quickly and recovers by itself.

```bash
docker stop nuts-dev-redis      # probe categories, products, campaigns, the starter shelf, /health/ready
docker start nuts-dev-redis
```

**Found:** before the fix every request waited about 10 s (the Redis command timeout) and the first pass
returned the data only after that wait. **Fixed:** commands are cut off after 1.5 s
(`REDIS_COMMAND_TIMEOUT_MS`), rate limiting counts per process at once when Redis is not ready.
**Result:** reads answered in 17 to 200 ms with Redis down, `/health/ready` answered 503 (by design) and returned to 200 within
10 s of Redis starting.

## 5. RabbitMQ stops during traffic (5 December 2026)

**Proves:** writes never wait on the broker and no event is lost.

```bash
docker stop nuts-dev-rabbitmq   # sign in, add to the cart, clear the cart; count outbox_events by status
docker start nuts-dev-rabbitmq
```

**Result:** every request succeeded; one event stayed `PENDING` while the broker was down; the events program logged
"relay paused", reconnected about 35 s after the broker returned, bound its 32 consumers and the event became `PUBLISHED`.

## 6. Postgres stops during traffic (5 December 2026)

**Proves:** a database outage is reported as "try again", not as a bug, and recovery needs no restart.

**Found:** the first run answered after 7 to 17 s and one route answered 400 (an unmapped connection error).
**Fixed:** connection failures and pool timeouts (`P1001`, `P1002`, `P1008`, `P1017`, `P2024`, driver messages)
answer 503 with `Retry-After: 5`; the pool wait defaults to 5 s (`DB_POOL_TIMEOUT`).
**Result:** cached reads answered in about 50 ms, database reads answered 503 in 4 to 10 s (a local `.env` still set the pool wait to 15), and all routes were 200 again within seconds of Postgres being healthy.

## 8. Buyers race for the last units (6 December 2026)

**Proves:** stock can never be oversold, and a repeated message changes stock once. `npm run drill:stock --prefix apps/api` inside the api container, against the real database and the real ledger code.

**Result:** with 3 units and 10 buyers at once, exactly 3 got one and 7 were refused, stock ended at exactly zero; the same idempotency key sent 8 times at once was applied once; the units were put back through the ledger and the quantity still equalled the sum of its lines.

## 7. The api process is killed (5 December 2026)

`pkill -9` on the api's Node process: the process manager restarted it and `/health/ready` answered 200 again
15 s later. The events and workflows programs were not affected.
