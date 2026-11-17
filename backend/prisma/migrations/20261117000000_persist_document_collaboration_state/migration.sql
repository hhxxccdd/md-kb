CREATE TABLE `DocumentCollaborationState` (
    `document_id` INTEGER NOT NULL,
    `state` LONGBLOB NOT NULL,

    PRIMARY KEY (`document_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
