import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/**
 * One person may own several shops, so `clerk_user_id` stops being unique. The lookup keeps an index. Existing rows
 * are untouched. `down` fails, on purpose, once somebody owns two shops.
 */
export class Migration20261230200000 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create index if not exists "IDX_seller_clerk_user_id" on "seller" ("clerk_user_id") where deleted_at is null;`);
    this.addSql(`drop index if exists "IDX_seller_clerk_user_id_unique";`);
  }

  override async down(): Promise<void> {
    this.addSql(`create unique index if not exists "IDX_seller_clerk_user_id_unique" on "seller" ("clerk_user_id") where deleted_at is null;`);
    this.addSql(`drop index if exists "IDX_seller_clerk_user_id";`);
  }

}
