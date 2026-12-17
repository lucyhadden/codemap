-- first migration
CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY,
  order_id INT REFERENCES orders(id),
  amount NUMERIC(10,2) NOT NULL, -- cents
  CONSTRAINT amount_pos CHECK (amount > 0)
);
CREATE TABLE line_items (
  invoice_id INT,
  sku TEXT,
  PRIMARY KEY (invoice_id, sku),
  FOREIGN KEY (invoice_id) REFERENCES invoices (id)
);
