-- Do not invent an order for pre-existing requests with equal timestamps.
ALTER TABLE "approvals" ADD COLUMN "request_order" BIGINT;

CREATE SEQUENCE "approvals_request_order_seq" AS BIGINT
  OWNED BY "approvals"."request_order";

ALTER TABLE "approvals" ALTER COLUMN "request_order"
  SET DEFAULT nextval('"approvals_request_order_seq"');
