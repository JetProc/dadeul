-- Felt avatar color the user picked (1-8). Null keeps the id-derived default.
ALTER TABLE "users" ADD COLUMN "avatar_color" INTEGER;
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_color_check" CHECK ("avatar_color" BETWEEN 1 AND 8);
