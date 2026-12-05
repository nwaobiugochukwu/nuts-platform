# Backup and restore (development database)

NUTS runs on one machine, so the only copy of the data is the Docker volume `nuts_dev_postgres_data`. A backup is worth having only if you have restored it at least once; this runbook does both.

## Prove the backup works (do this after any big change)

```bash
npm run db:restore-drill
```

It reads the live `nuts_dev`, writes a compressed dump to `~/backups/nuts_dev-drill-<time>.dump` (`BACKUP_DIR` changes the folder), restores that dump into a throwaway database called `restore_drill`, compares the row count of every table in both, and drops the throwaway database. The live database is never changed.

**Last run (5 December 2026):** 22 MB dump in 6 s, restored in 16 s, all 48 tables and 222,101 rows matched.

## Take a backup only

```bash
docker exec nuts-dev-postgres pg_dump -U postgres -Fc nuts_dev > ~/backups/nuts_dev-$(date +%Y%m%d-%H%M).dump
```

## Bring a backup back

1. Stop everything that writes to the database: `docker stop nuts-dev-api nuts-dev-events nuts-dev-workflows`.
2. Replace the database (this deletes what is there now, so take a backup first if it matters):

   ```bash
   docker exec nuts-dev-postgres psql -U postgres -d postgres -c "drop database nuts_dev with (force)" -c "create database nuts_dev"
   docker exec -i nuts-dev-postgres pg_restore -U postgres -d nuts_dev --no-owner --exit-on-error < ~/backups/<file>.dump
   ```
3. Start the programs again (`npm run dev`) and clear the caches (`npm run cache:flush`).

To look at a backup without touching `nuts_dev`, restore it into a scratch database instead (`create database scratch`, then `pg_restore -d scratch`), as `npm run db:restore-drill` does.

## What a database backup does not cover

| Not in the dump | Where it lives | If it is lost |
|---|---|---|
| Workflow history and schedules | the `nuts_app_temporal_data` volume | Schedules are registered again when the workflows program starts; running timers and workflow history are gone |
| Messages waiting in RabbitMQ | the RabbitMQ container | Events not yet published are still in the `outbox_events` table, which is in the dump, so the relay publishes them again |
| Caches, sessions, rate limits | Redis | Rebuilt on use; people sign in again |
| Images | Cloudinary | Nothing to restore locally |
| Secrets and `.env` files | your working folder | Keep your own copy; they are not in the repository |

## Disk space

Dumps are small (about 22 MB for 222,000 rows). Delete old ones from `~/backups` when you no longer need them.
