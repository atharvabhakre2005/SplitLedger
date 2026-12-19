CREATE TABLE IF NOT EXISTS bill_groups (
 id INT AUTO_INCREMENT PRIMARY KEY,
 name VARCHAR(60) NOT NULL,
 creator INT NOT NULL,
 FOREIGN KEY(creator) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS friendships (
 first_id INT, second_id INT,
 PRIMARY KEY(first_id,second_id),
 CHECK(first_id < second_id),
 FOREIGN KEY(first_id) REFERENCES users(id),
 FOREIGN KEY(second_id) REFERENCES users(id)
);
INSERT INTO bill_groups(id,name,creator)
 SELECT 1,'Friends',id FROM users WHERE id=1
 ON DUPLICATE KEY UPDATE id=bill_groups.id;
INSERT INTO friendships(first_id,second_id)
 SELECT a.id,b.id FROM users a JOIN users b ON b.id=2 WHERE a.id=1
 ON DUPLICATE KEY UPDATE first_id=friendships.first_id;