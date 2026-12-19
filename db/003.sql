CREATE TABLE IF NOT EXISTS accounts (
 id INT AUTO_INCREMENT PRIMARY KEY,
 email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 salt BINARY(16) NOT NULL,
 password_hash BINARY(32) NOT NULL
) AUTO_INCREMENT=5;
CREATE TABLE IF NOT EXISTS sessions (
 token_hash BINARY(32) PRIMARY KEY,
 user_id INT NOT NULL,
 expires_at DATETIME NOT NULL,
 INDEX(expires_at),
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS auth_limits (
 ip VARCHAR(64) PRIMARY KEY,
 attempts INT NOT NULL,
 until_at DATETIME NOT NULL
);
CREATE TABLE IF NOT EXISTS invitations (
 sender INT NOT NULL, recipient INT NOT NULL,
 first_id INT GENERATED ALWAYS AS (LEAST(sender,recipient)) STORED,
 second_id INT GENERATED ALWAYS AS (GREATEST(sender,recipient)) STORED,
 UNIQUE(first_id,second_id),
 CHECK(sender<>recipient),
 FOREIGN KEY(sender) REFERENCES users(id),
 FOREIGN KEY(recipient) REFERENCES users(id)
);