-- SP1c: Secure Project / data room fields on Vault (additive).
ALTER TABLE "Vault" ADD COLUMN "isSecure" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Vault" ADD COLUMN "matterId" TEXT;
