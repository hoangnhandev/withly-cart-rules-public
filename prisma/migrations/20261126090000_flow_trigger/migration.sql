-- CreateTable
CREATE TABLE "ShopFlowPixel" (
    "shop" TEXT NOT NULL,
    "ingestToken" TEXT NOT NULL,
    "webPixelId" TEXT,
    "ingestUrl" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopFlowPixel_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "FlowTriggerDedupe" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlowTriggerDedupe_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FlowTriggerDedupe_shop_createdAt_idx" ON "FlowTriggerDedupe"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "FlowTriggerDedupe_expiresAt_idx" ON "FlowTriggerDedupe"("expiresAt");
