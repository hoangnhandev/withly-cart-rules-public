-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleRule" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "productId" TEXT,
    "moq" INTEGER NOT NULL,
    "casePackMultiple" INTEGER NOT NULL,
    "discountTiers" TEXT NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopFunctionBinding" (
    "shop" TEXT NOT NULL,
    "validationOwnerId" TEXT,
    "discountOwnerId" TEXT,
    "validationFunctionId" TEXT,
    "discountFunctionId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopFunctionBinding_pkey" PRIMARY KEY ("shop")
);

-- CreateIndex
CREATE INDEX "WholesaleRule_shop_status_idx" ON "WholesaleRule"("shop", "status");
