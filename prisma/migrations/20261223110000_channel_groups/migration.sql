BEGIN;

-- A NULL group_id is the built-in, unrestricted 1x group.
-- AlterTable
ALTER TABLE "channels" ADD COLUMN     "group_id" TEXT;

-- CreateTable
CREATE TABLE "channel_groups" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(48) NOT NULL,
    "multiplier" DECIMAL(10,6) NOT NULL DEFAULT 1 CHECK ("multiplier" BETWEEN 0 AND 1000),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "restricted" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_ChannelGroupMembers" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_ChannelGroupMembers_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "channel_groups_name_key" ON "channel_groups"("name");

-- CreateIndex
CREATE INDEX "_ChannelGroupMembers_B_index" ON "_ChannelGroupMembers"("B");

-- CreateIndex
CREATE INDEX "channels_group_id_idx" ON "channels"("group_id");

-- AddForeignKey
ALTER TABLE "channels" ADD CONSTRAINT "channels_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "channel_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ChannelGroupMembers" ADD CONSTRAINT "_ChannelGroupMembers_A_fkey" FOREIGN KEY ("A") REFERENCES "channel_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ChannelGroupMembers" ADD CONSTRAINT "_ChannelGroupMembers_B_fkey" FOREIGN KEY ("B") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
