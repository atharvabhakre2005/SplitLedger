CREATE DATABASE splitledger;
CREATE DATABASE splitledger_test;
CREATE USER 'demo'@'%' IDENTIFIED BY 'local-demo';
CREATE USER 'tester'@'%' IDENTIFIED BY 'local-test';
GRANT ALL ON splitledger.* TO 'demo'@'%';
GRANT ALL ON `splitledger\_test`.* TO 'tester'@'%';
