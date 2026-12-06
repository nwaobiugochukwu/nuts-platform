-- The place that holds stock and sends orders out is called NUTS House. Rename the values in place, so no
-- row is touched: the stock pool, the admin scope, and the delivery status for an order returned there.
ALTER TYPE "StockPool" RENAME VALUE 'HUB' TO 'NUTS_HOUSE';
ALTER TYPE "AdminScope" RENAME VALUE 'HUB' TO 'NUTS_HOUSE';
ALTER TYPE "DeliveryStatus" RENAME VALUE 'RETURNED_TO_HUB' TO 'RETURNED_TO_NUTS_HOUSE';
