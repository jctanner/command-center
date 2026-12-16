BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS ticket_history(
 seq INTEGER PRIMARY KEY, ticket TEXT NOT NULL, revision TEXT NOT NULL,
 at INTEGER NOT NULL, kind TEXT NOT NULL, previous TEXT, current TEXT,
 UNIQUE(ticket,revision,kind));
CREATE TABLE IF NOT EXISTS telemetry_start(at INTEGER PRIMARY KEY);
INSERT INTO ticket_history(ticket,revision,at,kind,current)
 SELECT id,version,unixepoch(),'baseline',json_extract(data,'$.status') FROM tickets
 WHERE NOT EXISTS (SELECT 1 FROM telemetry_start)
 AND id NOT IN (SELECT id FROM ticket_deletions);
INSERT INTO telemetry_start SELECT unixepoch() WHERE NOT EXISTS (SELECT 1 FROM telemetry_start);

-- CC allocates the row number with {} before writing the initial ticket.
CREATE TRIGGER IF NOT EXISTS ticket_state_change AFTER UPDATE OF data ON tickets
WHEN json_extract(old.data,'$.status') IS NOT json_extract(new.data,'$.status')
BEGIN
 INSERT INTO ticket_history(ticket,revision,at,kind,previous,current)
 VALUES(new.id,new.version,unixepoch(),
 CASE WHEN json_extract(old.data,'$.status') IS NULL THEN 'created' ELSE 'moved' END,
 json_extract(old.data,'$.status'),json_extract(new.data,'$.status'));
END;
CREATE TRIGGER IF NOT EXISTS ticket_removed AFTER INSERT ON ticket_deletions
BEGIN
 INSERT INTO ticket_history(ticket,revision,at,kind,previous)
 SELECT new.id,new.revision,new.deleted_at,'removed',json_extract(data,'$.status')
 FROM tickets WHERE id=new.id;
END;
CREATE TABLE IF NOT EXISTS telemetry_counts(at INTEGER PRIMARY KEY, counts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS telemetry_samples(level INTEGER, at INTEGER, sample TEXT NOT NULL, PRIMARY KEY(level,at)) WITHOUT ROWID;
COMMIT;
