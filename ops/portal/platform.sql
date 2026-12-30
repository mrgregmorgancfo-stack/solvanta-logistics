CREATE TABLE IF NOT EXISTS platform_clients (id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, digest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS platform_sessions (token TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS platform_loads (ref TEXT PRIMARY KEY, owner TEXT NOT NULL, lane INTEGER NOT NULL, kg INTEGER NOT NULL, priority INTEGER NOT NULL, cents INTEGER NOT NULL, stage INTEGER DEFAULT 0, paid INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS platform_owner ON platform_loads(owner,created);
CREATE TABLE IF NOT EXISTS platform_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS platform_events (ref TEXT, stage INTEGER, at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(ref,stage));
CREATE TRIGGER IF NOT EXISTS platform_start AFTER INSERT ON platform_loads BEGIN INSERT INTO platform_events(ref,stage) VALUES(new.ref,0); END;
CREATE TRIGGER IF NOT EXISTS platform_move AFTER UPDATE OF stage ON platform_loads WHEN old.stage<>new.stage BEGIN INSERT INTO platform_events(ref,stage) VALUES(new.ref,new.stage); END;