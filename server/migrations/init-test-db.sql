-- 开发库启用 PostGIS 扩展（幂等）
CREATE EXTENSION IF NOT EXISTS postgis;

-- 创建测试库 gravityslice_test（幂等）并启用 PostGIS 扩展
SELECT 'CREATE DATABASE gravityslice_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'gravityslice_test')\gexec

\connect gravityslice_test
CREATE EXTENSION IF NOT EXISTS postgis;
