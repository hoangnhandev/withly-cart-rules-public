-- CreateTable
CREATE TABLE "ShopLifecycle" (
    "shop" TEXT NOT NULL,
    "installedAt" TIMESTAMP(3),
    "uninstalledAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopLifecycle_pkey" PRIMARY KEY ("shop")
);
