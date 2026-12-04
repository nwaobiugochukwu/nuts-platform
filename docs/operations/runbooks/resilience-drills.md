# Resilience drills

Three checks that prove the stack survives the failures it is built for. Run them on the local stack (`npm run dev`) after changing queues, consumers, workflows or the process layout. Last run: 4 December 2026, all passed.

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
