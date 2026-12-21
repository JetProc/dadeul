CREATE TABLE "profile_photos" (
    "user_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "image" BYTEA NOT NULL,
    "thumbnail" BYTEA NOT NULL,
    CONSTRAINT "profile_photos_pkey" PRIMARY KEY ("user_id"),
    CONSTRAINT "profile_photos_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "profile_photos_id_key" ON "profile_photos"("id");
