-- CreateTable
CREATE TABLE "ShopOnboarding" (
    "shop" TEXT NOT NULL,
    "guideDismissed" BOOLEAN NOT NULL DEFAULT false,
    "testedRuleId" TEXT,
    "testedConfigFingerprint" TEXT,
    "testedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopOnboarding_pkey" PRIMARY KEY ("shop")
);
