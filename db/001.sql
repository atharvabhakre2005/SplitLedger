CREATE TABLE IF NOT EXISTS users (
 id INT PRIMARY KEY, name VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS wallets (
 id INT PRIMARY KEY, user_id INT UNIQUE,
 balance INT NOT NULL DEFAULT 0,
 FOREIGN KEY(user_id) REFERENCES users(id),
 CHECK ((id=0 AND user_id IS NULL) OR (id>0 AND user_id IS NOT NULL AND user_id=id AND balance>=0))
);
CREATE TABLE IF NOT EXISTS memberships (
 group_id INT, user_id INT, PRIMARY KEY(group_id,user_id),
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS bills (
 id INT AUTO_INCREMENT PRIMARY KEY, group_id INT NOT NULL, payer INT NOT NULL,
 title VARCHAR(80) NOT NULL, total INT NOT NULL CHECK(total > 0),
 FOREIGN KEY(group_id,payer) REFERENCES memberships(group_id,user_id)
);
CREATE TABLE IF NOT EXISTS bill_shares (
 id INT AUTO_INCREMENT PRIMARY KEY, bill_id INT NOT NULL, owner INT NOT NULL,
 amount INT NOT NULL CHECK(amount > 0), status ENUM('covered','due','paid') NOT NULL,
 UNIQUE(bill_id,owner), FOREIGN KEY(bill_id) REFERENCES bills(id),
 FOREIGN KEY(owner) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS transfers (
 id INT AUTO_INCREMENT PRIMARY KEY, sender INT NOT NULL, recipient INT NOT NULL,
 amount INT NOT NULL CHECK(amount > 0), share_id INT UNIQUE,
 created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 CHECK(sender <> recipient),
 FOREIGN KEY(sender) REFERENCES wallets(id), FOREIGN KEY(recipient) REFERENCES wallets(id),
 FOREIGN KEY(share_id) REFERENCES bill_shares(id)
);
CREATE TABLE IF NOT EXISTS ledger (
 transfer_id INT, wallet_id INT, delta INT NOT NULL CHECK(delta <> 0),
 PRIMARY KEY(transfer_id,wallet_id),
 FOREIGN KEY(transfer_id) REFERENCES transfers(id), FOREIGN KEY(wallet_id) REFERENCES wallets(id)
);
CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON ledger
 FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Append only';
CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON ledger
 FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Append only';
CREATE TABLE IF NOT EXISTS requests (
 actor INT, operation VARCHAR(12), token VARBINARY(128), digest CHAR(64) NOT NULL,
 response JSON, PRIMARY KEY(actor,operation,token)
);
