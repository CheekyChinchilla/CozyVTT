-- Sign-in with an OpenID Connect provider: its settings, the provider account
-- each account is linked to, and accounts with no password.
--
-- Every statement is in one DO block, which the database runs as a single
-- statement: when any part fails, none of it stays, and the migration can be
-- run again from its beginning once the cause is removed.

DO $$
BEGIN
  -- AlterTable
  ALTER TABLE "User" ADD COLUMN     "oidcIssuer" TEXT,
  ADD COLUMN     "oidcSubject" TEXT,
  ALTER COLUMN "passwordHash" DROP NOT NULL;

  -- CreateTable
  CREATE TABLE "SignInSettings" (
      "id" INTEGER NOT NULL DEFAULT 1,
      "passwordSignIn" BOOLEAN NOT NULL DEFAULT true,
      "openidEnabled" BOOLEAN NOT NULL DEFAULT false,
      "issuerUrl" TEXT NOT NULL DEFAULT '',
      "tokenIssuer" TEXT NOT NULL DEFAULT '',
      "authorizationEndpoint" TEXT NOT NULL DEFAULT '',
      "tokenEndpoint" TEXT NOT NULL DEFAULT '',
      "userinfoEndpoint" TEXT NOT NULL DEFAULT '',
      "jwksUri" TEXT NOT NULL DEFAULT '',
      "clientId" TEXT NOT NULL DEFAULT '',
      "clientSecret" TEXT NOT NULL DEFAULT '',
      "groupsClaim" TEXT NOT NULL DEFAULT '',
      "adminGroup" TEXT NOT NULL DEFAULT '',
      "userGroup" TEXT NOT NULL DEFAULT '',
      "permissionsClaim" TEXT NOT NULL DEFAULT '',
      "matchBy" TEXT NOT NULL DEFAULT 'none',
      "autoRegister" BOOLEAN NOT NULL DEFAULT false,
      "autoLaunch" BOOLEAN NOT NULL DEFAULT false,
      "skipTwoFactor" BOOLEAN NOT NULL DEFAULT false,
      "buttonText" TEXT NOT NULL DEFAULT '',
      "updatedAt" TIMESTAMP(3) NOT NULL,

      CONSTRAINT "SignInSettings_pkey" PRIMARY KEY ("id")
  );

  -- CreateIndex
  CREATE UNIQUE INDEX "User_oidcIssuer_oidcSubject_key" ON "User"("oidcIssuer", "oidcSubject");
END $$;
