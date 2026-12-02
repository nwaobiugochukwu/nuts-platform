-- Platform switches (maintenance mode, registrations) were kept only in Redis with a 24 hour expiry, so they
-- quietly reset to "open" after a day or after a cache flush. They now live in the database; Redis only caches them.
CREATE TABLE "platform_config" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by_admin_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_config_pkey" PRIMARY KEY ("key")
);
