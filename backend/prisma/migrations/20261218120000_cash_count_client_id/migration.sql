-- AlterTable
ALTER TABLE "CashCount" ADD COLUMN     "clientId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "CashCount_clientId_key" ON "CashCount"("clientId");

