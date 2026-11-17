ALTER TABLE `Document` ADD COLUMN `yjs_state` LONGBLOB NULL;

-- Copy existing snapshots verbatim to retain the Yjs history used by clients.
UPDATE `Document` AS document
INNER JOIN `DocumentCollaborationState` AS snapshot ON snapshot.`document_id` = document.`id`
SET document.`yjs_state` = snapshot.`state`;

DROP TABLE `DocumentCollaborationState`;
DROP TABLE `DocumentRevision`;
DROP TABLE `ChatMessage`;
DROP TABLE `ChatSession`;
