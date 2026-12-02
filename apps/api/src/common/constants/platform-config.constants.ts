/** Where the platform switches (maintenance mode, registrations) are cached. One definition, used by the writer and by every reader. */
export const PLATFORM_CONFIG_CACHE_KEY = 'platform:config:governance';

/** The row in the `platform_config` table that holds those switches. The database is the source of truth. */
export const PLATFORM_CONFIG_ROW_KEY = 'governance';

/** A freshness hint only: when the cached copy expires or is flushed the value is re-read from the database, never reset. */
export const PLATFORM_CONFIG_CACHE_TTL_SECONDS = 300;
