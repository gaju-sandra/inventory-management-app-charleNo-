-- CreateTable
CREATE TABLE "SyncOp" (
    "clientId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "recordId" TEXT,
    "result" JSONB NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncOp_pkey" PRIMARY KEY ("clientId")
);

