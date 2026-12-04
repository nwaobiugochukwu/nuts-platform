-- A read-only report of what the development dataset has loaded (bash scripts/dev-data/run.sh check).
-- Output: group|name|value
SELECT 'registry', table_name, count(*) FROM dev_data.loaded_rows GROUP BY table_name ORDER BY table_name;
SELECT 'orders by status', o.status, count(*) FROM orders o WHERE o.id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'orders') GROUP BY o.status ORDER BY 3 DESC;
SELECT 'sales', 'average order, naira', round(avg("finalAmount")) FROM orders WHERE id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'orders');
SELECT 'ratings', 'average rating', round(avg(rating), 2) FROM reviews WHERE id IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'reviews') AND "isActive";
SELECT 'demo logins', 'demo customer has a password', (SELECT password IS NOT NULL FROM users WHERE email = 'demo.customer@nuts.example');
SELECT 'demo logins', 'demo store has a password', (SELECT password IS NOT NULL FROM vendors WHERE email = 'demo.vendor@nuts.example');
SELECT 'real data untouched', 'users not loaded by this dataset', count(*) FROM users WHERE id NOT IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'users');
SELECT 'real data untouched', 'products not loaded by this dataset', count(*) FROM products WHERE id NOT IN (SELECT row_id FROM dev_data.loaded_rows WHERE table_name = 'products');
