// Operator commands for withdrawal and post-launch deletion (spec 025 US5). Prints counts only.
//   node src/admin.mjs count
//   node src/admin.mjs delete <email>
//   node src/admin.mjs purge-expired
//   node src/admin.mjs purge-all --yes
import { normalizeEmail, openStore, readConfig } from './app.mjs';

const [cmd, arg] = process.argv.slice(2);
const store = openStore(readConfig(process.env).dbPath);
let exitCode = 0;
switch (cmd) {
  case 'count':
    console.log(`signups: ${store.count()}`);
    break;
  case 'delete': {
    const email = normalizeEmail(arg);
    if (!email) {
      console.error('usage: admin.mjs delete <email>');
      exitCode = 2;
      break;
    }
    console.log(`deleted: ${store.remove(email)}`);
    break;
  }
  case 'purge-expired':
    console.log(`deleted: ${store.purgeExpired(Date.now())}`);
    break;
  case 'purge-all':
    if (arg !== '--yes') {
      console.error('purge-all deletes every signup; pass --yes');
      exitCode = 2;
      break;
    }
    console.log(`deleted: ${store.removeAll()}`);
    break;
  default:
    console.error('usage: admin.mjs count | delete <email> | purge-expired | purge-all --yes');
    exitCode = 2;
}
store.close();
process.exitCode = exitCode;
