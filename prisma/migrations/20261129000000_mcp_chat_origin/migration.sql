BEGIN;

ALTER TABLE "chatHistory" ADD COLUMN "startedViaMcp" BOOLEAN NOT NULL DEFAULT false;

-- Older instances can still create a chat during a rolling deployment.
CREATE FUNCTION mark_mcp_chat_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "chatHistory" SET "startedViaMcp" = true
  WHERE id = NEW."chatId" AND NOT "startedViaMcp" AND NEW."operationId" = encode(sha256(
    convert_to(id, 'UTF8') || decode('00', 'hex') || convert_to("creationRequestId", 'UTF8')
  ), 'hex');
  RETURN NULL;
END;
$$;
CREATE TRIGGER mark_mcp_chat_origin AFTER INSERT ON "ChatAnalyticsEvent"
FOR EACH ROW WHEN (NEW.kind = 'created' AND NEW.channel = 'mcp') EXECUTE FUNCTION mark_mcp_chat_origin();

-- MCP has recorded the creation event in the same transaction since launch.
-- Match the creation request too: a deleted ID could later have been reused.
UPDATE "chatHistory" AS chat
SET "startedViaMcp" = true
FROM "ChatAnalyticsEvent" AS event
WHERE event."chatId" = chat.id
  AND event.kind = 'created' AND event.channel = 'mcp'
  AND event."operationId" = encode(sha256(
    convert_to(chat.id, 'UTF8') || decode('00', 'hex') || convert_to(chat."creationRequestId", 'UTF8')
  ), 'hex');

COMMIT;
