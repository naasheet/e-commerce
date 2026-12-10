export const insertAuditLog = (db, row) =>
  db.query(
    `INSERT INTO audit_logs
       (actor_id, actor_role, action, entity_type, entity_id, before, after, ip, user_agent, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [row.actorId, row.actorRole, row.action, row.entityType, row.entityId,
      row.before, row.after, row.ip, row.userAgent, row.requestId],
  );
