-- CreateTable
CREATE TABLE "_ClientSalesDelegates" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_ClientSalesDelegates_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_ClientSalesDelegates_B_index" ON "_ClientSalesDelegates"("B");

-- AddForeignKey
ALTER TABLE "_ClientSalesDelegates" ADD CONSTRAINT "_ClientSalesDelegates_A_fkey" FOREIGN KEY ("A") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ClientSalesDelegates" ADD CONSTRAINT "_ClientSalesDelegates_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

