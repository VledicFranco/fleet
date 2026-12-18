-- Runs once, when the Postgres volume is first created, in the database POSTGRES_DB names (fleet): pgvector on.
CREATE EXTENSION IF NOT EXISTS vector;
