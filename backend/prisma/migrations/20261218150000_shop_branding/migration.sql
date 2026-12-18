-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "address" TEXT,
ADD COLUMN     "color" TEXT NOT NULL DEFAULT '#4B3BE0',
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "receiptNote" TEXT DEFAULT 'Thank you for shopping with us!';

-- CreateTable
CREATE TABLE "Logo" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "type" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "Logo_pkey" PRIMARY KEY ("id")
);

